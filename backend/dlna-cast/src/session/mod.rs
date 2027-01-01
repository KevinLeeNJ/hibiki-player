mod poller;
mod sonos_control;

use crate::model::{DlnaDevice, GroupMember, TrackMetadata};
use crate::soap;
use crate::ssdp::discover_devices;
use crate::topology::enrich_devices_with_topology;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::UdpSocket;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Duration;
use url::Url;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DlnaHostEvent {
    pub channel: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payload: Option<Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectResult {
    pub current_duration: f64,
    pub current_position: f64,
    pub current_transport_state: String,
    pub current_uri: String,
    pub next_uri: String,
    pub success: bool,
    pub volume: u32,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayUrlOptions {
    pub is_muted: Option<bool>,
    pub position_offset: Option<f64>,
    pub seek_to: Option<f64>,
}

pub(super) struct ActiveState {
    pub(super) device: Option<DlnaDevice>,
    pub(super) discovered: HashMap<String, DlnaDevice>,
    pub(super) group_members: Vec<GroupMember>,
    pub(super) radio_mode: bool,
    pub(super) position_offset: f64,
    pub(super) last_position: f64,
    pub(super) last_transport: String,
    pub(super) last_uri: String,
    pub(super) next_uri: Option<String>,
    pub(super) poll_stop: Option<Arc<AtomicBool>>,
}

impl Default for ActiveState {
    fn default() -> Self {
        Self {
            device: None,
            discovered: HashMap::new(),
            group_members: Vec::new(),
            radio_mode: false,
            position_offset: 0.0,
            last_position: 0.0,
            last_transport: "STOPPED".into(),
            last_uri: String::new(),
            next_uri: None,
            poll_stop: None,
        }
    }
}

pub struct DlnaSession {
    pub(super) client: reqwest::Client,
    pub(super) state: Arc<Mutex<ActiveState>>,
    pub(super) on_event: Arc<dyn Fn(DlnaHostEvent) + Send + Sync>,
}

impl DlnaSession {
    pub fn new(on_event: Arc<dyn Fn(DlnaHostEvent) + Send + Sync>) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .expect("dlna reqwest client");
        Self {
            client,
            state: Arc::new(Mutex::new(ActiveState::default())),
            on_event,
        }
    }

    pub async fn discover(&self) -> Vec<DlnaDevice> {
        let raw = discover_devices(&self.client, 5000).await;
        let enriched = enrich_devices_with_topology(&self.client, raw).await;
        {
            let mut st = self.state.lock();
            for dev in &enriched {
                st.discovered.insert(dev.id.clone(), dev.clone());
            }
        }
        enriched
    }

    pub async fn connect(&self, device: DlnaDevice) -> ConnectResult {
        self.stop_polling();
        let volume = soap::get_volume(&self.client, &device).await.unwrap_or(50);
        let pos = soap::get_position_info(&self.client, &device)
            .await
            .unwrap_or_default();
        let transport = soap::get_transport_info(&self.client, &device)
            .await
            .unwrap_or_else(|_| "STOPPED".into());
        let media = soap::get_media_info(&self.client, &device)
            .await
            .unwrap_or_default();

        let coord_member = GroupMember {
            device: device.clone(),
            is_coordinator: true,
            volume,
        };
        {
            let mut st = self.state.lock();
            st.discovered.insert(device.id.clone(), device.clone());
            st.device = Some(device.clone());
            st.group_members = vec![coord_member];
            st.last_position = pos.position;
            st.last_transport = transport.clone();
            st.last_uri = media.current_uri.clone();
            st.next_uri = (!media.next_uri.is_empty()).then_some(media.next_uri.clone());
        }
        self.start_polling();

        let res = ConnectResult {
            current_duration: pos.duration,
            current_position: pos.position,
            current_transport_state: transport.clone(),
            current_uri: media.current_uri.clone(),
            next_uri: media.next_uri.clone(),
            success: true,
            volume,
        };
        (self.on_event)(DlnaHostEvent {
            channel: "renderer-dlna-connect-playback".into(),
            payload: Some(json!({
                "duration": res.current_duration,
                "nextUri": res.next_uri,
                "position": res.current_position,
                "transportState": res.current_transport_state,
                "uri": res.current_uri,
            })),
        });
        res
    }

    pub async fn disconnect(&self) -> bool {
        self.stop_polling();
        let dev = self.state.lock().device.take();
        if let Some(d) = dev {
            let _ = soap::stop(&self.client, &d).await;
        }
        self.state.lock().group_members.clear();
        true
    }

    pub async fn disconnect_passive(&self) -> bool {
        self.stop_polling();
        let mut st = self.state.lock();
        st.device = None;
        st.group_members.clear();
        true
    }

    pub async fn play_url(&self, url: String, metadata: TrackMetadata, options: PlayUrlOptions) {
        let Some(dev) = self.current_device() else {
            return;
        };
        let lan_url = rewrite_url_for_lan(&url, &dev.location);
        if soap::set_av_transport_uri(&self.client, &dev, &lan_url, &metadata)
            .await
            .is_err()
        {
            return;
        }
        if let Some(muted) = options.is_muted {
            let _ = soap::set_mute(&self.client, &dev, muted).await;
        }
        if metadata.auto_play.unwrap_or(true) {
            let _ = soap::play(&self.client, &dev).await;
        }
        if let Some(seek_to) = options.seek_to.filter(|&s| s > 0.0) {
            let _ = soap::seek(&self.client, &dev, seek_to).await;
        }
        let mut st = self.state.lock();
        st.position_offset = options.position_offset.unwrap_or(0.0);
        st.last_uri = lan_url;
        st.next_uri = None;
    }

    pub async fn set_next_url(&self, url: String, metadata: TrackMetadata) {
        let Some(dev) = self.current_device() else {
            return;
        };
        let lan_url = rewrite_url_for_lan(&url, &dev.location);
        if soap::set_next_av_transport_uri(&self.client, &dev, &lan_url, &metadata)
            .await
            .is_ok()
        {
            self.state.lock().next_uri = Some(lan_url);
        }
    }

    pub async fn clear_next(&self) {
        let Some(dev) = self.current_device() else {
            return;
        };
        let _ = soap::clear_next_av_transport_uri(&self.client, &dev).await;
        self.state.lock().next_uri = None;
    }

    fn current_device(&self) -> Option<DlnaDevice> {
        self.state.lock().device.clone()
    }

    pub async fn play(&self) {
        if let Some(dev) = self.current_device() {
            let _ = soap::play(&self.client, &dev).await;
        }
    }

    pub async fn pause(&self) {
        if let Some(dev) = self.current_device() {
            let _ = soap::pause(&self.client, &dev).await;
        }
    }

    pub async fn stop(&self) {
        if let Some(dev) = self.current_device() {
            let _ = soap::stop(&self.client, &dev).await;
        }
    }

    pub async fn seek(&self, seconds: f64) {
        if let Some(dev) = self.current_device() {
            let _ = soap::seek(&self.client, &dev, seconds).await;
            self.state.lock().last_position = seconds;
        }
    }

    pub async fn set_volume(&self, volume: u32) {
        if let Some(dev) = self.current_device() {
            let _ = soap::set_volume(&self.client, &dev, volume).await;
        }
    }

    pub async fn set_mute(&self, muted: bool) {
        if let Some(dev) = self.current_device() {
            let _ = soap::set_mute(&self.client, &dev, muted).await;
        }
    }

    pub fn get_position(&self) -> f64 {
        let st = self.state.lock();
        st.last_position + st.position_offset
    }

    pub fn set_radio_mode(&self, enabled: bool) {
        self.state.lock().radio_mode = enabled;
    }

    pub(super) fn find_device(&self, device_id: &str) -> Option<DlnaDevice> {
        let st = self.state.lock();
        if let Some(d) = st.device.as_ref().filter(|d| d.id == device_id) {
            return Some(d.clone());
        }
        st.discovered.get(device_id).cloned()
    }
}

pub fn rewrite_url_for_lan(raw_url: &str, device_location: &str) -> String {
    let Ok(mut parsed) = Url::parse(raw_url) else {
        return raw_url.to_string();
    };
    let is_loopback = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "::1"));
    if !is_loopback {
        return raw_url.to_string();
    }
    let target_ip = Url::parse(device_location)
        .ok()
        .and_then(|u| u.host_str().map(String::from))
        .unwrap_or_else(|| "8.8.8.8".into());
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect(format!("{target_ip}:80")).is_ok() {
            if let Ok(local) = sock.local_addr() {
                let _ = parsed.set_host(Some(&local.ip().to_string()));
                return parsed.to_string();
            }
        }
    }
    raw_url.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn didl_and_duration_formatting_match_spec() {
        assert_eq!(soap::format_duration(3661.0), "1:01:01");
        assert_eq!(soap::parse_time("1:01:01"), 3661.0);
        let didl = soap::build_didl(
            &TrackMetadata {
                album_art_url: None,
                album_name: Some("A & B".into()),
                artist_name: Some("Artist".into()),
                auto_play: Some(true),
                duration: Some(120.0),
                mime_type: Some("audio/flac".into()),
                title: "Song <1>".into(),
            },
            "http://192.168.1.2/stream?a=1&b=2",
            "audio/flac",
        );
        assert!(didl.contains("<dc:title>Song &lt;1&gt;</dc:title>"));
        assert!(didl.contains("<upnp:album>A &amp; B</upnp:album>"));
        assert!(didl.contains("http-get:*:audio/flac:*"));
    }
}
