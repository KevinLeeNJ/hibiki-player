use super::{require_library_id, spawn_item2vec_retrain};
use crate::services::{parse, ServiceHub, SvcRes};
use music_desktop_services::recommendation::{
    default_encoder, ClapBundleSpec, ClapEncoder, ClapExtractor, ClapJobState, ClapModelManager,
    GenreTextTable, ModelDownloadState, OnnxClapEncoder,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OptionalLibraryIdParams {
    #[serde(default)]
    library_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum ModelControlAction {
    Start,
    Pause,
    Rebuild,
    RetrainItem2Vec,
    Download,
    PauseDownload,
    CancelDownload,
    DeleteModel,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelControlParams {
    #[serde(default)]
    library_id: Option<String>,
    action: ModelControlAction,
    #[serde(default)]
    region_preset: Option<String>,
    #[serde(default)]
    mirror_base_url: Option<String>,
}

pub(super) fn handle_model_status(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: OptionalLibraryIdParams = match params {
        Some(v) if !v.is_null() => serde_json::from_value(v)
            .map_err(|e| ("INVALID_REQUEST", format!("Invalid params: {e}")))?,
        _ => OptionalLibraryIdParams::default(),
    };
    let lib_id = p
        .library_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let (embedding_count, item2vec_count, classification_count) = if let Some(library_id) = lib_id {
        let guard = hub.store.lock();
        let store = guard
            .as_ref()
            .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
        let embeddings = store
            .list_track_embeddings(library_id, &hub.recommendation.clap_model_version)
            .map_err(|e| ("STORE_ERROR", e.to_string()))?
            .len();
        let i2v = store
            .list_item2vec_embeddings(library_id)
            .map_err(|e| ("STORE_ERROR", e.to_string()))?
            .len();
        let cls = store
            .list_track_classifications(library_id)
            .map_err(|e| ("STORE_ERROR", e.to_string()))?
            .len();
        (embeddings, i2v, cls)
    } else {
        (0, 0, 0)
    };
    let clap = hub.clap_extractor.read().status();
    let default_spec = ClapBundleSpec::for_region(None, None);
    let model_status = ensure_model_manager(hub, &default_spec).status();
    let model = json!({
        "state": model_status.state,
        "stage": model_status.stage,
        "version": model_status.version,
        "downloadedBytes": model_status.downloaded_bytes,
        "totalBytes": model_status.total_bytes,
        "modelPath": model_status.model_path,
        "lastError": model_status.last_error,
        "backend": clap.backend,
    });
    Ok(json!({
        "data": {
            "clap": clap,
            "model": model,
            "embeddingCount": embedding_count,
            "item2vecCount": item2vec_count,
            "classificationCount": classification_count,
        }
    }))
}

fn resolve_model_data_dir(hub: &ServiceHub) -> PathBuf {
    hub.store_dir
        .lock()
        .clone()
        .unwrap_or_else(|| std::env::temp_dir().join("hibiki-player"))
}

fn ensure_model_manager(hub: &ServiceHub, spec: &ClapBundleSpec) -> ClapModelManager {
    let mut guard = hub.clap_model_manager.lock();
    if let Some(manager) = guard.as_ref() {
        return manager.clone();
    }
    let data_dir = resolve_model_data_dir(hub);
    let manager = ClapModelManager::new(&data_dir, &spec.model);
    *guard = Some(manager.clone());
    manager
}

fn build_clap_extractor(
    version: &str,
    model_path: Option<&Path>,
    genre_table_path: Option<&Path>,
    runtime_path: Option<&Path>,
) -> ClapExtractor {
    let encoder = match (model_path, runtime_path) {
        (Some(model), Some(rt)) if model.is_file() && rt.is_file() => {
            OnnxClapEncoder::from_file(model, Some(rt))
                .map(|e| Arc::new(e) as Arc<dyn ClapEncoder>)
                .unwrap_or_else(|_| default_encoder(Some(model)))
        }
        _ => default_encoder(model_path),
    };
    let genre_table = genre_table_path
        .filter(|p| p.is_file())
        .and_then(|p| GenreTextTable::load_from_path(p).ok())
        .map(Arc::new);
    ClapExtractor::new(version, encoder, genre_table)
}

fn spawn_model_download(hub: Arc<ServiceHub>, spec: ClapBundleSpec) {
    let manager = ensure_model_manager(&hub, &spec);
    if manager.status().state == ModelDownloadState::Downloading {
        return;
    }
    manager.mark_starting(spec.total_expected_bytes());
    tokio::spawn(async move {
        if let Ok(model_path) = manager.download_bundle(&spec).await {
            let genre_path = manager.genre_table_path(&spec.version);
            let runtime_path = manager.runtime_path(&spec.version);
            let version = spec.version.clone();
            let extractor = tokio::task::spawn_blocking(move || {
                build_clap_extractor(
                    &version,
                    Some(&model_path),
                    Some(&genre_path),
                    runtime_path.as_deref(),
                )
            })
            .await;
            if let Ok(new_extractor) = extractor {
                *hub.clap_extractor.write() = new_extractor;
            }
        }
    });
}

pub(super) fn handle_model_control(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: ModelControlParams = parse(params)?;
    match p.action {
        ModelControlAction::Start => {
            let library_id = require_library_id(p.library_id)?;
            if hub.clap_extractor.read().status().state != ClapJobState::Running {
                spawn_clap_extract(Arc::clone(hub), library_id, false);
            }
        }
        ModelControlAction::Pause => {
            hub.clap_extractor.read().pause();
        }
        ModelControlAction::Rebuild => {
            let library_id = require_library_id(p.library_id)?;
            hub.clap_extractor.read().cancel();
            spawn_clap_extract(Arc::clone(hub), library_id, true);
        }
        ModelControlAction::RetrainItem2Vec => {
            let library_id = require_library_id(p.library_id)?;
            spawn_item2vec_retrain(Arc::clone(hub), library_id);
        }
        ModelControlAction::Download => {
            let spec = ClapBundleSpec::for_region(
                p.region_preset.as_deref(),
                p.mirror_base_url.as_deref(),
            );
            spawn_model_download(Arc::clone(hub), spec);
        }
        ModelControlAction::PauseDownload => {
            let spec = ClapBundleSpec::for_region(None, None);
            ensure_model_manager(hub, &spec).pause();
        }
        ModelControlAction::CancelDownload => {
            let spec = ClapBundleSpec::for_region(None, None);
            ensure_model_manager(hub, &spec).cancel();
        }
        ModelControlAction::DeleteModel => {
            hub.clap_extractor.read().cancel();
            let spec = ClapBundleSpec::for_region(
                p.region_preset.as_deref(),
                p.mirror_base_url.as_deref(),
            );
            ensure_model_manager(hub, &spec)
                .delete_model(&spec.version)
                .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            *hub.clap_extractor.write() = ClapExtractor::new(
                hub.recommendation.clap_model_version.clone(),
                default_encoder(None),
                None,
            );
        }
    }
    Ok(json!({ "data": { "ok": true } }))
}

fn spawn_clap_extract(hub: Arc<ServiceHub>, library_id: String, clear_first: bool) {
    tokio::task::spawn_blocking(move || {
        let _run_guard = hub.clap_extract_lock.lock();
        if clear_first {
            let mut guard = hub.store.lock();
            if let Some(store) = guard.as_mut() {
                if let Ok(tracks) = store.list_tracks_for_recommendation(&library_id) {
                    let ids: Vec<String> = tracks.into_iter().map(|t| t.id).collect();
                    let _ = store.delete_track_embeddings(&library_id, &ids);
                    let _ = store.delete_track_classifications(&library_id, &ids);
                }
            }
            hub.clap_index.unload();
        }
        let extractor = hub.clap_extractor.read().clone();
        let mut guard = hub.store.lock();
        if let Some(store) = guard.as_mut() {
            let _ = extractor.extract_library(store, &library_id, &hub.clap_index);
        }
    });
}
