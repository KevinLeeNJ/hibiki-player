use music_local_store::{LyricsBinding, LyricsCacheEntry, Scope, Store, StoreError};
use parking_lot::Mutex;
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

pub type Failure = (&'static str, &'static str);

include!(concat!(env!("OUT_DIR"), "/storage.rs"));

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Open {
    path: PathBuf,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ForSong {
    scope: Scope,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PutCache {
    scope: Scope,
    entry: LyricsCacheEntry,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PutBinding {
    scope: Scope,
    binding: LyricsBinding,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Page {
    offset: u32,
    limit: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WaveformGet {
    cache_key: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WaveformPut {
    cache_key: String,
    peaks: Vec<u8>,
}

/// The host decides where the database lives, so the store opens on request.
#[derive(Clone, Default)]
pub struct Storage {
    store: Arc<Mutex<Option<Store>>>,
}

impl Storage {
    pub fn shared_store(&self) -> Arc<Mutex<Option<Store>>> {
        self.store.clone()
    }

    pub fn execute(&mut self, method: &str, params: Option<&Value>) -> Result<Value, Failure> {
        match method {
            "storeOpen" => {
                let request: Open = parse(params)?;
                let opened = Store::open(&request.path).map_err(failure)?;
                *self.store.lock() = Some(opened);
                Ok(json!({ "method": method }))
            }
            _ => {
                let mut guard = self.store.lock();
                let store = guard
                    .as_mut()
                    .ok_or(("STORE_CLOSED", "Local store is not open"))?;
                run(store, method, params)
            }
        }
    }
}

fn run(store: &mut Store, method: &str, params: Option<&Value>) -> Result<Value, Failure> {
    match method {
        "lyricsCacheGet" => {
            let request: ForSong = parse(params)?;
            let entry = store
                .lyrics_cache(&request.scope, now()?)
                .map_err(failure)?;
            return Ok(json!({ "method": method, "entry": entry }));
        }
        "lyricsCachePut" => {
            let request: PutCache = parse(params)?;
            store
                .put_lyrics_cache(&request.scope, &request.entry)
                .map_err(failure)?;
        }
        "lyricsCacheFail" => {
            let request: ForSong = parse(params)?;
            store
                .record_cascade_failure(&request.scope)
                .map_err(failure)?;
        }
        "lyricsCacheClear" => store.clear_lyrics_cache().map_err(failure)?,
        "lyricsBindingGet" => {
            let request: ForSong = parse(params)?;
            let binding = store.lyrics_binding(&request.scope).map_err(failure)?;
            return Ok(json!({ "method": method, "binding": binding }));
        }
        "lyricsBindingPut" => {
            let request: PutBinding = parse(params)?;
            store
                .put_lyrics_binding(&request.scope, &request.binding)
                .map_err(failure)?;
        }
        "lyricsBindingList" => {
            let page: Page = parse(params)?;
            let bindings: Vec<Value> = store
                .lyrics_bindings(page.offset, page.limit)
                .map_err(failure)?
                .into_iter()
                .map(|(scope, binding)| json!({ "scope": scope, "binding": binding }))
                .collect();
            return Ok(json!({ "method": method, "bindings": bindings }));
        }
        "waveformGet" => {
            let request: WaveformGet = parse(params)?;
            let peaks = store.waveform_peaks(&request.cache_key).map_err(failure)?;
            return Ok(json!({ "method": method, "peaks": peaks }));
        }
        "waveformPut" => {
            let request: WaveformPut = parse(params)?;
            store
                .put_waveform_peaks(&request.cache_key, &request.peaks, now()?)
                .map_err(failure)?;
        }
        _ => return Err(("UNSUPPORTED_METHOD", "Unsupported method")),
    }
    Ok(json!({ "method": method }))
}

fn parse<T: DeserializeOwned>(params: Option<&Value>) -> Result<T, Failure> {
    params
        .cloned()
        .and_then(|params| serde_json::from_value(params).ok())
        .ok_or(("INVALID_REQUEST", "Invalid storage request"))
}

fn failure(error: StoreError) -> Failure {
    eprintln!("Local store failed: {error}");
    match error {
        StoreError::InvalidInput(_) => ("INVALID_REQUEST", "Invalid storage request"),
        StoreError::NewerSchema(_) => ("STORE_VERSION", "Local store is from a newer version"),
        StoreError::Database(_) | StoreError::Payload(_) => ("STORE_ERROR", "Local store failed"),
    }
}

fn now() -> Result<i64, Failure> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|elapsed| i64::try_from(elapsed.as_millis()).ok())
        .ok_or(("STORE_ERROR", "System clock is unavailable"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scope() -> Value {
        json!({ "serverId": "s", "accountId": "a", "songId": "1", "mediaVersion": "v" })
    }

    fn opened(directory: &tempfile::TempDir) -> Storage {
        let mut storage = Storage::default();
        let path = directory.path().join("local.sqlite3");
        storage
            .execute("storeOpen", Some(&json!({ "path": path })))
            .unwrap();
        storage
    }

    #[test]
    fn pending_cache_requests_preserve_order_without_blocking_transport() {
        use crate::protocol::Session;
        use std::sync::mpsc;
        use std::time::Duration;
        use tokio::sync::oneshot;

        let dir = tempfile::tempdir().unwrap();
        let mut session = Session::new();
        let (tx, rx) = oneshot::channel();
        let open = json!({ "path": dir.path().join("store.sqlite") });
        session.handle_call("storeOpen", Some(open), tx);
        rx.blocking_recv().unwrap().unwrap();

        // Simulate the shared store being busy serving a local cover.
        let shared = session.shared_store();
        let guard = shared.lock();
        let (ready, done) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            let mut send = |method: &str, params| {
                let (tx, rx) = oneshot::channel();
                session.handle_call(method, Some(params), tx);
                rx
            };
            let lyrics = send("lyricsBindingGet", json!({ "scope": scope() }));
            let peaks = json!(vec![42; 256]);
            let put = send("waveformPut", json!({ "cacheKey": "key", "peaks": peaks }));
            let get = send("waveformGet", json!({ "cacheKey": "key" }));
            for paused in [true, false] {
                send("setPaused", json!({ "paused": paused }))
                    .blocking_recv()
                    .unwrap()
                    .unwrap();
                let state = send("snapshot", json!({}))
                    .blocking_recv()
                    .unwrap()
                    .unwrap();
                assert_eq!(state["snapshot"]["paused"], paused);
            }
            ready.send(()).unwrap();
            lyrics.blocking_recv().unwrap().unwrap();
            put.blocking_recv().unwrap().unwrap();
            assert_eq!(get.blocking_recv().unwrap().unwrap()["peaks"], peaks);
        });
        let result = done.recv_timeout(Duration::from_secs(2));
        drop(guard);
        result.expect("transport stalled behind the store mutex");
        worker.join().unwrap();
    }

    #[test]
    fn every_data_method_requires_an_open_store() {
        for method in METHODS.iter().copied().filter(|m| *m != "storeOpen") {
            let error = Storage::default().execute(method, None).unwrap_err();
            assert_eq!(error.0, "STORE_CLOSED", "{method}");
        }
    }

    #[test]
    fn cache_and_bindings_round_trip_through_the_protocol_shape() {
        let directory = tempfile::tempdir().unwrap();
        let mut storage = opened(&directory);
        let entry = json!({ "fetchedAt": 1, "expiresAt": i64::MAX, "cascadeFailures": 0,
            "payload": { "result": null } });
        let put = json!({ "scope": scope(), "entry": entry });
        storage.execute("lyricsCachePut", Some(&put)).unwrap();
        let song = json!({ "scope": scope() });
        storage.execute("lyricsCacheFail", Some(&song)).unwrap();
        let cached = storage.execute("lyricsCacheGet", Some(&song)).unwrap();
        assert_eq!(cached["entry"]["cascadeFailures"], 1);
        assert_eq!(cached["entry"]["payload"], json!({ "result": null }));

        let binding = json!({ "selection": { "id": "x" }, "offsetMs": null });
        let put = json!({ "scope": scope(), "binding": binding });
        storage.execute("lyricsBindingPut", Some(&put)).unwrap();
        storage.execute("lyricsCacheClear", None).unwrap();
        let cached = storage.execute("lyricsCacheGet", Some(&song)).unwrap();
        assert_eq!(cached["entry"], Value::Null);
        let kept = storage.execute("lyricsBindingGet", Some(&song)).unwrap();
        assert_eq!(kept["binding"], binding);
        let page = json!({ "offset": 0, "limit": 100 });
        let list = storage.execute("lyricsBindingList", Some(&page)).unwrap();
        assert_eq!(
            list["bindings"],
            json!([{ "scope": scope(), "binding": binding }])
        );
    }

    #[test]
    fn malformed_requests_are_rejected_without_closing_the_store() {
        let directory = tempfile::tempdir().unwrap();
        let mut storage = opened(&directory);
        let mut extra = scope();
        extra["url"] = json!("https://example.test");
        for params in [None, Some(json!({})), Some(json!({ "scope": extra }))] {
            let error = storage
                .execute("lyricsCacheGet", params.as_ref())
                .unwrap_err();
            assert_eq!(error.0, "INVALID_REQUEST");
        }
        let song = json!({ "scope": scope() });
        assert!(storage.execute("lyricsCacheGet", Some(&song)).is_ok());
    }
}
