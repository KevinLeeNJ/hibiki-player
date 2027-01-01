use serde::Serialize;

#[allow(dead_code)]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MemoryPressureLevel {
    Warn,
    Critical,
}

#[cfg(any(target_os = "macos", test))]
pub const DISPATCH_MEMORYPRESSURE_WARN: usize = 0x2;
#[cfg(any(target_os = "macos", test))]
pub const DISPATCH_MEMORYPRESSURE_CRITICAL: usize = 0x4;

#[cfg(any(target_os = "macos", test))]
pub fn parse_memory_pressure_flags(flags: usize) -> Option<MemoryPressureLevel> {
    if (flags & DISPATCH_MEMORYPRESSURE_CRITICAL) != 0 {
        Some(MemoryPressureLevel::Critical)
    } else if (flags & DISPATCH_MEMORYPRESSURE_WARN) != 0 {
        Some(MemoryPressureLevel::Warn)
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::{
        parse_memory_pressure_flags, MemoryPressureLevel, DISPATCH_MEMORYPRESSURE_CRITICAL,
        DISPATCH_MEMORYPRESSURE_WARN,
    };
    use std::ffi::{c_long, c_void};

    const QOS_CLASS_UTILITY: c_long = 0x11;

    type DispatchObject = *mut c_void;
    type DispatchQueue = *mut c_void;
    type DispatchSource = *mut c_void;
    type DispatchSourceType = *const c_void;
    type DispatchFunction = extern "C" fn(*mut c_void);

    #[link(name = "System")]
    unsafe extern "C" {
        static _dispatch_source_type_memorypressure: c_void;
        fn dispatch_get_global_queue(identifier: c_long, flags: usize) -> DispatchQueue;
        fn dispatch_source_create(
            source_type: DispatchSourceType,
            handle: usize,
            mask: usize,
            queue: DispatchQueue,
        ) -> DispatchSource;
        fn dispatch_set_context(object: DispatchObject, context: *mut c_void);
        fn dispatch_source_set_event_handler_f(source: DispatchSource, handler: DispatchFunction);
        fn dispatch_source_set_cancel_handler_f(source: DispatchSource, handler: DispatchFunction);
        fn dispatch_source_get_data(source: DispatchSource) -> usize;
        fn dispatch_resume(object: DispatchObject);
        fn dispatch_source_cancel(source: DispatchSource);
        fn dispatch_release(object: DispatchObject);
    }

    struct CallbackContext {
        source: DispatchSource,
        on_pressure: Box<dyn Fn(MemoryPressureLevel) + Send + Sync>,
    }

    extern "C" fn on_memory_pressure_event(ctx: *mut c_void) {
        if ctx.is_null() {
            return;
        }
        let context = unsafe { &*(ctx as *const CallbackContext) };
        let flags = unsafe { dispatch_source_get_data(context.source) };
        if let Some(level) = parse_memory_pressure_flags(flags) {
            (context.on_pressure)(level);
        }
    }

    extern "C" fn on_memory_pressure_cancel(ctx: *mut c_void) {
        if ctx.is_null() {
            return;
        }
        unsafe {
            drop(Box::from_raw(ctx as *mut CallbackContext));
        }
    }

    /// Listens to macOS `DISPATCH_SOURCE_TYPE_MEMORYPRESSURE` (`WARN` / `CRITICAL`)
    /// notifications via Grand Central Dispatch and cancels cleanly on drop.
    pub struct MemoryPressureMonitor {
        source: DispatchSource,
    }

    // Safety: `MemoryPressureMonitor` exposes no `&self` methods touching `source`
    // and only cancels/releases the GCD dispatch source on `&mut self` in `Drop`.
    unsafe impl Send for MemoryPressureMonitor {}
    unsafe impl Sync for MemoryPressureMonitor {}

    impl MemoryPressureMonitor {
        pub fn start<F>(on_pressure: F) -> Option<Self>
        where
            F: Fn(MemoryPressureLevel) + Send + Sync + 'static,
        {
            unsafe {
                let queue = dispatch_get_global_queue(QOS_CLASS_UTILITY, 0);
                if queue.is_null() {
                    return None;
                }
                let source = dispatch_source_create(
                    &_dispatch_source_type_memorypressure as *const c_void,
                    0,
                    DISPATCH_MEMORYPRESSURE_WARN | DISPATCH_MEMORYPRESSURE_CRITICAL,
                    queue,
                );
                if source.is_null() {
                    return None;
                }
                let ctx = Box::into_raw(Box::new(CallbackContext {
                    source,
                    on_pressure: Box::new(on_pressure),
                }));
                dispatch_set_context(source, ctx as *mut c_void);
                dispatch_source_set_event_handler_f(source, on_memory_pressure_event);
                dispatch_source_set_cancel_handler_f(source, on_memory_pressure_cancel);
                dispatch_resume(source);
                Some(Self { source })
            }
        }
    }

    impl Drop for MemoryPressureMonitor {
        fn drop(&mut self) {
            if !self.source.is_null() {
                unsafe {
                    dispatch_source_cancel(self.source);
                    dispatch_release(self.source);
                }
                self.source = std::ptr::null_mut();
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::MemoryPressureLevel;

    pub struct MemoryPressureMonitor;

    impl MemoryPressureMonitor {
        pub fn start<F>(_on_pressure: F) -> Option<Self>
        where
            F: Fn(MemoryPressureLevel) + Send + Sync + 'static,
        {
            None
        }
    }
}

pub use imp::MemoryPressureMonitor;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_gcd_memory_pressure_flags() {
        assert_eq!(parse_memory_pressure_flags(0), None);
        assert_eq!(parse_memory_pressure_flags(0x1), None);
        assert_eq!(
            parse_memory_pressure_flags(DISPATCH_MEMORYPRESSURE_WARN),
            Some(MemoryPressureLevel::Warn)
        );
        assert_eq!(
            parse_memory_pressure_flags(DISPATCH_MEMORYPRESSURE_CRITICAL),
            Some(MemoryPressureLevel::Critical)
        );
        assert_eq!(
            parse_memory_pressure_flags(
                DISPATCH_MEMORYPRESSURE_WARN | DISPATCH_MEMORYPRESSURE_CRITICAL
            ),
            Some(MemoryPressureLevel::Critical)
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn starts_and_cancels_macos_memory_pressure_monitor() {
        let monitor = MemoryPressureMonitor::start(|_| {});
        assert!(monitor.is_some());
        drop(monitor);
    }
}
