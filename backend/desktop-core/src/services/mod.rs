mod handlers_cache;
mod handlers_cover_lyrics;
mod handlers_dlna;
mod handlers_integrations;
mod handlers_local_library;
mod handlers_settings;
mod handlers_streaming;

use crate::events::BackendEvent;
use crate::protocol::PROTOCOL_VERSION;
use music_desktop_services::cover_cache::CoverArtCache;
use music_desktop_services::custom_themes::CustomThemesWatcher;
use music_desktop_services::discord_rpc::DiscordRpcService;
use music_desktop_services::local_library::LocalLibraryService;
use music_desktop_services::lyrics::LyricsService;
use music_desktop_services::mpris::MprisService;
use music_desktop_services::remote::RemoteServer;
use music_desktop_services::settings::{CustomCssWatcher, SettingsStore};
use music_desktop_services::streaming::StreamingService;
use music_dlna_cast::DlnaSession;
use music_local_store::Store;
use parking_lot::Mutex;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64};
use std::sync::{mpsc, Arc};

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

pub const METHODS: &[&str] = &[
    // Cover art cache
    "coverArtConfigure",
    "coverArtGet",
    "coverArtClear",
    "coverArtClearMemory",
    "coverArtSetMaxSize",
    "coverArtGetStats",
    // Settings, keyring, custom CSS
    "settingsInit",
    "settingsGet",
    "settingsSet",
    "settingsDelete",
    "passwordGet",
    "passwordSet",
    "passwordRemove",
    "customCssGet",
    "customCssSave",
    // Custom themes
    "customThemesInit",
    "customThemesGet",
    "customThemesReload",
    // Tag editor
    "tagEditorReadLocalImage",
    "tagEditorReadBatch",
    "tagEditorWriteBatch",
    "tagEditorCancel",
    // Lyrics orchestration
    "japaneseLyrics",
    "lyricsGetBySong",
    "lyricsCascadeWordLevel",
    "lyricsSearch",
    "lyricsGetByRemoteId",
    "lyricsClearCache",
    // Remote server
    "remoteConfigure",
    "remoteShutdown",
    "remoteGetClientCount",
    "remoteSetPort",
    "remoteSetUsername",
    "remoteSetPassword",
    "remoteUpdateState",
    "remoteUpdateSong",
    "remoteUpdateFavorite",
    "remoteUpdateRating",
    "remoteUpdateQueue",
    "remoteUpdateRadioStatus",
    "remoteUpdateConfirmQueueChanges",
    "remoteUpdateAccentColor",
    "remoteRespond",
    // Discord RPC
    "discordRpcInitialize",
    "discordRpcIsConnected",
    "discordRpcSetActivity",
    "discordRpcClearActivity",
    "discordRpcQuit",
    // Autodiscover
    "autodiscover",
    // MPRIS
    "mprisInit",
    "mprisUpdate",
    // DLNA
    "dlnaDiscover",
    "dlnaConnect",
    "dlnaDisconnect",
    "dlnaDisconnectPassive",
    "dlnaPlayUrl",
    "dlnaSetNextUrl",
    "dlnaClearNext",
    "dlnaPlay",
    "dlnaPause",
    "dlnaStop",
    "dlnaSeek",
    "dlnaVolume",
    "dlnaMute",
    "dlnaGetPosition",
    "dlnaSetRadioMode",
    "dlnaGroupAddMember",
    "dlnaGroupRemoveMember",
    "dlnaGroupMemberVolume",
    "dlnaGroupMemberMute",
    "dlnaGroupGetState",
    "dlnaGetSpeakerProperties",
    "dlnaSetSpeakerProperty",
    // Local music library
    "localLibraryRegister",
    "localLibraryDelete",
    "localLibraryScan",
    "localLibraryScanStatus",
    "localLibraryQuery",
    // Streaming search & metadata enrichment
    "streamingSearch",
    "streamingBiliPages",
    "metadataEnrich",
    "metadataCacheClear",
    // Server & lyrics cache + waveform clear
    "serverCacheSyncWatermark",
    "serverCacheGet",
    "serverCachePut",
    "serverCacheInvalidate",
    "serverCacheClear",
    "serverCachePurgeServer",
    "serverCacheReconcileEntities",
    "serverLyricsCacheGet",
    "serverLyricsCachePut",
    "waveformClear",
];

pub struct ServiceHub {
    pub(crate) store: Arc<Mutex<Option<Store>>>,
    pub(crate) api_cache_max_bytes: AtomicI64,
    pub(crate) cover_cache: Mutex<Option<Arc<CoverArtCache>>>,
    pub(crate) settings: Mutex<Option<Arc<SettingsStore>>>,
    pub(crate) store_dir: Mutex<Option<PathBuf>>,
    pub(crate) themes_dir: Mutex<Option<PathBuf>>,
    pub(crate) css_watcher: Mutex<Option<CustomCssWatcher>>,
    pub(crate) themes_watcher: Mutex<Option<CustomThemesWatcher>>,
    pub(crate) tag_cancel: Arc<AtomicBool>,
    pub(crate) local_library: LocalLibraryService,
    pub(crate) lyrics: LyricsService,
    pub(crate) streaming: StreamingService,
    pub(crate) remote: Arc<RemoteServer>,
    pub(crate) discord: Arc<DiscordRpcService>,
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

        let remote_cb = event_tx.clone();
        let remote = Arc::new(RemoteServer::new(Arc::new(move |ev| {
            remote_cb(BackendEvent::RemoteHostEvent {
                channel: ev.channel,
                payload: ev.payload,
            });
        })));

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
            tag_cancel: Arc::new(AtomicBool::new(false)),
            local_library: LocalLibraryService::new(store.clone()),
            lyrics: LyricsService::new(store.clone()),
            streaming: StreamingService::new(store),
            remote,
            discord: Arc::new(DiscordRpcService::default()),
            mpris: Mutex::new(None),
            dlna,
            event_tx,
        });
        Self { rt, hub }
    }

    pub fn shutdown(&self) {
        self.hub.local_library.shutdown();
        self.hub.remote.shutdown(4000);
        self.hub.discord.quit();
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
        session_id: String,
        request_id: String,
        method: String,
        params: Option<Value>,
        reply_tx: mpsc::Sender<Value>,
    ) {
        let hub = self.hub.clone();
        self.rt.spawn(async move {
            let outcome = dispatch_service(&hub, &method, params).await;
            let frame = match outcome {
                Ok(result) => json!({
                    "protocolVersion": PROTOCOL_VERSION,
                    "sessionId": session_id,
                    "requestId": request_id,
                    "result": result,
                }),
                Err((code, message)) => json!({
                    "protocolVersion": PROTOCOL_VERSION,
                    "sessionId": session_id,
                    "requestId": request_id,
                    "error": { "code": code, "message": message },
                }),
            };
            let _ = reply_tx.send(frame);
        });
    }
}

pub fn is_service_method(method: &str) -> bool {
    METHODS.contains(&method)
}

async fn dispatch_service(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    if method == "japaneseLyrics"
        || method.starts_with("coverArt")
        || method.starts_with("lyrics")
        || method.starts_with("tagEditor")
    {
        if let Some(res) = handlers_cover_lyrics::try_handle(hub, method, params).await {
            return res;
        }
    } else if method.starts_with("dlna") {
        if let Some(res) = handlers_dlna::try_handle(hub, method, params).await {
            return res;
        }
    } else if method.starts_with("settings")
        || method.starts_with("password")
        || method.starts_with("customCss")
        || method.starts_with("customThemes")
    {
        if let Some(res) = handlers_settings::try_handle(hub, method, params).await {
            return res;
        }
    } else if method.starts_with("localLibrary") {
        if let Some(res) = handlers_local_library::try_handle(hub, method, params).await {
            return res;
        }
    } else if method.starts_with("streaming") || method.starts_with("metadata") {
        if let Some(res) = handlers_streaming::try_handle(hub, method, params).await {
            return res;
        }
    } else if method.starts_with("serverCache")
        || method.starts_with("serverLyricsCache")
        || method == "waveformClear"
    {
        if let Some(res) = handlers_cache::try_handle(hub, method, params) {
            return res;
        }
    } else if method.starts_with("remote")
        || method.starts_with("discordRpc")
        || method == "autodiscover"
        || method.starts_with("mpris")
    {
        if let Some(res) = handlers_integrations::try_handle(hub, method, params).await {
            return res;
        }
    }
    Err(("UNSUPPORTED_METHOD", "Unsupported method".into()))
}
