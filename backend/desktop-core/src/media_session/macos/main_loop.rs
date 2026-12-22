use objc2::{rc::autoreleasepool, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy};
use objc2_core_foundation::{
    kCFRunLoopCommonModes, CFIndex, CFRetained, CFRunLoop, CFRunLoopSource, CFRunLoopSourceContext,
};
use std::{
    collections::VecDeque,
    ffi::c_void,
    ptr,
    sync::{mpsc, Mutex, OnceLock},
    thread::{self, ThreadId},
    time::Duration,
};

type Task = Box<dyn FnOnce() + Send>;

const DISPATCH_SYNC_TIMEOUT: Duration = Duration::from_secs(2);

struct Dispatcher {
    main_thread: ThreadId,
    run_loop: CFRetained<CFRunLoop>,
    source: CFRetained<CFRunLoopSource>,
    queue: Mutex<VecDeque<Task>>,
}

// Safety: `CFRunLoop` and `CFRunLoopSource` are thread-safe for signaling and waking.
unsafe impl Send for Dispatcher {}
unsafe impl Sync for Dispatcher {}

static DISPATCHER: OnceLock<Dispatcher> = OnceLock::new();

/// Attaches the media session main-thread dispatcher to the current AppKit/CFRunLoop
/// when hosted inside an existing macOS application (e.g. Tauri v2).
///
/// Must be called on the macOS main thread. Idempotent if already attached.
pub fn attach_main_loop() -> Result<(), String> {
    if DISPATCHER.get().is_some() {
        return Ok(());
    }
    if MainThreadMarker::new().is_none() {
        return Err("macOS media session main loop must be attached on the main thread".into());
    }
    install_dispatcher_on_current_thread()
}

fn install_dispatcher_on_current_thread() -> Result<(), String> {
    if DISPATCHER.get().is_some() {
        return Ok(());
    }
    let run_loop = CFRunLoop::current().ok_or("Missing main CFRunLoop")?;
    let mut context = CFRunLoopSourceContext {
        version: 0,
        info: ptr::null_mut(),
        retain: None,
        release: None,
        copyDescription: None,
        equal: None,
        hash: None,
        schedule: None,
        cancel: None,
        perform: Some(drain_queue),
    };
    let source = unsafe { CFRunLoopSource::new(None, 0 as CFIndex, &mut context) }
        .ok_or("Failed to create CFRunLoopSource")?;
    unsafe {
        run_loop.add_source(Some(&source), kCFRunLoopCommonModes);
    }
    let _ = DISPATCHER.set(Dispatcher {
        main_thread: thread::current().id(),
        run_loop,
        source,
        queue: Mutex::new(VecDeque::new()),
    });
    Ok(())
}

pub fn run_with_main_loop<F>(worker: F) -> Result<(), Box<dyn std::error::Error>>
where
    F: FnOnce() -> Result<(), Box<dyn std::error::Error>> + Send + 'static,
{
    let mtm = MainThreadMarker::new().ok_or("macOS media session must run on the main thread")?;
    autoreleasepool(|_| {
        let app = NSApplication::sharedApplication(mtm);
        app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
        app.finishLaunching();
    });

    install_dispatcher_on_current_thread()?;

    let (tx, rx) = mpsc::channel();
    let handle = thread::Builder::new()
        .name("protocol".into())
        .spawn(move || {
            let result = worker().map_err(|error| error.to_string());
            let _ = tx.send(result);
            if let Some(dispatcher) = DISPATCHER.get() {
                dispatcher.run_loop.stop();
            }
        })?;

    CFRunLoop::run();
    let _ = handle.join();
    match rx.recv() {
        Ok(Ok(())) => Ok(()),
        Ok(Err(message)) => Err(message.into()),
        Err(_) => Err("Protocol worker exited unexpectedly".into()),
    }
}

pub(super) fn dispatch_sync<F, R>(task: F) -> Result<R, String>
where
    F: FnOnce() -> R + Send + 'static,
    R: Send + 'static,
{
    let Some(dispatcher) = DISPATCHER.get() else {
        return Ok(autoreleasepool(|_| task()));
    };
    if thread::current().id() == dispatcher.main_thread {
        return Ok(autoreleasepool(|_| task()));
    }
    let (tx, rx) = mpsc::channel();
    enqueue_task(
        dispatcher,
        Box::new(move || {
            let _ = tx.send(task());
        }),
    )?;
    rx.recv_timeout(DISPATCH_SYNC_TIMEOUT)
        .map_err(|_| "Main loop stopped or timed out before completing media session task".into())
}

/// Schedules a fire-and-forget task on the main loop without blocking the caller.
/// Used by teardown paths (`Drop`) so background threads can never deadlock with a
/// main thread waiting on backend shutdown.
pub(super) fn dispatch_async<F>(task: F)
where
    F: FnOnce() + Send + 'static,
{
    let Some(dispatcher) = DISPATCHER.get() else {
        autoreleasepool(|_| task());
        return;
    };
    if thread::current().id() == dispatcher.main_thread {
        autoreleasepool(|_| task());
        return;
    }
    let _ = enqueue_task(dispatcher, Box::new(task));
}

/// Drains any pending main-loop tasks immediately if called on the main thread.
pub(super) fn drain_if_main_thread() {
    let Some(dispatcher) = DISPATCHER.get() else {
        return;
    };
    if thread::current().id() == dispatcher.main_thread {
        drain_tasks(&dispatcher.queue);
    }
}

fn enqueue_task(dispatcher: &Dispatcher, task: Task) -> Result<(), String> {
    {
        let mut queue = dispatcher
            .queue
            .lock()
            .map_err(|_| "Main loop queue poisoned".to_owned())?;
        queue.push_back(task);
    }
    dispatcher.source.signal();
    dispatcher.run_loop.wake_up();
    Ok(())
}

fn drain_tasks(queue: &Mutex<VecDeque<Task>>) {
    loop {
        let next = queue.lock().ok().and_then(|mut q| q.pop_front());
        let Some(task) = next else {
            break;
        };
        autoreleasepool(|_| task());
    }
}

unsafe extern "C-unwind" fn drain_queue(_info: *mut c_void) {
    let Some(dispatcher) = DISPATCHER.get() else {
        return;
    };
    drain_tasks(&dispatcher.queue);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex as StdMutex};

    #[test]
    fn attach_main_loop_rejects_background_threads() {
        let handle = thread::spawn(attach_main_loop);
        let result = handle.join().expect("thread should not panic");
        assert!(result.is_err());
    }

    #[test]
    fn drain_tasks_executes_queued_work_in_fifo_order() {
        let queue: Mutex<VecDeque<Task>> = Mutex::new(VecDeque::new());
        let order = Arc::new(StdMutex::new(Vec::new()));
        for step in [1u32, 2, 3] {
            let log = Arc::clone(&order);
            queue
                .lock()
                .unwrap()
                .push_back(Box::new(move || log.lock().unwrap().push(step)));
        }
        drain_tasks(&queue);
        assert_eq!(*order.lock().unwrap(), vec![1, 2, 3]);
        assert!(queue.lock().unwrap().is_empty());
    }

    #[test]
    fn dispatch_helpers_run_inline_when_no_dispatcher_installed() {
        let value = dispatch_sync(|| 42u32).expect("inline dispatch_sync");
        assert_eq!(value, 42);

        let ran = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = Arc::clone(&ran);
        dispatch_async(move || flag.store(true, std::sync::atomic::Ordering::SeqCst));
        assert!(ran.load(std::sync::atomic::Ordering::SeqCst));
    }
}
