use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use music_desktop_services::cover_cache::{
    apply_proxy_config, send_routed, should_bypass_proxy, OriginRouter, ProxyConfig, RouteChoice,
    RoutePersistHook,
};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use url::Url;

pub struct HttpProxyState {
    ignore_ssl: AtomicBool,
    proxy_enabled: AtomicBool,
    allowed_origins: RwLock<HashSet<String>>,
    router: Arc<OriginRouter>,
    secure_client: RwLock<reqwest::Client>,
    secure_direct_client: reqwest::Client,
    insecure_client: RwLock<reqwest::Client>,
    insecure_direct_client: reqwest::Client,
}

impl HttpProxyState {
    fn build_client(ignore_ssl: bool, proxy: &ProxyConfig) -> Result<reqwest::Client, String> {
        let mut builder = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(3))
            .tcp_nodelay(true)
            .timeout(Duration::from_secs(30));
        if ignore_ssl {
            builder = builder.danger_accept_invalid_certs(true);
        }
        builder = apply_proxy_config(builder, proxy)?;
        builder
            .build()
            .map_err(|e| format!("Failed building HTTP client: {e}"))
    }

    pub fn new(ignore_ssl: bool) -> Self {
        let direct_cfg = ProxyConfig::default();
        let secure_direct_client =
            Self::build_client(false, &direct_cfg).expect("reqwest direct client");
        let insecure_direct_client =
            Self::build_client(true, &direct_cfg).expect("reqwest insecure direct client");
        Self {
            ignore_ssl: AtomicBool::new(ignore_ssl),
            proxy_enabled: AtomicBool::new(false),
            allowed_origins: RwLock::new(HashSet::new()),
            router: Arc::new(OriginRouter::default()),
            secure_client: RwLock::new(secure_direct_client.clone()),
            secure_direct_client,
            insecure_client: RwLock::new(insecure_direct_client.clone()),
            insecure_direct_client,
        }
    }

    pub fn set_route_persist_hook(&self, hook: Option<RoutePersistHook>) {
        self.router.set_persist_hook(hook);
    }

    pub fn set_origin_routes(&self, routes: HashMap<String, RouteChoice>) {
        self.router.replace_routes(routes);
    }

    pub fn configure_proxy(&self, config: &ProxyConfig) -> Result<(), String> {
        if config.enabled {
            let secure = Self::build_client(false, config)?;
            let insecure = Self::build_client(true, config)?;
            *self.secure_client.write() = secure;
            *self.insecure_client.write() = insecure;
        } else {
            *self.secure_client.write() = self.secure_direct_client.clone();
            *self.insecure_client.write() = self.insecure_direct_client.clone();
        }
        self.proxy_enabled.store(config.enabled, Ordering::Release);
        Ok(())
    }

    pub fn is_proxy_enabled(&self) -> bool {
        self.proxy_enabled.load(Ordering::Acquire)
    }

    pub fn set_ignore_ssl(&self, enabled: bool) {
        self.ignore_ssl.store(enabled, Ordering::Release);
    }

    pub fn is_ignore_ssl(&self) -> bool {
        self.ignore_ssl.load(Ordering::Acquire)
    }

    pub fn register_origins(&self, urls: &[String]) {
        let mut guard = self.allowed_origins.write();
        for raw in urls {
            if let Some(origin) = canonical_origin(raw) {
                guard.insert(origin);
            }
        }
    }

    #[cfg(test)]
    fn prefers_direct(&self, origin: &str) -> bool {
        self.router.preferred(origin) == Some(RouteChoice::Direct)
    }

    #[cfg(test)]
    fn remember_direct(&self, origin: &str) {
        self.router.remember(origin, RouteChoice::Direct);
    }

    pub fn is_target_allowed(&self, raw_url: &str) -> Result<Url, String> {
        let parsed = Url::parse(raw_url).map_err(|e| format!("Invalid URL: {e}"))?;
        if parsed.scheme() != "https" && parsed.scheme() != "http" {
            return Err("Unsupported URL scheme for proxy".into());
        }
        let origin = parsed.origin().ascii_serialization();
        if !self.allowed_origins.read().contains(&origin) {
            return Err(format!("Origin {origin} is not a configured music server"));
        }
        Ok(parsed)
    }

    pub async fn send_frame(&self, req: ProxyHttpRequest) -> Result<Vec<u8>, String> {
        let parsed = self.is_target_allowed(&req.url)?;
        let method = reqwest::Method::from_bytes(req.method.to_ascii_uppercase().as_bytes())
            .map_err(|_| format!("Invalid HTTP method: {}", req.method))?;

        let body_bytes = if let Some(body_b64) = &req.body_base64 {
            Some(
                BASE64
                    .decode(body_b64)
                    .map_err(|e| format!("Invalid base64 body: {e}"))?,
            )
        } else {
            None
        };

        let origin = parsed.origin().ascii_serialization();
        let bypass_proxy = should_bypass_proxy(&req.url);
        let allow_race = matches!(method, reqwest::Method::GET | reqwest::Method::HEAD);
        let send_with = |client: &reqwest::Client| {
            let mut builder = client.request(method.clone(), parsed.clone());
            if let Some(timeout_ms) = req.timeout_ms {
                builder = builder.timeout(Duration::from_millis(timeout_ms.clamp(1_000, 120_000)));
            }
            for (name, value) in &req.headers {
                if !name.eq_ignore_ascii_case("host")
                    && !name.eq_ignore_ascii_case("content-length")
                {
                    builder = builder.header(name, value);
                }
            }
            if let Some(bytes) = &body_bytes {
                builder = builder.body(bytes.clone());
            }
            builder.send()
        };

        let (proxy_client, direct_client) = if self.is_ignore_ssl() {
            (
                self.insecure_client.read().clone(),
                &self.insecure_direct_client,
            )
        } else {
            (
                self.secure_client.read().clone(),
                &self.secure_direct_client,
            )
        };

        let response = send_routed(
            &self.router,
            Some(origin.as_str()),
            self.is_proxy_enabled(),
            bypass_proxy,
            allow_race,
            |choice| {
                let chosen = match choice {
                    RouteChoice::Direct => direct_client,
                    RouteChoice::Proxy => &proxy_client,
                };
                send_with(chosen)
            },
        )
        .await
        .map_err(|e| format!("Proxy request failed: {e}"))?;
        let status = response.status().as_u16();
        let status_text = response
            .status()
            .canonical_reason()
            .unwrap_or("")
            .to_string();
        let mut headers = HashMap::new();
        for (k, v) in response.headers() {
            if let Ok(val) = v.to_str() {
                headers.insert(k.as_str().to_ascii_lowercase(), val.to_string());
            }
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|e| format!("Failed reading proxy response: {e}"))?;

        encode_proxy_response_frame(status, status_text, headers, &bytes)
    }
}

/// Binary response envelope: `[u32 LE meta_len][UTF-8 JSON meta][raw response body bytes]`.
/// Avoids double JSON-escaping large API payloads in Rust and double JSON.parse in JS.
pub fn encode_proxy_response_frame(
    status: u16,
    status_text: String,
    headers: HashMap<String, String>,
    body: &[u8],
) -> Result<Vec<u8>, String> {
    let meta = ProxyHttpResponseMeta {
        status,
        status_text,
        headers,
    };
    let meta_bytes =
        serde_json::to_vec(&meta).map_err(|e| format!("Failed encoding proxy metadata: {e}"))?;
    let meta_len = u32::try_from(meta_bytes.len())
        .map_err(|_| "Proxy response metadata exceeds u32 length".to_string())?;
    let mut frame = Vec::with_capacity(4 + meta_bytes.len() + body.len());
    frame.extend_from_slice(&meta_len.to_le_bytes());
    frame.extend_from_slice(&meta_bytes);
    frame.extend_from_slice(body);
    Ok(frame)
}

fn canonical_origin(raw: &str) -> Option<String> {
    let parsed = Url::parse(raw.trim()).ok()?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return None;
    }
    Some(parsed.origin().ascii_serialization())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyHttpRequest {
    pub url: String,
    pub method: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub body_base64: Option<String>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProxyHttpResponseMeta {
    pub status: u16,
    pub status_text: String,
    pub headers: HashMap<String, String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_registered_http_and_https_origins_and_blocks_unregistered() {
        let state = HttpProxyState::new(false);
        state.register_origins(&[
            "https://music.local:4533/rest".into(),
            "http://192.168.1.20:4533".into(),
        ]);
        assert!(!state.is_ignore_ssl());
        assert!(state
            .is_target_allowed("https://music.local:4533/rest/ping")
            .is_ok());
        assert!(state
            .is_target_allowed("http://192.168.1.20:4533/auth/login")
            .is_ok());
        assert!(state
            .is_target_allowed("https://untrusted.example.com/rest/ping")
            .is_err());

        state.set_ignore_ssl(true);
        assert!(state.is_ignore_ssl());
        assert!(state
            .is_target_allowed("https://music.local:4533/rest/ping")
            .is_ok());
        assert!(state
            .is_target_allowed("https://untrusted.example.com/rest/ping")
            .is_err());
    }

    #[test]
    fn encodes_binary_proxy_frame_and_caches_direct_origins() {
        let mut headers = HashMap::new();
        headers.insert(
            "content-type".into(),
            "application/json; charset=utf-8".into(),
        );
        headers.insert("x-total-count".into(), "1200".into());
        let body = br#"[{"id":"s1","title":"Song"}]"#;
        let frame = encode_proxy_response_frame(200, "OK".into(), headers, body).unwrap();

        let meta_len = u32::from_le_bytes(frame[0..4].try_into().unwrap()) as usize;
        let meta: serde_json::Value = serde_json::from_slice(&frame[4..4 + meta_len]).unwrap();
        assert_eq!(meta["status"], 200);
        assert_eq!(meta["statusText"], "OK");
        assert_eq!(meta["headers"]["x-total-count"], "1200");
        assert_eq!(&frame[4 + meta_len..], body);

        let state = HttpProxyState::new(true);
        let origin = "https://music.example.com";
        assert!(!state.prefers_direct(origin));
        state.remember_direct(origin);
        assert!(state.prefers_direct(origin));
        assert!(!state.prefers_direct("https://other.example.com"));
    }
}
