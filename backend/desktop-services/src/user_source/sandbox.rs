use super::crypto::{
    aes_encrypt, md5_hex, random_bytes, rsa_encrypt, validate_external_url, zlib_deflate,
    zlib_inflate,
};
use super::header::{filter_inited_sources, ScriptMeta};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use rquickjs::{Context, Ctx, Function, Object, Runtime};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MEMORY_LIMIT_BYTES: usize = 64 * 1024 * 1024;
const MAX_STACK_BYTES: usize = 1024 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 4 * 1024 * 1024;
const HTTP_TIMEOUT: Duration = Duration::from_secs(12);
const DEFAULT_EXEC_TIMEOUT: Duration = Duration::from_secs(15);
const BRIDGE_JS: &str = include_str!("bridge.js");

#[derive(Clone, Debug)]
pub struct SandboxInitInfo {
    pub sources: BTreeMap<String, Vec<String>>,
    pub update_alert: Option<Value>,
}

enum SandboxCmd {
    RequestUrl {
        source: String,
        quality: String,
        music_info: Value,
        reply: mpsc::Sender<Result<String, String>>,
    },
    Shutdown,
}

pub struct SandboxHandle {
    tx: mpsc::Sender<SandboxCmd>,
}

impl SandboxHandle {
    pub fn spawn(
        script: String,
        meta: ScriptMeta,
        ignore_ssl: bool,
        allow_private_net: bool,
        exec_timeout: Duration,
    ) -> Result<(Self, SandboxInitInfo), String> {
        let (cmd_tx, cmd_rx) = mpsc::channel();
        let (init_tx, init_rx) = mpsc::channel();
        thread::Builder::new()
            .name("lx-quickjs-sandbox".into())
            .spawn(move || {
                sandbox_worker(
                    script,
                    meta,
                    ignore_ssl,
                    allow_private_net,
                    exec_timeout,
                    cmd_rx,
                    init_tx,
                );
            })
            .map_err(|e| format!("Failed to spawn QuickJS sandbox thread: {e}"))?;

        let init = init_rx
            .recv()
            .map_err(|_| "QuickJS sandbox exited during init".to_string())??;
        Ok((Self { tx: cmd_tx }, init))
    }

    pub fn spawn_default(
        script: String,
        meta: ScriptMeta,
        ignore_ssl: bool,
        allow_private_net: bool,
    ) -> Result<(Self, SandboxInitInfo), String> {
        Self::spawn(
            script,
            meta,
            ignore_ssl,
            allow_private_net,
            DEFAULT_EXEC_TIMEOUT,
        )
    }

    pub fn request_music_url(
        &self,
        source: &str,
        quality: &str,
        music_info: Value,
    ) -> Result<String, String> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.tx
            .send(SandboxCmd::RequestUrl {
                source: source.to_string(),
                quality: quality.to_string(),
                music_info,
                reply: reply_tx,
            })
            .map_err(|_| "QuickJS sandbox is closed".to_string())?;
        reply_rx
            .recv()
            .map_err(|_| "QuickJS sandbox dropped request reply".to_string())?
    }
}

impl Drop for SandboxHandle {
    fn drop(&mut self) {
        let _ = self.tx.send(SandboxCmd::Shutdown);
    }
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn sandbox_worker(
    script: String,
    meta: ScriptMeta,
    ignore_ssl: bool,
    allow_private_net: bool,
    exec_timeout: Duration,
    rx: mpsc::Receiver<SandboxCmd>,
    init_tx: mpsc::Sender<Result<SandboxInitInfo, String>>,
) {
    let runtime = match Runtime::new() {
        Ok(rt) => rt,
        Err(e) => {
            let _ = init_tx.send(Err(format!("QuickJS init failed: {e}")));
            return;
        }
    };
    runtime.set_memory_limit(MEMORY_LIMIT_BYTES);
    runtime.set_max_stack_size(MAX_STACK_BYTES);
    let deadline_ms = Arc::new(AtomicU64::new(0));
    let dl = deadline_ms.clone();
    runtime.set_interrupt_handler(Some(Box::new(move || {
        let target = dl.load(Ordering::Relaxed);
        target > 0 && now_epoch_ms() >= target
    })));

    let context = match Context::full(&runtime) {
        Ok(ctx) => ctx,
        Err(e) => {
            let _ = init_tx.send(Err(format!("QuickJS context failed: {e}")));
            return;
        }
    };

    let init_res = init_sandbox(
        &runtime,
        &context,
        &script,
        &meta,
        ignore_ssl,
        allow_private_net,
        &deadline_ms,
        exec_timeout,
    );
    let ok = init_res.is_ok();
    let _ = init_tx.send(init_res);
    if !ok {
        return;
    }

    while let Ok(cmd) = rx.recv() {
        match cmd {
            SandboxCmd::RequestUrl {
                source,
                quality,
                music_info,
                reply,
            } => {
                let res = invoke_music_url(
                    &runtime,
                    &context,
                    &source,
                    &quality,
                    &music_info,
                    allow_private_net,
                    &deadline_ms,
                    exec_timeout,
                );
                let _ = reply.send(res);
            }
            SandboxCmd::Shutdown => break,
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn init_sandbox(
    runtime: &Runtime,
    context: &Context,
    script: &str,
    meta: &ScriptMeta,
    ignore_ssl: bool,
    allow_private_net: bool,
    deadline_ms: &AtomicU64,
    exec_timeout: Duration,
) -> Result<SandboxInitInfo, String> {
    let http_client = Arc::new(build_http_client(ignore_ssl)?);
    let http_rt = Arc::new(
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| format!("Sandbox HTTP runtime failed: {e}"))?,
    );
    deadline_ms.store(
        now_epoch_ms().saturating_add(exec_timeout.as_millis() as u64),
        Ordering::Relaxed,
    );
    let res = context.with(|ctx| {
        install_host_functions(&ctx, http_client, http_rt, allow_private_net)?;
        let meta_json = serde_json::to_string(&json!({
            "name": meta.name,
            "description": meta.description,
            "version": meta.version,
            "author": meta.author,
            "homepage": meta.homepage,
            "rawScript": script,
        }))
        .map_err(|e| e.to_string())?;
        ctx.globals()
            .set("__lxMetaJson", meta_json)
            .map_err(|e| e.to_string())?;
        let _: rquickjs::Value = ctx
            .eval(BRIDGE_JS)
            .map_err(|e| format!("Bridge error: {e}"))?;
        let _: rquickjs::Value = ctx.eval(script).map_err(|e| format!("Script error: {e}"))?;
        Ok::<(), String>(())
    });
    if let Err(err) = res {
        let target = deadline_ms.swap(0, Ordering::Relaxed);
        if target > 0 && now_epoch_ms() >= target {
            return Err("QuickJS execution timed out".into());
        }
        return Err(err);
    }
    pump_jobs(runtime, deadline_ms)?;
    deadline_ms.store(0, Ordering::Relaxed);
    context.with(|ctx| {
        let json_str: String = ctx
            .eval("JSON.stringify(globalThis.__lxInitState || {})")
            .map_err(|e| e.to_string())?;
        let state: Value = serde_json::from_str(&json_str).map_err(|e| e.to_string())?;
        let data = state.get("data").unwrap_or(&Value::Null);
        let sources = filter_inited_sources(data);
        let update_alert = state.get("updateAlert").filter(|v| !v.is_null()).cloned();
        Ok(SandboxInitInfo {
            sources,
            update_alert,
        })
    })
}

fn install_host_functions<'js>(
    ctx: &Ctx<'js>,
    client: Arc<reqwest::Client>,
    http_rt: Arc<tokio::runtime::Runtime>,
    allow_private_net: bool,
) -> Result<(), String> {
    let globals = ctx.globals();
    let set_err = |e: rquickjs::Error| e.to_string();

    globals
        .set(
            "__lx_buf_from",
            Function::new(ctx.clone(), |input: String, enc: String| -> Vec<u8> {
                match enc.as_str() {
                    "base64" => BASE64.decode(input.as_bytes()).unwrap_or_default(),
                    "hex" => hex::decode(input.trim()).unwrap_or_default(),
                    _ => input.into_bytes(),
                }
            })
            .map_err(set_err)?,
        )
        .map_err(set_err)?;
    globals
        .set(
            "__lx_buf_to_string",
            Function::new(ctx.clone(), |bytes: Vec<u8>, enc: String| -> String {
                match enc.as_str() {
                    "base64" => BASE64.encode(&bytes),
                    "hex" => hex::encode(&bytes),
                    _ => String::from_utf8_lossy(&bytes).into_owned(),
                }
            })
            .map_err(set_err)?,
        )
        .map_err(set_err)?;
    globals
        .set(
            "__lx_aes_encrypt",
            Function::new(
                ctx.clone(),
                |buf: Vec<u8>, mode: String, key: Vec<u8>, iv: Vec<u8>| -> Vec<u8> {
                    aes_encrypt(&buf, &mode, &key, &iv).unwrap_or_default()
                },
            )
            .map_err(set_err)?,
        )
        .map_err(set_err)?;
    globals
        .set(
            "__lx_rsa_encrypt",
            Function::new(ctx.clone(), |buf: Vec<u8>, key: String| -> Vec<u8> {
                rsa_encrypt(&buf, &key).unwrap_or_default()
            })
            .map_err(set_err)?,
        )
        .map_err(set_err)?;
    globals
        .set(
            "__lx_random_bytes",
            Function::new(ctx.clone(), |size: usize| random_bytes(size)).map_err(set_err)?,
        )
        .map_err(set_err)?;
    globals
        .set(
            "__lx_md5",
            Function::new(ctx.clone(), |buf: Vec<u8>| md5_hex(&buf)).map_err(set_err)?,
        )
        .map_err(set_err)?;
    globals
        .set(
            "__lx_zlib_inflate",
            Function::new(ctx.clone(), |buf: Vec<u8>| {
                zlib_inflate(&buf).unwrap_or_default()
            })
            .map_err(set_err)?,
        )
        .map_err(set_err)?;
    globals
        .set(
            "__lx_zlib_deflate",
            Function::new(ctx.clone(), |buf: Vec<u8>| {
                zlib_deflate(&buf).unwrap_or_default()
            })
            .map_err(set_err)?,
        )
        .map_err(set_err)?;
    globals
        .set(
            "__lx_http_request",
            Function::new(ctx.clone(), move |url: String, opts_json: String| {
                perform_http_request(&client, &http_rt, &url, &opts_json, allow_private_net)
            })
            .map_err(set_err)?,
        )
        .map_err(set_err)?;
    Ok(())
}

fn build_http_client(ignore_ssl: bool) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .danger_accept_invalid_certs(ignore_ssl)
        .connect_timeout(Duration::from_secs(6))
        .timeout(HTTP_TIMEOUT)
        .build()
        .map_err(|e| format!("Failed to build sandbox HTTP client: {e}"))
}

fn perform_http_request(
    client: &reqwest::Client,
    rt: &tokio::runtime::Runtime,
    raw_url: &str,
    opts_json: &str,
    allow_private_net: bool,
) -> String {
    let url = match validate_external_url(raw_url, allow_private_net) {
        Ok(u) => u,
        Err(e) => return json!({ "error": e }).to_string(),
    };
    let opts: Value = serde_json::from_str(opts_json).unwrap_or(Value::Null);
    let method = opts
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or("GET")
        .to_ascii_uppercase();
    let req_method = reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET);

    let result = rt.block_on(async {
        let mut req = client.request(req_method, url);
        if let Some(headers) = opts.get("headers").and_then(Value::as_object) {
            for (k, v) in headers {
                if let Some(val) = v.as_str() {
                    req = req.header(k.as_str(), val);
                }
            }
        }
        if let Some(body) = opts.get("body") {
            match body {
                Value::String(s) => req = req.body(s.clone()),
                other => req = req.json(other),
            }
        }
        let resp = req.send().await.map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        let mut hdrs = serde_json::Map::new();
        for (k, v) in resp.headers() {
            if let Ok(s) = v.to_str() {
                hdrs.insert(k.as_str().to_string(), Value::String(s.to_string()));
            }
        }
        let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
        if bytes.len() > MAX_HTTP_BODY_BYTES {
            return Err("Response body exceeded 4 MiB limit".to_string());
        }
        Ok(json!({
            "statusCode": status,
            "headers": hdrs,
            "bodyText": String::from_utf8_lossy(&bytes),
        }))
    });

    match result {
        Ok(val) => val.to_string(),
        Err(e) => json!({ "error": e }).to_string(),
    }
}

fn pump_jobs(runtime: &Runtime, deadline_ms: &AtomicU64) -> Result<(), String> {
    let start = Instant::now();
    while runtime.is_job_pending() {
        let target = deadline_ms.load(Ordering::Relaxed);
        if target > 0 && now_epoch_ms() >= target {
            return Err("QuickJS execution timed out".into());
        }
        if start.elapsed() > DEFAULT_EXEC_TIMEOUT {
            return Err("QuickJS job queue timed out".into());
        }
        let _ = runtime.execute_pending_job();
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn invoke_music_url(
    runtime: &Runtime,
    context: &Context,
    source: &str,
    quality: &str,
    music_info: &Value,
    allow_private_net: bool,
    deadline_ms: &AtomicU64,
    exec_timeout: Duration,
) -> Result<String, String> {
    let info_json = serde_json::to_string(&json!({
        "type": quality,
        "musicInfo": music_info,
    }))
    .map_err(|e| e.to_string())?;

    deadline_ms.store(
        now_epoch_ms().saturating_add(exec_timeout.as_millis() as u64),
        Ordering::Relaxed,
    );
    let call_res = context.with(|ctx| {
        let func: Function = ctx
            .globals()
            .get("__lxInvokeRequest")
            .map_err(|e| e.to_string())?;
        func.call::<_, ()>((source, "musicUrl", info_json))
            .map_err(|e| format!("Request invocation failed: {e}"))
    });
    if let Err(err) = call_res {
        let target = deadline_ms.swap(0, Ordering::Relaxed);
        if target > 0 && now_epoch_ms() >= target {
            return Err("QuickJS execution timed out".into());
        }
        return Err(err);
    }
    let pump_res = pump_jobs(runtime, deadline_ms);
    deadline_ms.store(0, Ordering::Relaxed);
    pump_res?;

    let (ok, value) = context.with(|ctx| -> Result<(bool, String), String> {
        let pending: Object = ctx
            .globals()
            .get("__lxPending")
            .map_err(|e| e.to_string())?;
        let ok: bool = pending.get("ok").map_err(|e| e.to_string())?;
        let val: String = pending.get("value").map_err(|e| e.to_string())?;
        Ok((ok, val))
    })?;
    if !ok {
        return Err(value);
    }
    let validated = validate_external_url(&value, allow_private_net)?;
    Ok(validated.to_string())
}
