mod handlers_cache;
mod handlers_cover_lyrics;
mod handlers_dlna;
mod handlers_integrations;
mod handlers_local_library;
mod handlers_settings;
mod handlers_streaming;

use crate::events::BackendEvent;
use music_desktop_services::cover_cache::CoverArtCache;
use music_desktop_services::custom_themes::CustomThemesWatcher;
use music_desktop_services::local_library::LocalLibraryService;
use music_desktop_services::lyrics::LyricsService;
use music_desktop_services::mpris::MprisService;
use music_desktop_services::settings::{CustomCssWatcher, SettingsStore};
use music_desktop_services::streaming::StreamingService;
use music_desktop_services::user_source::UserSourceService;
use music_dlna_cast::DlnaSession;
use music_local_store::Store;
use parking_lot::Mutex;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::AtomicI64;
use std::sync::Arc;
use tokio::sync::oneshot;

pub(super) type SvcRes = Result<Value, (&'static str, String)>;

pub(super) fn parse<T: DeserializeOwned>(
    params: Option<Value>,
) -> Result<T, (&'static str, String)> {
    params
        .ok_or(("INVALID_REQUEST", "Missing params".into()))
        .and_then(|v| {
            serde_json::from_value(v)
                .map_err(|e| ("INVALID_REQUEST", format!("Invalid params: {e}")))
        })
}

include!(concat!(env!("OUT_DIR"), "/services.rs"));

pub struct ServiceHub {
    pub(crate) store: Arc<Mutex<Option<Store>>>,
    pub(crate) api_cache_max_bytes: AtomicI64,
    pub(crate) cover_cache: Mutex<Option<Arc<CoverArtCache>>>,
    pub(crate) settings: Mutex<Option<Arc<SettingsStore>>>,
    pub(crate) store_dir: Mutex<Option<PathBuf>>,
    pub(crate) themes_dir: Mutex<Option<PathBuf>>,
    pub(crate) css_watcher: Mutex<Option<CustomCssWatcher>>,
    pub(crate) themes_watcher: Mutex<Option<CustomThemesWatcher>>,
    pub(crate) local_library: LocalLibraryService,
    pub(crate) lyrics: LyricsService,
    pub(crate) streaming: StreamingService,
    pub(crate) user_source: Arc<UserSourceService>,
    pub(crate) mpris: Mutex<Option<Arc<MprisService>>>,
    pub(crate) dlna: Arc<DlnaSession>,
    pub(crate) event_tx: Arc<dyn Fn(BackendEvent) + Send + Sync>,
}

pub struct Services {
    rt: tokio::runtime::Runtime,
    hub: Arc<ServiceHub>,
}

impl Services {
    pub fn new(
        store: Arc<Mutex<Option<Store>>>,
        event_tx: Arc<dyn Fn(BackendEvent) + Send + Sync>,
    ) -> Self {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(4)
            .enable_all()
            .thread_name("desktop-services")
            .build()
            .expect("tokio runtime for desktop services");

        let dlna_cb = event_tx.clone();
        let dlna = Arc::new(DlnaSession::new(Arc::new(move |ev| {
            dlna_cb(BackendEvent::DlnaHostEvent {
                channel: ev.channel,
                payload: ev.payload,
            });
        })));

        let hub = Arc::new(ServiceHub {
            store: store.clone(),
            api_cache_max_bytes: AtomicI64::new(512 * 1024 * 1024 / 10),
            cover_cache: Mutex::new(None),
            settings: Mutex::new(None),
            store_dir: Mutex::new(None),
            themes_dir: Mutex::new(None),
            css_watcher: Mutex::new(None),
            themes_watcher: Mutex::new(None),
            local_library: LocalLibraryService::new(store.clone()),
            lyrics: LyricsService::new(store.clone()),
            streaming: StreamingService::new(store.clone()),
            user_source: Arc::new(UserSourceService::new(store)),
            mpris: Mutex::new(None),
            dlna,
            event_tx,
        });
        Self { rt, hub }
    }

    pub fn shutdown(&self) {
        self.hub.local_library.shutdown();
        *self.hub.css_watcher.lock() = None;
        *self.hub.themes_watcher.lock() = None;
    }

    pub fn cover_cache(&self) -> Option<Arc<CoverArtCache>> {
        self.hub.cover_cache.lock().clone()
    }

    pub fn settings_store(&self) -> Option<Arc<SettingsStore>> {
        self.hub.settings.lock().clone()
    }

    pub fn spawn_request(
        &self,
        method: String,
        params: Option<Value>,
        reply_tx: oneshot::Sender<Result<Value, String>>,
    ) {
        let hub = self.hub.clone();
        self.rt.spawn(async move {
            let outcome = dispatch_service(&hub, &method, params)
                .await
                .and_then(|mut response| {
                    let fields = response.as_object_mut().ok_or_else(|| {
                        ("SERVICE_ERROR", format!("Invalid response for {method}"))
                    })?;
                    fields.insert("method".into(), Value::String(method));
                    Ok(response)
                })
                .map_err(|(code, message)| format!("{code}: {message}"));
            let _ = reply_tx.send(outcome);
        });
    }
}
