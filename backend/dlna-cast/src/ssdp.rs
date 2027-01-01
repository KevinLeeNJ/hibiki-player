use crate::model::DlnaDevice;
use regex::Regex;
use socket2::{Domain, Protocol, Socket, Type};
use std::collections::HashSet;
use std::net::{Ipv4Addr, SocketAddrV4};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use url::Url;

const MEDIA_RENDERER_URN: &str = "urn:schemas-upnp-org:device:MediaRenderer:1";
const AV_TRANSPORT_URN: &str = "urn:schemas-upnp-org:service:AVTransport:1";
const RENDERING_CONTROL_URN: &str = "urn:schemas-upnp-org:service:RenderingControl:1";
const SSDP_ADDR: Ipv4Addr = Ipv4Addr::new(239, 255, 255, 250);
const SSDP_PORT: u16 = 1900;

pub async fn discover_devices(client: &reqwest::Client, timeout_ms: u64) -> Vec<DlnaDevice> {
    let wait_ms = timeout_ms.saturating_sub(500).max(300);
    let locations = tokio::task::spawn_blocking(move || ssdp_probe(Duration::from_millis(wait_ms)))
        .await
        .unwrap_or_default();

    let mut devices = Vec::new();
    for loc in locations {
        if let Ok(resp) = client
            .get(&loc)
            .timeout(Duration::from_secs(3))
            .send()
            .await
        {
            if let Ok(xml) = resp.text().await {
                if let Some(dev) = parse_device_xml(&xml, &loc) {
                    devices.push(dev);
                }
            }
        }
    }
    devices
}

fn ssdp_probe(duration: Duration) -> Vec<String> {
    let Ok(socket) = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)) else {
        return Vec::new();
    };
    let _ = socket.set_reuse_address(true);
    let _ = socket.set_multicast_ttl_v4(4);
    let bind_addr = SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, 0);
    if socket.bind(&bind_addr.into()).is_err() {
        return Vec::new();
    }
    let _ = socket.set_read_timeout(Some(Duration::from_millis(200)));

    let request = format!(
        "M-SEARCH * HTTP/1.1\r\nHOST: {SSDP_ADDR}:{SSDP_PORT}\r\nMAN: \"ssdp:discover\"\r\nMX: 3\r\nST: {MEDIA_RENDERER_URN}\r\n\r\n"
    );
    let target = SocketAddrV4::new(SSDP_ADDR, SSDP_PORT).into();
    let _ = socket.send_to(request.as_bytes(), &target);

    let mut locations = HashSet::new();
    let mut buf = [std::mem::MaybeUninit::new(0u8); 4096];
    let start = Instant::now();
    let mut resent_1 = false;
    let mut resent_2 = false;
    static LOC_RE: OnceLock<Regex> = OnceLock::new();
    let loc_re = LOC_RE.get_or_init(|| Regex::new(r"(?i)LOCATION:\s*(.+)\r?\n").expect("loc re"));

    while start.elapsed() < duration {
        let elapsed = start.elapsed();
        if !resent_1 && elapsed >= Duration::from_millis(500) {
            resent_1 = true;
            let _ = socket.send_to(request.as_bytes(), &target);
        }
        if !resent_2 && elapsed >= Duration::from_millis(1500) {
            resent_2 = true;
            let _ = socket.send_to(request.as_bytes(), &target);
        }
        if let Ok((len, _)) = socket.recv_from(&mut buf) {
            let bytes: Vec<u8> = buf[..len]
                .iter()
                .map(|b| unsafe { b.assume_init() })
                .collect();
            let text = String::from_utf8_lossy(&bytes);
            if let Some(cap) = loc_re.captures(&text) {
                locations.insert(cap[1].trim().to_string());
            }
        }
    }
    locations.into_iter().collect()
}

pub fn decode_xml_entities(input: &str) -> String {
    input
        .replace("&apos;", "'")
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

fn extract_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&close)? + start;
    let val = xml[start..end].trim();
    (!val.is_empty()).then(|| decode_xml_entities(val))
}

pub fn parse_device_xml(xml: &str, location: &str) -> Option<DlnaDevice> {
    let parsed_url = Url::parse(location).ok()?;
    let host = parsed_url.host_str()?;
    let base = match parsed_url.port() {
        Some(port) => format!("{}://{host}:{port}", parsed_url.scheme()),
        None => format!("{}://{host}", parsed_url.scheme()),
    };

    let udn = extract_tag(xml, "UDN");
    let room_name = extract_tag(xml, "roomName");
    let model_name = extract_tag(xml, "modelName");
    let friendly_name = extract_tag(xml, "friendlyName");

    let name = match (&room_name, &model_name, &friendly_name) {
        (Some(room), Some(model), _) => format!("{room} ({model})"),
        (Some(room), None, _) => room.clone(),
        (None, _, Some(friendly)) if !friendly.starts_with("RINCON_") => friendly.clone(),
        (None, Some(model), _) => model.clone(),
        _ => "Unknown DLNA Device".to_string(),
    };

    static SVC_RE: OnceLock<Regex> = OnceLock::new();
    let svc_re = SVC_RE.get_or_init(|| Regex::new(r"(?s)<service>(.*?)</service>").expect("svc"));
    let mut control_url = String::new();
    let mut rendering_control_url = String::new();

    for cap in svc_re.captures_iter(xml) {
        let block = &cap[1];
        if let (Some(svc_type), Some(svc_url)) = (
            extract_tag(block, "serviceType"),
            extract_tag(block, "controlURL"),
        ) {
            let full = if svc_url.starts_with("http") {
                svc_url
            } else if svc_url.starts_with('/') {
                format!("{base}{svc_url}")
            } else {
                format!("{base}/{svc_url}")
            };
            if svc_type == AV_TRANSPORT_URN {
                control_url = full.clone();
            }
            if svc_type == RENDERING_CONTROL_URN {
                rendering_control_url = full;
            }
        }
    }

    if control_url.is_empty() {
        return None;
    }
    Some(DlnaDevice {
        id: udn.unwrap_or_else(|| location.to_string()),
        location: location.to_string(),
        name,
        rendering_control_url: if rendering_control_url.is_empty() {
            control_url.clone()
        } else {
            rendering_control_url
        },
        control_url,
        group_coordinator_id: None,
        group_members: None,
        is_pair: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_sonos_and_generic_device_xml() {
        let xml = r#"
            <root><device>
                <UDN>uuid:RINCON_123456</UDN>
                <roomName>Living Room</roomName>
                <modelName>Sonos One</modelName>
                <serviceList>
                    <service>
                        <serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
                        <controlURL>/MediaRenderer/AVTransport/Control</controlURL>
                    </service>
                    <service>
                        <serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType>
                        <controlURL>/MediaRenderer/RenderingControl/Control</controlURL>
                    </service>
                </serviceList>
            </device></root>
        "#;
        let dev =
            parse_device_xml(xml, "http://192.168.1.50:1400/xml/device_description.xml").unwrap();
        assert_eq!(dev.name, "Living Room (Sonos One)");
        assert_eq!(dev.id, "uuid:RINCON_123456");
        assert_eq!(
            dev.control_url,
            "http://192.168.1.50:1400/MediaRenderer/AVTransport/Control"
        );
        assert_eq!(
            dev.rendering_control_url,
            "http://192.168.1.50:1400/MediaRenderer/RenderingControl/Control"
        );
    }
}
