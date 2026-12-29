use super::auth::StreamingAuthManager;
use super::model::StreamingPlatform;
use super::providers::{crypto, kugou_account, netease_account, qq_account};
use super::scrobble::scrobble_track;
use crate::credentials::{credential_get, credential_set};
use crate::settings::SettingsStore;
use music_local_store::Store;
use parking_lot::Mutex;
use serde_json::json;
use std::collections::BTreeMap;
use std::sync::Arc;

#[test]
fn auth_manager_persists_migrates_legacy_bili_and_logs_out() {
    let dir = tempfile::tempdir().unwrap();
    let settings = Arc::new(SettingsStore::open(dir.path(), serde_json::Map::new()).unwrap());
    credential_set(
        dir.path(),
        "bilibili_cookie",
        "SESSDATA=legacy; bili_jct=j1",
    )
    .unwrap();

    let auth = StreamingAuthManager::default();
    auth.set_settings_store(Arc::clone(&settings));
    assert_eq!(
        auth.cookie_header(StreamingPlatform::Bili).as_deref(),
        Some("SESSDATA=legacy; bili_jct=j1")
    );
    assert_eq!(credential_get(dir.path(), "bilibili_cookie").unwrap(), None);
    assert_eq!(
        credential_get(dir.path(), "streaming:bili:cookie")
            .unwrap()
            .as_deref(),
        Some("SESSDATA=legacy; bili_jct=j1")
    );

    auth.save_cookie(StreamingPlatform::Wy, "MUSIC_U=tok123");
    assert_eq!(
        auth.logged_in_platforms(&StreamingPlatform::ALL),
        vec![StreamingPlatform::Wy, StreamingPlatform::Bili]
    );
    auth.logout(StreamingPlatform::Wy);
    assert_eq!(auth.cookie_header(StreamingPlatform::Wy), None);
}

#[test]
fn crypto_helpers_sign_and_parse_cookies() {
    let [(_, params), (_, enc_key)] = crypto::netease_weapi(r#"{"type":1}"#).unwrap();
    assert!(!params.is_empty());
    assert_eq!(enc_key.len(), 256);

    let p = BTreeMap::from([("a".into(), "1".into()), ("b".into(), "2".into())]);
    let sig = crypto::kugou_md5_sign(&p, "body", "salt");
    assert_eq!(sig.len(), 32);
    assert_eq!(sig, crypto::md5_hex("salta=1b=2bodysalt"));
    assert_eq!(
        crypto::cookie_value("MUSIC_U=abc; __csrf=z", "MUSIC_U").as_deref(),
        Some("abc")
    );
}

#[test]
fn provider_parsers_detect_trial_and_vip_errors() {
    let wy_trial = json!({
        "data": [{
            "url": "http://m8.music.126.net/a.mp3",
            "level": "exhigh",
            "type": "mp3",
            "freeTrialInfo": { "start": 15, "end": 45 }
        }]
    });
    let wy = netease_account::parse_play_url(&wy_trial).unwrap();
    assert!(wy.is_trial);
    assert_eq!(wy.trial_duration_ms, Some(30_000));
    assert!(wy.url.starts_with("https://"));
    assert!(netease_account::parse_play_url(&json!({ "data": [{ "url": null }] })).is_err());

    let qq_ok = json!({
        "sip": ["https://dl.stream.qqmusic.qq.com/"],
        "midurlinfo": [
            { "filename": "RS01abc.flac", "purl": "" },
            { "filename": "M800abc.mp3", "purl": "M800abc.mp3?vkey=1" }
        ]
    });
    let qq = qq_account::parse_vkey_response(&qq_ok).unwrap();
    assert!(!qq.is_trial);
    assert_eq!(qq.quality, "320k");
    let qq_trial = json!({
        "sip": ["https://dl.stream.qqmusic.qq.com/"],
        "midurlinfo": [{ "filename": "RS02abc.mp3", "purl": "RS02abc.mp3?vkey=1" }]
    });
    assert!(qq_account::parse_vkey_response(&qq_trial).unwrap().is_trial);
    assert!(qq_account::parse_vkey_response(&json!({ "midurlinfo": [{ "purl": "" }] })).is_err());

    let kg_trial = kugou_account::parse_kugou_play(
        &json!({ "url": "http://fs.kugou.com/a.mp3", "privilege": 10, "extName": "mp3" }),
        "128k",
    )
    .unwrap();
    assert!(kg_trial.is_trial);
    assert!(kugou_account::parse_kugou_play(&json!({ "url": "" }), "128k").is_err());
}

#[tokio::test]
async fn scrobble_skips_when_logged_out() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Mutex::new(Some(
        Store::open(&dir.path().join("db.sqlite")).unwrap(),
    )));
    let auth = StreamingAuthManager::default();
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let res = scrobble_track(
        &client,
        &store,
        &auth,
        super::model::StreamingScrobbleRequest {
            title: "晴天".into(),
            artist: Some("周杰伦".into()),
            played_secs: 180,
            ..Default::default()
        },
    )
    .await;
    assert!(res.is_empty());
}
