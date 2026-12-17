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
};

type Task = Box<dyn FnOnce() + Send>;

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
    F: FnOnce() -> R + Send,
    R: Send,
{
    let Some(dispatcher) = DISPATCHER.get() else {
        return Ok(task());
    };
    if thread::current().id() == dispatcher.main_thread {
        return Ok(task());
    }
    let (tx, rx) = mpsc::channel();
    // Safety: `task` is executed synchronously before `dispatch_sync` returns, or dropped
    // only if the main loop has already exited and `rx.recv()` returns `Err`.
    let boxed: Box<dyn FnOnce() + Send> = Box::new(move || {
        let _ = tx.send(task());
    });
    let static_task: Task = unsafe { std::mem::transmute(boxed) };
    {
        let mut queue = dispatcher
            .queue
            .lock()
            .map_err(|_| "Main loop queue poisoned".to_owned())?;
        queue.push_back(static_task);
    }
    dispatcher.source.signal();
    dispatcher.run_loop.wake_up();
    rx.recv()
        .map_err(|_| "Main loop stopped before completing media session task".to_owned())
}

unsafe extern "C-unwind" fn drain_queue(_info: *mut c_void) {
    let Some(dispatcher) = DISPATCHER.get() else {
        return;
    };
    loop {
        let next = dispatcher
            .queue
            .lock()
            .ok()
            .and_then(|mut queue| queue.pop_front());
        let Some(task) = next else {
            break;
        };
        autoreleasepool(|_| task());
    }
}
