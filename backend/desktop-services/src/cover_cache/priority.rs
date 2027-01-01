use parking_lot::Mutex;
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use tokio::sync::oneshot;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum CoverPriority {
    /// Currently playing track, fullscreen player, hero artwork, detail headers.
    High = 0,
    /// Currently visible UI list/grid cards in the active viewport.
    #[default]
    Normal = 1,
    /// Background preloads (offscreen lists, next-track prefetch, route hover warmup).
    Low = 2,
}

impl CoverPriority {
    pub fn from_query_param(raw: Option<&str>) -> Self {
        match raw.map(str::trim) {
            Some("h" | "high" | "H" | "HIGH") => Self::High,
            Some("l" | "low" | "L" | "LOW") => Self::Low,
            _ => Self::Normal,
        }
    }
}

struct Waiter {
    origin: String,
    tx: oneshot::Sender<()>,
}

struct GateState {
    active_total: usize,
    active_low: usize,
    active_per_origin: HashMap<String, usize>,
    active_non_high_per_origin: HashMap<String, usize>,
    active_low_per_origin: HashMap<String, usize>,
    high_waiters: VecDeque<Waiter>,
    normal_waiters: VecDeque<Waiter>,
    low_waiters: VecDeque<Waiter>,
}

impl GateState {
    fn active_for(&self, origin: &str) -> usize {
        self.active_per_origin.get(origin).copied().unwrap_or(0)
    }

    fn active_non_high_for(&self, origin: &str) -> usize {
        self.active_non_high_per_origin
            .get(origin)
            .copied()
            .unwrap_or(0)
    }

    fn active_low_for(&self, origin: &str) -> usize {
        self.active_low_per_origin.get(origin).copied().unwrap_or(0)
    }

    fn inc(&mut self, priority: CoverPriority, origin: &str) {
        self.active_total += 1;
        *self
            .active_per_origin
            .entry(origin.to_string())
            .or_insert(0) += 1;
        if priority != CoverPriority::High {
            *self
                .active_non_high_per_origin
                .entry(origin.to_string())
                .or_insert(0) += 1;
        }
        if priority == CoverPriority::Low {
            self.active_low += 1;
            *self
                .active_low_per_origin
                .entry(origin.to_string())
                .or_insert(0) += 1;
        }
    }

    fn dec(&mut self, priority: CoverPriority, origin: &str) {
        self.active_total = self.active_total.saturating_sub(1);
        dec_map(&mut self.active_per_origin, origin);
        if priority != CoverPriority::High {
            dec_map(&mut self.active_non_high_per_origin, origin);
        }
        if priority == CoverPriority::Low {
            self.active_low = self.active_low.saturating_sub(1);
            dec_map(&mut self.active_low_per_origin, origin);
        }
    }
}

fn dec_map(map: &mut HashMap<String, usize>, key: &str) {
    if let Some(count) = map.get_mut(key) {
        if *count <= 1 {
            map.remove(key);
        } else {
            *count -= 1;
        }
    }
}

/// Priority- and origin-aware concurrency limiter for upstream cover fetches.
///
/// Guarantees:
/// - Total concurrent upstream fetches never exceed `max_total`.
/// - Concurrent fetches to any single origin never exceed `max_per_origin`.
/// - Non-`High` requests leave `high_reserved_per_origin` fast-lane slots open per origin.
/// - `Low` background preloads never exceed `max_low` globally or `max_low_per_origin` per origin.
/// - Waiting `High` requests preempt `Normal` and `Low` (considering only eligible origins).
/// - Waiting `Normal` requests use LIFO ordering so fast-scrolling loads latest rows first.
pub(crate) struct PriorityGate {
    max_total: usize,
    max_per_origin: usize,
    max_non_high_per_origin: usize,
    max_low: usize,
    max_low_per_origin: usize,
    state: Mutex<GateState>,
}

pub(crate) struct PriorityPermit {
    gate: Arc<PriorityGate>,
    priority: CoverPriority,
    origin: String,
}

impl Drop for PriorityPermit {
    fn drop(&mut self) {
        self.gate.release(self.priority, &self.origin);
    }
}

impl PriorityGate {
    pub fn new(
        max_total: usize,
        max_per_origin: usize,
        high_reserved_per_origin: usize,
        max_low: usize,
        max_low_per_origin: usize,
    ) -> Arc<Self> {
        let clamped_total = max_total.max(1);
        let clamped_per_origin = max_per_origin.clamp(1, clamped_total);
        let reserved = high_reserved_per_origin.min(clamped_per_origin.saturating_sub(1));
        let max_non_high_per_origin = (clamped_per_origin - reserved).max(1);
        let clamped_low = max_low.min(clamped_total);
        let clamped_low_per_origin = max_low_per_origin.min(max_non_high_per_origin);
        Arc::new(Self {
            max_total: clamped_total,
            max_per_origin: clamped_per_origin,
            max_non_high_per_origin,
            max_low: clamped_low,
            max_low_per_origin: clamped_low_per_origin,
            state: Mutex::new(GateState {
                active_total: 0,
                active_low: 0,
                active_per_origin: HashMap::new(),
                active_non_high_per_origin: HashMap::new(),
                active_low_per_origin: HashMap::new(),
                high_waiters: VecDeque::new(),
                normal_waiters: VecDeque::new(),
                low_waiters: VecDeque::new(),
            }),
        })
    }

    pub async fn acquire(
        self: &Arc<Self>,
        priority: CoverPriority,
        origin: &str,
    ) -> PriorityPermit {
        loop {
            let rx = {
                let mut state = self.state.lock();
                if self.can_grant(&state, priority, origin) {
                    state.inc(priority, origin);
                    return PriorityPermit {
                        gate: Arc::clone(self),
                        priority,
                        origin: origin.to_string(),
                    };
                }
                let (tx, rx) = oneshot::channel();
                let waiter = Waiter {
                    origin: origin.to_string(),
                    tx,
                };
                match priority {
                    CoverPriority::High => state.high_waiters.push_back(waiter),
                    CoverPriority::Normal => state.normal_waiters.push_back(waiter),
                    CoverPriority::Low => state.low_waiters.push_back(waiter),
                }
                rx
            };
            if rx.await.is_ok() {
                return PriorityPermit {
                    gate: Arc::clone(self),
                    priority,
                    origin: origin.to_string(),
                };
            }
        }
    }

    fn is_eligible(&self, state: &GateState, priority: CoverPriority, origin: &str) -> bool {
        if state.active_for(origin) >= self.max_per_origin {
            return false;
        }
        match priority {
            CoverPriority::High => true,
            CoverPriority::Normal => {
                state.active_non_high_for(origin) < self.max_non_high_per_origin
            }
            CoverPriority::Low => {
                state.active_low < self.max_low
                    && state.active_non_high_for(origin) < self.max_non_high_per_origin
                    && state.active_low_for(origin) < self.max_low_per_origin
            }
        }
    }

    fn has_eligible_waiter(&self, state: &GateState, priority: CoverPriority) -> bool {
        let queue = match priority {
            CoverPriority::High => &state.high_waiters,
            CoverPriority::Normal => &state.normal_waiters,
            CoverPriority::Low => &state.low_waiters,
        };
        queue
            .iter()
            .any(|w| !w.tx.is_closed() && self.is_eligible(state, priority, &w.origin))
    }

    fn can_grant(&self, state: &GateState, priority: CoverPriority, origin: &str) -> bool {
        if state.active_total >= self.max_total || !self.is_eligible(state, priority, origin) {
            return false;
        }
        match priority {
            CoverPriority::High => true,
            CoverPriority::Normal => !self.has_eligible_waiter(state, CoverPriority::High),
            CoverPriority::Low => {
                !self.has_eligible_waiter(state, CoverPriority::High)
                    && !self.has_eligible_waiter(state, CoverPriority::Normal)
            }
        }
    }

    fn try_wake_one(&self, state: &mut GateState, priority: CoverPriority, lifo: bool) -> bool {
        let max_per_origin = self.max_per_origin;
        let max_non_high = self.max_non_high_per_origin;
        let max_low_per_origin = self.max_low_per_origin;
        let active_per_origin = &state.active_per_origin;
        let active_non_high = &state.active_non_high_per_origin;
        let active_low_per_origin = &state.active_low_per_origin;
        let eligible = |origin: &str| {
            if active_per_origin.get(origin).copied().unwrap_or(0) >= max_per_origin {
                return false;
            }
            match priority {
                CoverPriority::High => true,
                CoverPriority::Normal => {
                    active_non_high.get(origin).copied().unwrap_or(0) < max_non_high
                }
                CoverPriority::Low => {
                    active_non_high.get(origin).copied().unwrap_or(0) < max_non_high
                        && active_low_per_origin.get(origin).copied().unwrap_or(0)
                            < max_low_per_origin
                }
            }
        };
        let queue = match priority {
            CoverPriority::High => &mut state.high_waiters,
            CoverPriority::Normal => &mut state.normal_waiters,
            CoverPriority::Low => &mut state.low_waiters,
        };
        queue.retain(|w| !w.tx.is_closed());
        let pos = if lifo {
            queue.iter().rposition(|w| eligible(&w.origin))
        } else {
            queue.iter().position(|w| eligible(&w.origin))
        };
        let Some(waiter) = pos.and_then(|idx| queue.remove(idx)) else {
            return false;
        };
        let origin = waiter.origin;
        if waiter.tx.send(()).is_ok() {
            state.inc(priority, &origin);
            return true;
        }
        true
    }

    fn release(&self, released_priority: CoverPriority, origin: &str) {
        let mut state = self.state.lock();
        state.dec(released_priority, origin);

        while state.active_total < self.max_total {
            if self.try_wake_one(&mut state, CoverPriority::High, false) {
                continue;
            }
            if self.try_wake_one(&mut state, CoverPriority::Normal, true) {
                continue;
            }
            if state.active_low < self.max_low
                && self.try_wake_one(&mut state, CoverPriority::Low, false)
            {
                continue;
            }
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex as StdMutex;

    #[test]
    fn parses_priority_query_params() {
        assert_eq!(
            CoverPriority::from_query_param(Some("h")),
            CoverPriority::High
        );
        assert_eq!(
            CoverPriority::from_query_param(Some("high")),
            CoverPriority::High
        );
        assert_eq!(
            CoverPriority::from_query_param(Some("l")),
            CoverPriority::Low
        );
        assert_eq!(
            CoverPriority::from_query_param(Some("low")),
            CoverPriority::Low
        );
        assert_eq!(
            CoverPriority::from_query_param(Some("n")),
            CoverPriority::Normal
        );
        assert_eq!(CoverPriority::from_query_param(None), CoverPriority::Normal);
    }

    #[tokio::test]
    async fn high_and_latest_normal_preempt_low_and_low_leaves_fast_lane_open() {
        let gate = PriorityGate::new(3, 3, 0, 1, 1);

        let low1 = gate.acquire(CoverPriority::Low, "https://a.test").await;
        let high_fast = gate.acquire(CoverPriority::High, "https://a.test").await;
        let normal_fast = gate.acquire(CoverPriority::Normal, "https://a.test").await;

        let order = Arc::new(StdMutex::new(Vec::<&'static str>::new()));

        let g = gate.clone();
        let o = order.clone();
        let t_low = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::Low, "https://a.test").await;
            o.lock().unwrap().push("low");
        });

        let g = gate.clone();
        let o = order.clone();
        let t_n1 = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::Normal, "https://a.test").await;
            o.lock().unwrap().push("normal-old");
        });
        tokio::task::yield_now().await;

        let g = gate.clone();
        let o = order.clone();
        let t_n2 = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::Normal, "https://a.test").await;
            o.lock().unwrap().push("normal-new");
        });
        tokio::task::yield_now().await;

        let g = gate.clone();
        let o = order.clone();
        let t_high = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::High, "https://a.test").await;
            o.lock().unwrap().push("high");
        });
        tokio::task::yield_now().await;

        drop(high_fast);
        t_high.await.unwrap();

        drop(normal_fast);
        t_n2.await.unwrap();
        t_n1.await.unwrap();

        drop(low1);
        t_low.await.unwrap();

        let recorded = order.lock().unwrap().clone();
        assert_eq!(recorded, vec!["high", "normal-new", "normal-old", "low"]);
    }

    #[tokio::test]
    async fn saturated_origin_does_not_block_other_origins() {
        let gate = PriorityGate::new(6, 2, 0, 2, 2);

        let _a1 = gate
            .acquire(CoverPriority::Normal, "https://slow.test")
            .await;
        let _a2 = gate
            .acquire(CoverPriority::Normal, "https://slow.test")
            .await;

        let g = gate.clone();
        let queued_a = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::Normal, "https://slow.test").await;
        });
        tokio::task::yield_now().await;

        let b_normal = tokio::time::timeout(
            std::time::Duration::from_millis(100),
            gate.acquire(CoverPriority::Normal, "https://fast-cdn.test"),
        )
        .await
        .expect("origin b normal should not be blocked by saturated origin a");
        let b_low = tokio::time::timeout(
            std::time::Duration::from_millis(100),
            gate.acquire(CoverPriority::Low, "https://fast-cdn.test"),
        )
        .await
        .expect("origin b low should not be blocked by queued waiter on saturated origin a");

        drop(b_low);
        drop(b_normal);
        drop(_a1);
        queued_a.await.unwrap();
    }

    #[tokio::test]
    async fn reserves_fast_lane_slots_for_high_on_same_origin() {
        let gate = PriorityGate::new(6, 4, 2, 2, 1);

        let n1 = gate
            .acquire(CoverPriority::Normal, "https://music.test")
            .await;
        let n2 = gate
            .acquire(CoverPriority::Normal, "https://music.test")
            .await;

        // A third Normal request must wait because only 2 non-High slots exist.
        let g = gate.clone();
        let waiting_normal = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::Normal, "https://music.test").await;
        });
        tokio::task::yield_now().await;

        // Both reserved High fast-lane slots remain immediately available on the same origin.
        let h1 = tokio::time::timeout(
            std::time::Duration::from_millis(100),
            gate.acquire(CoverPriority::High, "https://music.test"),
        )
        .await
        .expect("first high slot should bypass saturated normal slots");
        let h2 = tokio::time::timeout(
            std::time::Duration::from_millis(100),
            gate.acquire(CoverPriority::High, "https://music.test"),
        )
        .await
        .expect("second high slot should bypass saturated normal slots");

        drop((h1, h2, n1));
        waiting_normal.await.unwrap();
        drop(n2);
    }

    #[tokio::test]
    async fn cancelled_waiter_does_not_leak_permits() {
        let gate = PriorityGate::new(1, 1, 0, 1, 1);
        let p1 = gate.acquire(CoverPriority::Normal, "https://a.test").await;

        let g = gate.clone();
        let handle = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::Normal, "https://a.test").await;
        });
        tokio::task::yield_now().await;
        handle.abort();
        let _ = handle.await;

        drop(p1);
        let _p2 = tokio::time::timeout(
            std::time::Duration::from_millis(100),
            gate.acquire(CoverPriority::Normal, "https://a.test"),
        )
        .await
        .expect("permit should not be leaked after waiter abort");
    }
}
