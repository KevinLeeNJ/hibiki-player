mod didl;
mod sonos;

pub use didl::{
    build_didl, escape_xml, format_duration, get_device_properties_url, get_rincon_id,
    get_topology_control_url, parse_time,
};
pub use sonos::{
    become_standalone, get_bass, get_button_lock, get_crossfade, get_led_state, get_loudness,
    get_treble, get_zone_group_state, join_group, set_bass, set_button_lock, set_crossfade,
    set_led_state, set_loudness, set_treble,
};

use crate::model::{DlnaDevice, TrackMetadata};
use crate::ssdp::decode_xml_entities;
use std::time::Duration;

pub const RC_SERVICE: &str = "urn:schemas-upnp-org:service:RenderingControl:1";
pub const AVT_SERVICE: &str = "urn:schemas-upnp-org:service:AVTransport:1";
pub const DP_SERVICE: &str = "urn:schemas-upnp-org:service:DeviceProperties:1";
pub const TOPOLOGY_SERVICE: &str = "urn:schemas-upnp-org:service:ZoneGroupTopology:1";

pub(super) const COMMAND_TIMEOUT: Duration = Duration::from_secs(15);
const POLL_TIMEOUT: Duration = Duration::from_secs(4);

#[derive(Clone, Debug, Default, PartialEq)]
pub struct PositionInfo {
    pub duration: f64,
    pub position: f64,
    pub track_uri: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MediaInfo {
    pub current_uri: String,
    pub next_uri: String,
}

pub(super) fn tag_value(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&close)? + start;
    Some(xml[start..end].trim().to_string())
}

pub async fn soap_request(
    client: &reqwest::Client,
    url: &str,
    service: &str,
    action: &str,
    body: &str,
    timeout: Duration,
) -> Result<String, String> {
    let envelope = format!(
        r#"<?xml version="1.0" encoding="utf-8"?><s:Envelope s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:{action} xmlns:u="{service}">{body}</u:{action}></s:Body></s:Envelope>"#
    );
    let resp = client
        .post(url)
        .timeout(timeout)
        .header("Content-Type", r#"text/xml; charset="utf-8""#)
        .header("SOAPAction", format!(r#""{service}#{action}""#))
        .body(envelope)
        .send()
        .await
        .map_err(|e| format!("SOAP {action} failed: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if status.is_success() {
        Ok(text)
    } else {
        Err(format!(
            "SOAP Request failed with status {}: {text}",
            status.as_u16()
        ))
    }
}

pub async fn set_av_transport_uri(
    client: &reqwest::Client,
    device: &DlnaDevice,
    url: &str,
    metadata: &TrackMetadata,
) -> Result<(), String> {
    let mime = metadata.mime_type.as_deref().unwrap_or("audio/mpeg");
    let didl = build_didl(metadata, url, mime);
    let body = format!(
        "<InstanceID>0</InstanceID><CurrentURI>{}</CurrentURI><CurrentURIMetaData>{}</CurrentURIMetaData>",
        escape_xml(url),
        escape_xml(&didl)
    );
    soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "SetAVTransportURI",
        &body,
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn set_next_av_transport_uri(
    client: &reqwest::Client,
    device: &DlnaDevice,
    url: &str,
    metadata: &TrackMetadata,
) -> Result<(), String> {
    let mime = metadata.mime_type.as_deref().unwrap_or("audio/mpeg");
    let didl = build_didl(metadata, url, mime);
    let body = format!(
        "<InstanceID>0</InstanceID><NextURI>{}</NextURI><NextURIMetaData>{}</NextURIMetaData>",
        escape_xml(url),
        escape_xml(&didl)
    );
    soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "SetNextAVTransportURI",
        &body,
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn clear_next_av_transport_uri(
    client: &reqwest::Client,
    device: &DlnaDevice,
) -> Result<(), String> {
    soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "SetNextAVTransportURI",
        "<InstanceID>0</InstanceID><NextURI></NextURI><NextURIMetaData></NextURIMetaData>",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn play(client: &reqwest::Client, device: &DlnaDevice) -> Result<(), String> {
    soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "Play",
        "<InstanceID>0</InstanceID><Speed>1</Speed>",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn pause(client: &reqwest::Client, device: &DlnaDevice) -> Result<(), String> {
    soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "Pause",
        "<InstanceID>0</InstanceID>",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn stop(client: &reqwest::Client, device: &DlnaDevice) -> Result<(), String> {
    soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "Stop",
        "<InstanceID>0</InstanceID>",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn seek(
    client: &reqwest::Client,
    device: &DlnaDevice,
    seconds: f64,
) -> Result<(), String> {
    let target = format_duration(seconds);
    let body = format!("<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>{target}</Target>");
    soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "Seek",
        &body,
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn get_position_info(
    client: &reqwest::Client,
    device: &DlnaDevice,
) -> Result<PositionInfo, String> {
    let xml = soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "GetPositionInfo",
        "<InstanceID>0</InstanceID>",
        POLL_TIMEOUT,
    )
    .await?;
    Ok(PositionInfo {
        duration: tag_value(&xml, "TrackDuration").map_or(0.0, |v| parse_time(&v)),
        position: tag_value(&xml, "RelTime").map_or(0.0, |v| parse_time(&v)),
        track_uri: tag_value(&xml, "TrackURI")
            .map_or_else(String::new, |v| decode_xml_entities(&v)),
    })
}

pub async fn get_transport_info(
    client: &reqwest::Client,
    device: &DlnaDevice,
) -> Result<String, String> {
    let xml = soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "GetTransportInfo",
        "<InstanceID>0</InstanceID>",
        POLL_TIMEOUT,
    )
    .await?;
    Ok(tag_value(&xml, "CurrentTransportState").unwrap_or_else(|| "STOPPED".into()))
}

pub async fn get_media_info(
    client: &reqwest::Client,
    device: &DlnaDevice,
) -> Result<MediaInfo, String> {
    let xml = soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "GetMediaInfo",
        "<InstanceID>0</InstanceID>",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(MediaInfo {
        current_uri: tag_value(&xml, "CurrentURI")
            .map_or_else(String::new, |v| decode_xml_entities(&v)),
        next_uri: tag_value(&xml, "NextURI").map_or_else(String::new, |v| decode_xml_entities(&v)),
    })
}

pub async fn get_volume(client: &reqwest::Client, device: &DlnaDevice) -> Result<u32, String> {
    let xml = soap_request(
        client,
        &device.rendering_control_url,
        RC_SERVICE,
        "GetVolume",
        "<InstanceID>0</InstanceID><Channel>Master</Channel>",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(tag_value(&xml, "CurrentVolume")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0))
}

pub async fn set_volume(
    client: &reqwest::Client,
    device: &DlnaDevice,
    volume: u32,
) -> Result<(), String> {
    let body = format!("<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>{volume}</DesiredVolume>");
    soap_request(
        client,
        &device.rendering_control_url,
        RC_SERVICE,
        "SetVolume",
        &body,
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn set_mute(
    client: &reqwest::Client,
    device: &DlnaDevice,
    muted: bool,
) -> Result<(), String> {
    let val = if muted { "1" } else { "0" };
    let body = format!(
        "<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredMute>{val}</DesiredMute>"
    );
    soap_request(
        client,
        &device.rendering_control_url,
        RC_SERVICE,
        "SetMute",
        &body,
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}
