use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

const RACE_STAGGER: Duration = Duration::from_millis(250);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RouteChoice {
    Direct,
    Proxy,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ProxyConfig {
    pub enabled: bool,
    pub url: Option<String>,
}

impl ProxyConfig {
    pub fn normalized(enabled: bool, url: Option<String>) -> Self {
        let cleaned = url.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        Self {
            enabled,
            url: cleaned,
        }
    }
}

pub type RoutePersistHook = Arc<dyn Fn(HashMap<String, RouteChoice>) + Send + Sync>;

#[derive(Default)]
pub struct OriginRouter {
    routes: RwLock<HashMap<String, RouteChoice>>,
    persist_hook: RwLock<Option<RoutePersistHook>>,
}

impl OriginRouter {
    pub fn new(initial: HashMap<String, RouteChoice>) -> Self {
        Self {
            routes: RwLock::new(initial),
            persist_hook: RwLock::new(None),
        }
    }

    pub fn set_persist_hook(&self, hook: Option<RoutePersistHook>) {
        *self.persist_hook.write() = hook;
    }

    pub fn replace_routes(&self, routes: HashMap<String, RouteChoice>) {
        *self.routes.write() = routes;
    }

    pub fn snapshot(&self) -> HashMap<String, RouteChoice> {
        self.routes.read().clone()
    }

    pub fn preferred(&self, origin: &str) -> Option<RouteChoice> {
        self.routes.read().get(origin).copied()
    }

    pub fn remember(&self, origin: &str, choice: RouteChoice) {
        let (changed, snapshot) = {
            let mut guard = self.routes.write();
            if guard.get(origin).copied() == Some(choice) {
                return;
            }
            guard.insert(origin.to_string(), choice);
            (true, guard.clone())
        };
        if changed {
            if let Some(hook) = self.persist_hook.read().clone() {
                hook(snapshot);
            }
        }
    }

    pub fn forget(&self, origin: &str) {
        let (changed, snapshot) = {
            let mut guard = self.routes.write();
            if guard.remove(origin).is_none() {
                return;
            }
            (true, guard.clone())
        };
        if changed {
            if let Some(hook) = self.persist_hook.read().clone() {
                hook(snapshot);
            }
        }
    }
}

/// Applies proxy settings onto a `reqwest::ClientBuilder`.
/// When `proxy.enabled` is `false`, forces direct connections (`no_proxy`).
pub fn apply_proxy_config(
    builder: reqwest::ClientBuilder,
    proxy: &ProxyConfig,
) -> Result<reqwest::ClientBuilder, String> {
    if !proxy.enabled {
        return Ok(builder.no_proxy());
    }
    if let Some(url) = proxy.url.as_deref() {
        let parsed = reqwest::Proxy::all(url).map_err(|e| format!("Invalid proxy URL: {e}"))?;
        return Ok(builder.no_proxy().proxy(parsed));
    }
    Ok(builder)
}

/// Executes a request according to direct-by-default or staggered-race proxy routing.
/// Set `allow_race = false` for non-idempotent methods (POST/PUT/DELETE) to avoid duplicate writes.
pub async fn send_routed<T, E, F, Fut>(
    router: &OriginRouter,
    origin: Option<&str>,
    proxy_enabled: bool,
    bypass_proxy: bool,
    allow_race: bool,
    send: F,
) -> Result<T, E>
where
    F: Fn(RouteChoice) -> Fut,
    Fut: std::future::Future<Output = Result<T, E>>,
{
    if !proxy_enabled || bypass_proxy {
        return send(RouteChoice::Direct).await;
    }

    let remembered = origin.and_then(|key| router.preferred(key));
    if let Some(first) = remembered {
        let second = match first {
            RouteChoice::Direct => RouteChoice::Proxy,
            RouteChoice::Proxy => RouteChoice::Direct,
        };
        return match send(first).await {
            Ok(ok) => Ok(ok),
            Err(first_err) => match send(second).await {
                Ok(ok) => {
                    if let Some(key) = origin {
                        router.remember(key, second);
                    }
                    Ok(ok)
                }
                Err(_) => Err(first_err),
            },
        };
    }

    if !allow_race {
        return match send(RouteChoice::Direct).await {
            Ok(ok) => {
                if let Some(key) = origin {
                    router.remember(key, RouteChoice::Direct);
                }
                Ok(ok)
            }
            Err(direct_err) => match send(RouteChoice::Proxy).await {
                Ok(ok) => {
                    if let Some(key) = origin {
                        router.remember(key, RouteChoice::Proxy);
                    }
                    Ok(ok)
                }
                Err(_) => Err(direct_err),
            },
        };
    }

    // Idempotent GET/HEAD: give Direct a short head start, then race Proxy.
    let direct_fut = send(RouteChoice::Direct);
    let proxy_fut = send(RouteChoice::Proxy);
    tokio::pin!(direct_fut);
    tokio::pin!(proxy_fut);

    let sleep = tokio::time::sleep(RACE_STAGGER);
    tokio::pin!(sleep);
    let direct_err = tokio::select! {
        res = &mut direct_fut => match res {
            Ok(ok) => {
                if let Some(key) = origin {
                    router.remember(key, RouteChoice::Direct);
                }
                return Ok(ok);
            }
            Err(err) => Some(err),
        },
        _ = &mut sleep => None,
    };

    if let Some(first_err) = direct_err {
        return match proxy_fut.await {
            Ok(ok) => {
                if let Some(key) = origin {
                    router.remember(key, RouteChoice::Proxy);
                }
                Ok(ok)
            }
            Err(_) => Err(first_err),
        };
    }

    tokio::select! {
        d_res = &mut direct_fut => match d_res {
            Ok(ok) => {
                if let Some(key) = origin {
                    router.remember(key, RouteChoice::Direct);
                }
                Ok(ok)
            }
            Err(d_err) => match proxy_fut.await {
                Ok(ok) => {
                    if let Some(key) = origin {
                        router.remember(key, RouteChoice::Proxy);
                    }
                    Ok(ok)
                }
                Err(_) => Err(d_err),
            },
        },
        p_res = &mut proxy_fut => match p_res {
            Ok(ok) => {
                if let Some(key) = origin {
                    router.remember(key, RouteChoice::Proxy);
                }
                Ok(ok)
            }
            Err(p_err) => match direct_fut.await {
                Ok(ok) => {
                    if let Some(key) = origin {
                        router.remember(key, RouteChoice::Direct);
                    }
                    Ok(ok)
                }
                Err(_) => Err(p_err),
            },
        },
    }
}

/// Returns candidate higher-resolution cache keys to reuse for a thumbnail request.
/// Example: `subsonic:srv::al-1:360` -> `["subsonic:srv::al-1:1000"]`.
pub fn higher_res_fallback_keys(cache_key: &str) -> Vec<String> {
    let Some((prefix, tail)) = cache_key.rsplit_once(':') else {
        return Vec::new();
    };
    let Ok(size) = tail.parse::<u32>() else {
        return Vec::new();
    };
    if size >= 1000 || size == 0 {
        return Vec::new();
    }
    vec![format!("{prefix}:1000")]
}
