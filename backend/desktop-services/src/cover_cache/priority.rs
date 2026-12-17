use parking_lot::Mutex;
use std::collections::VecDeque;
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

struct GateState {
    active_total: usize,
    active_low: usize,
    high_waiters: VecDeque<oneshot::Sender<()>>,
    normal_waiters: VecDeque<oneshot::Sender<()>>,
    low_waiters: VecDeque<oneshot::Sender<()>>,
}

/// Priority-aware concurrency limiter for upstream cover fetches.
///
/// Guarantees:
/// - Total concurrent upstream fetches never exceed `max_total`.
/// - `Low` background preloads never exceed `max_low`, leaving `max_total - max_low`
///   fast-lane slots always available for visible UI (`High`/`Normal`) covers.
/// - Waiting `High` requests always preempt `Normal` and `Low`.
/// - Waiting `Normal` requests use LIFO ordering so fast-scrolling loads the most
///   recently visible items first instead of stale scrolled-past rows.
pub(crate) struct PriorityGate {
    max_total: usize,
    max_low: usize,
    state: Mutex<GateState>,
}

pub(crate) struct PriorityPermit {
    gate: Arc<PriorityGate>,
    priority: CoverPriority,
}

impl Drop for PriorityPermit {
    fn drop(&mut self) {
        self.gate.release(self.priority);
    }
}

impl PriorityGate {
    pub fn new(max_total: usize, max_low: usize) -> Arc<Self> {
        let clamped_total = max_total.max(1);
        let clamped_low = max_low.min(clamped_total);
        Arc::new(Self {
            max_total: clamped_total,
            max_low: clamped_low,
            state: Mutex::new(GateState {
                active_total: 0,
                active_low: 0,
                high_waiters: VecDeque::new(),
                normal_waiters: VecDeque::new(),
                low_waiters: VecDeque::new(),
            }),
        })
    }

    pub async fn acquire(self: &Arc<Self>, priority: CoverPriority) -> PriorityPermit {
        loop {
            let rx = {
                let mut state = self.state.lock();
                if self.can_grant(&state, priority) {
                    state.active_total += 1;
                    if priority == CoverPriority::Low {
                        state.active_low += 1;
                    }
                    return PriorityPermit {
                        gate: Arc::clone(self),
                        priority,
                    };
                }
                let (tx, rx) = oneshot::channel();
                match priority {
                    CoverPriority::High => state.high_waiters.push_back(tx),
                    CoverPriority::Normal => state.normal_waiters.push_back(tx),
                    CoverPriority::Low => state.low_waiters.push_back(tx),
                }
                rx
            };
            if rx.await.is_ok() {
                return PriorityPermit {
                    gate: Arc::clone(self),
                    priority,
                };
            }
        }
    }

    fn can_grant(&self, state: &GateState, priority: CoverPriority) -> bool {
        if state.active_total >= self.max_total {
            return false;
        }
        match priority {
            CoverPriority::High => true,
            CoverPriority::Normal => state.high_waiters.is_empty(),
            CoverPriority::Low => {
                state.active_low < self.max_low
                    && state.high_waiters.is_empty()
                    && state.normal_waiters.is_empty()
            }
        }
    }

    fn release(&self, released_priority: CoverPriority) {
        let mut state = self.state.lock();
        state.active_total = state.active_total.saturating_sub(1);
        if released_priority == CoverPriority::Low {
            state.active_low = state.active_low.saturating_sub(1);
        }

        // Wake the highest-priority non-cancelled waiter that fits within caps.
        while state.active_total < self.max_total {
            if let Some(tx) = pop_live_fifo(&mut state.high_waiters) {
                state.active_total += 1;
                let _ = tx.send(());
                continue;
            }
            if let Some(tx) = pop_live_lifo(&mut state.normal_waiters) {
                state.active_total += 1;
                let _ = tx.send(());
                continue;
            }
            if state.active_low < self.max_low {
                if let Some(tx) = pop_live_fifo(&mut state.low_waiters) {
                    state.active_total += 1;
                    state.active_low += 1;
                    let _ = tx.send(());
                    continue;
                }
            }
            break;
        }
    }
}

fn pop_live_fifo(queue: &mut VecDeque<oneshot::Sender<()>>) -> Option<oneshot::Sender<()>> {
    while let Some(tx) = queue.pop_front() {
        if !tx.is_closed() {
            return Some(tx);
        }
    }
    None
}

fn pop_live_lifo(queue: &mut VecDeque<oneshot::Sender<()>>) -> Option<oneshot::Sender<()>> {
    while let Some(tx) = queue.pop_back() {
        if !tx.is_closed() {
            return Some(tx);
        }
    }
    None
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
        let gate = PriorityGate::new(3, 1);

        // Low can acquire at most 1 slot even though max_total is 3.
        let low1 = gate.acquire(CoverPriority::Low).await;
        // High immediately enters the reserved fast lane while Low is running.
        let high_fast = gate.acquire(CoverPriority::High).await;
        let normal_fast = gate.acquire(CoverPriority::Normal).await;

        let order = Arc::new(StdMutex::new(Vec::<&'static str>::new()));

        let g = gate.clone();
        let o = order.clone();
        let t_low = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::Low).await;
            o.lock().unwrap().push("low");
        });

        let g = gate.clone();
        let o = order.clone();
        let t_n1 = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::Normal).await;
            o.lock().unwrap().push("normal-old");
        });

        // Yield so waiters register in order: low, normal-old, normal-new, high.
        tokio::task::yield_now().await;

        let g = gate.clone();
        let o = order.clone();
        let t_n2 = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::Normal).await;
            o.lock().unwrap().push("normal-new");
        });
        tokio::task::yield_now().await;

        let g = gate.clone();
        let o = order.clone();
        let t_high = tokio::spawn(async move {
            let _p = g.acquire(CoverPriority::High).await;
            o.lock().unwrap().push("high");
        });
        tokio::task::yield_now().await;

        // Release one slot at a time to observe exact wakeup order.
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
}
