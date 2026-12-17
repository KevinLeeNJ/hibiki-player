use super::{parse, ServiceHub, SvcRes};
use music_dlna_cast::{DlnaDevice, PlayUrlOptions, TrackMetadata};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

pub async fn try_handle(
    hub: &Arc<ServiceHub>,
    method: &str,
    params: Option<Value>,
) -> Option<SvcRes> {
    if !method.starts_with("dlna") {
        return None;
    }
    Some(handle_dlna(hub, method, params).await)
}

async fn handle_dlna(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    match method {
        "dlnaDiscover" => Ok(json!({ "method": method, "data": hub.dlna.discover().await })),
        "dlnaConnect" => {
            let device: DlnaDevice = parse(params)?;
            Ok(json!({ "method": method, "data": hub.dlna.connect(device).await }))
        }
        "dlnaDisconnect" => Ok(json!({ "method": method, "data": hub.dlna.disconnect().await })),
        "dlnaDisconnectPassive" => {
            Ok(json!({ "method": method, "data": hub.dlna.disconnect_passive().await }))
        }
        "dlnaPlayUrl" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                url: String,
                metadata: TrackMetadata,
                #[serde(flatten)]
                options: PlayUrlOptions,
            }
            let req: Req = parse(params)?;
            hub.dlna.play_url(req.url, req.metadata, req.options).await;
            Ok(json!({ "method": method }))
        }
        "dlnaSetNextUrl" => {
            #[derive(Deserialize)]
            struct Req {
                url: String,
                metadata: TrackMetadata,
            }
            let req: Req = parse(params)?;
            hub.dlna.set_next_url(req.url, req.metadata).await;
            Ok(json!({ "method": method }))
        }
        "dlnaClearNext" => {
            hub.dlna.clear_next().await;
            Ok(json!({ "method": method }))
        }
        "dlnaPlay" => {
            hub.dlna.play().await;
            Ok(json!({ "method": method }))
        }
        "dlnaPause" => {
            hub.dlna.pause().await;
            Ok(json!({ "method": method }))
        }
        "dlnaStop" => {
            hub.dlna.stop().await;
            Ok(json!({ "method": method }))
        }
        "dlnaSeek" => {
            #[derive(Deserialize)]
            struct Req {
                seconds: f64,
            }
            let req: Req = parse(params)?;
            hub.dlna.seek(req.seconds).await;
            Ok(json!({ "method": method }))
        }
        "dlnaVolume" => {
            #[derive(Deserialize)]
            struct Req {
                volume: u32,
            }
            let req: Req = parse(params)?;
            hub.dlna.set_volume(req.volume).await;
            Ok(json!({ "method": method }))
        }
        "dlnaMute" => {
            #[derive(Deserialize)]
            struct Req {
                muted: bool,
            }
            let req: Req = parse(params)?;
            hub.dlna.set_mute(req.muted).await;
            Ok(json!({ "method": method }))
        }
        "dlnaGetPosition" => Ok(json!({ "method": method, "data": hub.dlna.get_position() })),
        "dlnaSetRadioMode" => {
            #[derive(Deserialize)]
            struct Req {
                enabled: bool,
            }
            let req: Req = parse(params)?;
            hub.dlna.set_radio_mode(req.enabled);
            Ok(json!({ "method": method }))
        }
        "dlnaGroupAddMember" => {
            let device: DlnaDevice = parse(params)?;
            let ok = hub.dlna.add_group_member(device).await;
            Ok(json!({ "method": method, "data": { "success": ok } }))
        }
        "dlnaGroupRemoveMember" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                device_id: String,
            }
            let req: Req = parse(params)?;
            let ok = hub.dlna.remove_group_member(&req.device_id).await;
            Ok(json!({ "method": method, "data": { "success": ok } }))
        }
        "dlnaGroupMemberVolume" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                device_id: String,
                volume: u32,
            }
            let req: Req = parse(params)?;
            hub.dlna
                .set_group_member_volume(&req.device_id, req.volume)
                .await;
            Ok(json!({ "method": method }))
        }
        "dlnaGroupMemberMute" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                device_id: String,
                muted: bool,
            }
            let req: Req = parse(params)?;
            hub.dlna
                .set_group_member_mute(&req.device_id, req.muted)
                .await;
            Ok(json!({ "method": method }))
        }
        "dlnaGroupGetState" => Ok(json!({ "method": method, "data": hub.dlna.get_group_state() })),
        "dlnaGetSpeakerProperties" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                device_id: String,
            }
            let req: Req = parse(params)?;
            let props = hub.dlna.get_speaker_properties(&req.device_id).await;
            Ok(json!({ "method": method, "data": props }))
        }
        "dlnaSetSpeakerProperty" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                device_id: String,
                property: String,
                value: Value,
            }
            let req: Req = parse(params)?;
            hub.dlna
                .set_speaker_property(&req.device_id, &req.property, &req.value)
                .await;
            Ok(json!({ "method": method }))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported dlna method".into())),
    }
}
