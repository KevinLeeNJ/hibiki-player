use crate::model::{DlnaDevice, TrackMetadata};
use url::Url;

pub fn escape_xml(unsafe_str: &str) -> String {
    let mut out = String::with_capacity(unsafe_str.len());
    for c in unsafe_str.chars() {
        match c {
            '"' => out.push_str("&quot;"),
            '&' => out.push_str("&amp;"),
            '\'' => out.push_str("&apos;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            other => out.push(other),
        }
    }
    out
}

pub fn format_duration(seconds: f64) -> String {
    let total = seconds.max(0.0).floor() as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    format!("{h}:{m:02}:{s:02}")
}

pub fn parse_time(time_str: &str) -> f64 {
    let t = time_str.trim();
    if t.is_empty() || t == "NOT_IMPLEMENTED" || t == "0" {
        return 0.0;
    }
    let parts: Vec<f64> = t.split(':').filter_map(|p| p.parse::<f64>().ok()).collect();
    if parts.len() != 3 {
        return 0.0;
    }
    parts[0] * 3600.0 + parts[1] * 60.0 + parts[2]
}

pub fn build_didl(metadata: &TrackMetadata, url: &str, mime_type: &str) -> String {
    let title = escape_xml(if metadata.title.is_empty() {
        "Unknown Title"
    } else {
        &metadata.title
    });
    let artist = escape_xml(metadata.artist_name.as_deref().unwrap_or("Unknown Artist"));
    let album = escape_xml(metadata.album_name.as_deref().unwrap_or("Unknown Album"));
    let art = escape_xml(metadata.album_art_url.as_deref().unwrap_or(""));
    let escaped_url = escape_xml(url);
    format!(
        r#"<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="1" parentID="0" restricted="1"><dc:title>{title}</dc:title><dc:creator>{artist}</dc:creator><upnp:album>{album}</upnp:album><upnp:class>object.item.audioItem.musicTrack</upnp:class><upnp:albumArtURI>{art}</upnp:albumArtURI><res protocolInfo="http-get:*:{mime_type}:*">{escaped_url}</res></item></DIDL-Lite>"#
    )
}

pub fn get_rincon_id(device: &DlnaDevice) -> String {
    device
        .id
        .strip_prefix("uuid:")
        .or_else(|| device.id.strip_prefix("UUID:"))
        .unwrap_or(&device.id)
        .to_string()
}

pub fn get_device_properties_url(device: &DlnaDevice) -> String {
    if let Ok(base) = Url::parse(&device.location) {
        if let Some(host) = base.host_str() {
            return format!("{}://{host}:1400/DeviceProperties/Control", base.scheme());
        }
    }
    device.control_url.replace(
        "/MediaRenderer/AVTransport/Control",
        "/DeviceProperties/Control",
    )
}

pub fn get_topology_control_url(device: &DlnaDevice) -> Option<String> {
    let base = Url::parse(&device.location).ok()?;
    let host = base.host_str()?;
    Some(format!(
        "{}://{host}:1400/ZoneGroupTopology/Control",
        base.scheme()
    ))
}
