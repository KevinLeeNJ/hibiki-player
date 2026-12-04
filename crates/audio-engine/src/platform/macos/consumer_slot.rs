use crate::pcm_buffer::PcmConsumer;
use std::cell::UnsafeCell;
use std::sync::atomic::{AtomicU8, Ordering};

const IDLE: u8 = 0;
const CALLBACK: u8 = 1;
const CONTROL: u8 = 2;

/// Single-occupancy lock-free slot allowing the audio callback and paused control path
/// to share `PcmConsumer` without blocking on either side.
pub(super) struct ConsumerSlot {
    state: AtomicU8,
    consumer: UnsafeCell<PcmConsumer>,
}

// SAFETY: Access to `consumer` is serialized via atomic compare_exchange on `state`
// between `CALLBACK` and `CONTROL` exclusivity states before constructing `&mut PcmConsumer`.
unsafe impl Sync for ConsumerSlot {}

struct SlotGuard<'a> {
    state: &'a AtomicU8,
}

impl Drop for SlotGuard<'_> {
    fn drop(&mut self) {
        self.state.store(IDLE, Ordering::Release);
    }
}

impl ConsumerSlot {
    pub(super) fn new(consumer: PcmConsumer) -> Self {
        Self {
            state: AtomicU8::new(IDLE),
            consumer: UnsafeCell::new(consumer),
        }
    }

    pub(super) fn try_render(&self, f: impl FnOnce(&mut PcmConsumer)) -> bool {
        if self
            .state
            .compare_exchange(IDLE, CALLBACK, Ordering::Acquire, Ordering::Relaxed)
            .is_err()
        {
            return false;
        }
        let _guard = SlotGuard { state: &self.state };
        // SAFETY: CAS transitioned `state` from IDLE to CALLBACK; no other thread can access `consumer`.
        let consumer = unsafe { &mut *self.consumer.get() };
        f(consumer);
        true
    }

    pub(super) fn try_discard_stale(&self, generation: u64) -> usize {
        if self
            .state
            .compare_exchange(IDLE, CONTROL, Ordering::Acquire, Ordering::Relaxed)
            .is_err()
        {
            return 0;
        }
        let _guard = SlotGuard { state: &self.state };
        // SAFETY: CAS transitioned `state` from IDLE to CONTROL; no other thread can access `consumer`.
        let consumer = unsafe { &mut *self.consumer.get() };
        let discarded = consumer.discard_stale(generation);
        if discarded > 0 {
            consumer.notify_space();
        }
        discarded
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pcm_buffer::{pcm_channel, PcmSignal};
    use std::sync::Arc;

    #[test]
    fn discards_stale_generation_and_allows_new_generation_push() {
        let signal = Arc::new(PcmSignal::default());
        let (mut producer, consumer) = pcm_channel(4, signal, 1);
        let slot = ConsumerSlot::new(consumer);

        assert_eq!(
            producer.try_push_segment(&[[0.25, -0.25]; 4], 1, 0.0, 0.01),
            4
        );
        assert_eq!(
            producer.try_push_segment(&[[0.5, -0.5]; 2], 2, 1.0, 0.01),
            0
        );

        assert_eq!(slot.try_discard_stale(2), 4);
        assert_eq!(
            producer.try_push_segment(&[[0.5, -0.5]; 2], 2, 1.0, 0.01),
            2
        );

        let mut out = [0.0_f32; 4];
        assert!(slot.try_render(|consumer| {
            let popped = consumer.pop_chunk(2, &mut out);
            assert_eq!(popped.frames, 2);
        }));
        assert_eq!(out, [0.5, -0.5, 0.5, -0.5]);
    }

    #[test]
    fn contended_render_or_discard_returns_immediately() {
        let signal = Arc::new(PcmSignal::default());
        let (mut producer, consumer) = pcm_channel(4, signal, 1);
        assert_eq!(producer.try_push_segment(&[[0.1, 0.1]; 2], 1, 0.0, 0.01), 2);
        let slot = ConsumerSlot::new(consumer);

        assert!(slot.try_render(|_| {
            assert_eq!(slot.try_discard_stale(2), 0);
        }));

        slot.state.store(CONTROL, Ordering::Release);
        assert!(!slot.try_render(|_| {}));
        slot.state.store(IDLE, Ordering::Release);
        assert_eq!(slot.try_discard_stale(2), 2);
    }
}
