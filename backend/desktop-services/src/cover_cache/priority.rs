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
    high_waiters: VecDeque<Waiter>,
    normal_waiters: VecDeque<Waiter>,
    low_waiters: VecDeque<Waiter>,
}

impl GateState {
    fn active_for(&self, origin: &str) -> usize {
        self.active_per_origin.get(origin).copied().unwrap_or(0)
    }

    fn inc(&mut self, priority: CoverPriority, origin: &str) {
        self.active_total += 1;
        if priority == CoverPriority::Low {
            self.active_low += 1;
        }
        *self
            .active_per_origin
            .entry(origin.to_string())
            .or_insert(0) += 1;
    }

    fn dec(&mut self, priority: CoverPriority, origin: &str) {
        self.active_total = self.active_total.saturating_sub(1);
        if priority == CoverPriority::Low {
            self.active_low = self.active_low.saturating_sub(1);
        }
        if let Some(count) = self.active_per_origin.get_mut(origin) {
            if *count <= 1 {
                self.active_per_origin.remove(origin);
            } else {
                *count -= 1;
            }
        }
    }
}

/// Priority- and origin-aware concurrency limiter for upstream cover fetches.
///
/// Guarantees:
/// - Total concurrent upstream fetches never exceed `max_total`.
/// - Concurrent fetches to any single origin never exceed `max_per_origin`, preventing
///   a slow/hanging music server from starving fast external CDN hosts.
/// - `Low` background preloads never exceed `max_low`, leaving fast-lane slots open
///   for visible UI (`High`/`Normal`) covers.
/// - Waiting `High` requests preempt `Normal` and `Low` (considering only eligible origins).
/// - Waiting `Normal` requests use LIFO ordering so fast-scrolling loads latest rows first.
pub(crate) struct PriorityGate {
    max_total: usize,
    max_per_origin: usize,
    max_low: usize,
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
    pub fn new(max_total: usize, max_per_origin: usize, max_low: usize) -> Arc<Self> {
        let clamped_total = max_total.max(1);
        let clamped_per_origin = max_per_origin.clamp(1, clamped_total);
        let clamped_low = max_low.min(clamped_total);
        Arc::new(Self {
            max_total: clamped_total,
            max_per_origin: clamped_per_origin,
            max_low: clamped_low,
            state: Mutex::new(GateState {
                active_total: 0,
                active_low: 0,
                active_per_origin: HashMap::new(),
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

    fn has_eligible_waiter(
        queue: &VecDeque<Waiter>,
        active_per_origin: &HashMap<String, usize>,
        max_per_origin: usize,
    ) -> bool {
        queue.iter().any(|w| {
            !w.tx.is_closed()
                && active_per_origin.get(&w.origin).copied().unwrap_or(0) < max_per_origin
        })
    }

    fn can_grant(&self, state: &GateState, priority: CoverPriority, origin: &str) -> bool {
        if state.active_total >= self.max_total || state.active_for(origin) >= self.max_per_origin {
            return false;
        }
        match priority {
            CoverPriority::High => true,
            CoverPriority::Normal => !Self::has_eligible_waiter(
                &state.high_waiters,
                &state.active_per_origin,
                self.max_per_origin,
            ),
            CoverPriority::Low => {
                state.active_low < self.max_low
                    && !Self::has_eligible_waiter(
                        &state.high_waiters,
                        &state.active_per_origin,
                        self.max_per_origin,
                    )
                    && !Self::has_eligible_waiter(
                        &state.normal_waiters,
                        &state.active_per_origin,
                        self.max_per_origin,
                    )
            }
        }
    }

    fn try_wake_one(&self, state: &mut GateState, priority: CoverPriority, lifo: bool) -> bool {
        let queue = match priority {
            CoverPriority::High => &mut state.high_waiters,
            CoverPriority::Normal => &mut state.normal_waiters,
            CoverPriority::Low => &mut state.low_waiters,
        };
        let waiter = if lifo {
            pop_eligible_lifo(queue, &state.active_per_origin, self.max_per_origin)
        } else {
            pop_eligible_fifo(queue, &state.active_per_origin, self.max_per_origin)
        };
        let Some(waiter) = waiter else {
            return false;
        };
        let origin = waiter.origin;
        if waiter.tx.send(()).is_ok() {
            state.inc(priority, &origin);
            return true;
        }
        // Receiver dropped between check and send; try again on next loop iteration.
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

fn pop_eligible_fifo(
    queue: &mut VecDeque<Waiter>,
    active_per_origin: &HashMap<String, usize>,
    max_per_origin: usize,
) -> Option<Waiter> {
    queue.retain(|w| !w.tx.is_closed());
    let pos = queue
        .iter()
        .position(|w| active_per_origin.get(&w.origin).copied().unwrap_or(0) < max_per_origin)?;
    queue.remove(pos)
}

fn pop_eligible_lifo(
    queue: &mut VecDeque<Waiter>,
    active_per_origin: &HashMap<String, usize>,
    max_per_origin: usize,
) -> Option<Waiter> {
    queue.retain(|w| !w.tx.is_closed());
    let pos = queue
        .iter()
        .rposition(|w| active_per_origin.get(&w.origin).copied().unwrap_or(0) < max_per_origin)?;
    queue.remove(pos)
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
        let gate = PriorityGate::new(3, 3, 1);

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
        let gate = PriorityGate::new(6, 2, 2);

        let _a1 = gate
            .acquire(CoverPriority::Normal, "https://slow.test")
            .await;
        let _a2 = gate
            .acquire(CoverPriority::Normal, "https://slow.test")
            .await;

        // Queue a Normal waiter on the saturated origin.
        let g = gate.clone();
        let queued_a = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::Normal, "https://slow.test").await;
        });
        tokio::task::yield_now().await;

        // Different origin proceeds immediately for both Normal and Low.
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
    async fn cancelled_waiter_does_not_leak_permits() {
        let gate = PriorityGate::new(1, 1, 1);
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
