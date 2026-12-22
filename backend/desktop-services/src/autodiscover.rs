use crate::error::ServiceResult;
use serde::{Deserialize, Serialize};
use std::net::{Ipv4Addr, SocketAddrV4};
use std::time::{Duration, Instant};
use tokio::net::UdpSocket;

const JELLYFIN_DISCOVERY_PORT: u16 = 7359;
const JELLYFIN_DISCOVERY_MSG: &[u8] = b"who is JellyfinServer?";
const DEFAULT_TIMEOUT_MS: u64 = 3000;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredServerItem {
    pub name: String,
    #[serde(rename = "type")]
    pub server_type: String,
    pub url: String,
}

#[derive(Deserialize)]
struct JellyfinResponse {
    #[serde(rename = "Address")]
    address: String,
    #[serde(rename = "Name")]
    name: String,
}

pub async fn discover_servers(timeout_ms: Option<u64>) -> ServiceResult<Vec<DiscoveredServerItem>> {
    let duration = Duration::from_millis(timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS));
    let socket = UdpSocket::bind(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, 0)).await?;
    socket.set_broadcast(true)?;

    let targets = [
        SocketAddrV4::new(Ipv4Addr::new(127, 255, 255, 255), JELLYFIN_DISCOVERY_PORT),
        SocketAddrV4::new(Ipv4Addr::BROADCAST, JELLYFIN_DISCOVERY_PORT),
    ];
    for target in targets {
        let _ = socket.send_to(JELLYFIN_DISCOVERY_MSG, target).await;
    }

    let deadline = Instant::now() + duration;
    let mut results = Vec::new();
    let mut buf = [0u8; 4096];
    while let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
        if remaining.is_zero() {
            break;
        }
        match tokio::time::timeout(remaining, socket.recv_from(&mut buf)).await {
            Ok(Ok((len, _))) => {
                if let Ok(parsed) = serde_json::from_slice::<JellyfinResponse>(&buf[..len]) {
                    let item = DiscoveredServerItem {
                        name: parsed.name,
                        server_type: "jellyfin".into(),
                        url: parsed.address,
                    };
                    if !results.contains(&item) {
                        results.push(item);
                    }
                }
            }
            Ok(Err(_)) | Err(_) => break,
        }
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_jellyfin_discovery_payload() {
        let raw = br#"{"Address":"http://192.168.1.5:8096","Id":"abc","Name":"Home Jellyfin"}"#;
        let parsed: JellyfinResponse = serde_json::from_slice(raw).unwrap();
        assert_eq!(parsed.address, "http://192.168.1.5:8096");
        assert_eq!(parsed.name, "Home Jellyfin");
    }
}
