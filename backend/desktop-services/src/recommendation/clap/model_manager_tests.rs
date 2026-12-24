use super::*;
use axum::routing::get;
use axum::{response::IntoResponse, Router};
use tokio::net::TcpListener;

#[test]
fn bundle_spec_resolves_region_and_custom_mirror() {
    let china = ClapBundleSpec::build(Some("china"), None, true);
    assert!(china.model.url.starts_with("https://hf-mirror.com/"));
    assert!(china.genre_table.url.starts_with("https://hf-mirror.com/"));
    assert!(china.runtime.as_ref().is_some_and(|r| r
        .url
        .starts_with("https://github.com/microsoft/onnxruntime/releases/")));

    let global = ClapBundleSpec::build(Some("global"), None, false);
    assert!(global.model.url.starts_with("https://huggingface.co/"));
    assert!(global
        .genre_table
        .url
        .starts_with("https://huggingface.co/"));
    assert!(global.runtime.is_none());

    let default_region = ClapBundleSpec::build(None, Some("   "), false);
    assert!(default_region
        .model
        .url
        .starts_with("https://huggingface.co/"));

    let custom = ClapBundleSpec::build(Some("china"), Some("https://mirror.example.com/hf/"), true);
    assert!(custom
        .model
        .url
        .starts_with("https://mirror.example.com/hf/Xenova/"));
    assert!(!custom.model.url.contains("/hf//"));
}

#[tokio::test]
async fn download_bundle_and_delete_model_roundtrip() {
    let app = Router::new()
        .route(
            "/model.onnx",
            get(|| async { b"ONNX".to_vec().into_response() }),
        )
        .route(
            "/genre_table.json",
            get(|| async { b"{}".to_vec().into_response() }),
        )
        .route(
            "/runtime.bin",
            get(|| async { b"RT".to_vec().into_response() }),
        );
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let base = format!("http://{addr}");

    let spec = ClapBundleSpec {
        version: "clap-test-v1".into(),
        model: ClapModelSpec {
            version: "clap-test-v1".into(),
            filename: CLAP_MODEL_FILENAME.into(),
            url: format!("{base}/model.onnx"),
            sha256: String::new(),
            expected_bytes: None,
        },
        genre_table: ClapModelSpec {
            version: "clap-test-v1".into(),
            filename: GENRE_TABLE_FILENAME.into(),
            url: format!("{base}/genre_table.json"),
            sha256: String::new(),
            expected_bytes: None,
        },
        runtime: Some(ClapModelSpec {
            version: "clap-test-v1".into(),
            filename: platform_ort_dylib_filename().into(),
            url: format!("{base}/runtime.bin"),
            sha256: String::new(),
            expected_bytes: None,
        }),
    };

    let dir = tempfile::tempdir().unwrap();
    let mgr = ClapModelManager::new(dir.path(), &spec.model);
    assert_eq!(mgr.status().state, ModelDownloadState::Missing);
    assert_eq!(mgr.status().stage, STAGE_IDLE);

    let model_path = mgr.download_bundle(&spec).await.unwrap();
    assert!(model_path.is_file());
    assert!(mgr.genre_table_path(&spec.version).is_file());
    assert!(mgr.runtime_path(&spec.version).is_some());
    let ready = mgr.status();
    assert_eq!(ready.state, ModelDownloadState::Ready);
    assert_eq!(ready.stage, STAGE_READY);
    assert_eq!(ready.downloaded_bytes, 8);
    assert_eq!(ready.model_path, Some(model_path));

    mgr.delete_model(&spec.version).unwrap();
    assert!(!mgr.model_dir(&spec.version).exists());
    let deleted = mgr.status();
    assert_eq!(deleted.state, ModelDownloadState::Missing);
    assert_eq!(deleted.stage, STAGE_IDLE);
    assert_eq!(deleted.downloaded_bytes, 0);
    assert!(deleted.model_path.is_none());

    server.abort();
}

#[test]
fn delete_model_removes_dir_and_resets_status() {
    let dir = tempfile::tempdir().unwrap();
    let spec = ClapBundleSpec::build(None, None, false);
    let model_dir = dir.path().join("models").join("clap").join(&spec.version);
    std::fs::create_dir_all(&model_dir).unwrap();
    std::fs::write(model_dir.join(CLAP_MODEL_FILENAME), b"ONNX").unwrap();

    let mgr = ClapModelManager::new(dir.path(), &spec.model);
    assert_eq!(mgr.status().state, ModelDownloadState::Ready);
    assert_eq!(mgr.status().stage, STAGE_READY);
    assert_eq!(mgr.status().downloaded_bytes, 4);

    mgr.delete_model(&spec.version).unwrap();
    assert!(!model_dir.exists());
    let deleted = mgr.status();
    assert_eq!(deleted.state, ModelDownloadState::Missing);
    assert_eq!(deleted.stage, STAGE_IDLE);
    assert_eq!(deleted.downloaded_bytes, 0);
    assert!(deleted.model_path.is_none());
}

#[test]
fn delete_model_rejects_traversal_version() {
    let dir = tempfile::tempdir().unwrap();
    let spec = ClapBundleSpec::build(None, None, false);
    let mgr = ClapModelManager::new(dir.path(), &spec.model);
    assert!(mgr.delete_model("../escape").is_err());
    assert!(mgr.delete_model("").is_err());
}
