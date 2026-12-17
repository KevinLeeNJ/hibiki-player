use super::{DlnaHostEvent, DlnaSession};
use crate::model::{DlnaDevice, GroupMember, SpeakerProperties};
use crate::soap;
use serde_json::Value;

impl DlnaSession {
    pub fn get_group_state(&self) -> Vec<GroupMember> {
        self.state.lock().group_members.clone()
    }

    pub async fn add_group_member(&self, member: DlnaDevice) -> bool {
        let Some(coord) = self.state.lock().device.clone() else {
            return false;
        };
        if soap::join_group(&self.client, &member, &coord)
            .await
            .is_err()
        {
            return false;
        }
        let vol = soap::get_volume(&self.client, &member).await.unwrap_or(50);
        let members = {
            let mut st = self.state.lock();
            st.discovered.insert(member.id.clone(), member.clone());
            if !st.group_members.iter().any(|m| m.device.id == member.id) {
                st.group_members.push(GroupMember {
                    device: member,
                    is_coordinator: false,
                    volume: vol,
                });
            }
            st.group_members.clone()
        };
        (self.on_event)(DlnaHostEvent {
            channel: "renderer-dlna-group-state".into(),
            payload: Some(serde_json::to_value(members).unwrap_or(Value::Null)),
        });
        true
    }

    pub async fn remove_group_member(&self, device_id: &str) -> bool {
        let target = {
            let st = self.state.lock();
            st.group_members
                .iter()
                .find(|m| m.device.id == device_id)
                .map(|m| m.device.clone())
        };
        let Some(dev) = target else {
            return false;
        };
        if soap::become_standalone(&self.client, &dev).await.is_err() {
            return false;
        }
        let members = {
            let mut st = self.state.lock();
            st.group_members.retain(|m| m.device.id != device_id);
            st.group_members.clone()
        };
        (self.on_event)(DlnaHostEvent {
            channel: "renderer-dlna-group-state".into(),
            payload: Some(serde_json::to_value(members).unwrap_or(Value::Null)),
        });
        true
    }

    pub async fn set_group_member_volume(&self, device_id: &str, volume: u32) {
        let dev = self.find_device(device_id);
        if let Some(d) = dev {
            let _ = soap::set_volume(&self.client, &d, volume).await;
            let mut st = self.state.lock();
            if let Some(m) = st
                .group_members
                .iter_mut()
                .find(|m| m.device.id == device_id)
            {
                m.volume = volume;
            }
        }
    }

    pub async fn set_group_member_mute(&self, device_id: &str, muted: bool) {
        if let Some(d) = self.find_device(device_id) {
            let _ = soap::set_mute(&self.client, &d, muted).await;
        }
    }

    pub async fn get_speaker_properties(&self, device_id: &str) -> Option<SpeakerProperties> {
        let dev = self.find_device(device_id)?;
        let (bass, treble, loudness, crossfade, led_state, touch_controls) = tokio::join!(
            soap::get_bass(&self.client, &dev),
            soap::get_treble(&self.client, &dev),
            soap::get_loudness(&self.client, &dev),
            soap::get_crossfade(&self.client, &dev),
            soap::get_led_state(&self.client, &dev),
            soap::get_button_lock(&self.client, &dev),
        );
        Some(SpeakerProperties {
            bass: bass.unwrap_or(0),
            treble: treble.unwrap_or(0),
            loudness: loudness.unwrap_or(false),
            crossfade: crossfade.unwrap_or(false),
            led_state: led_state.unwrap_or(false),
            touch_controls: touch_controls.unwrap_or(true),
        })
    }

    pub async fn set_speaker_property(&self, device_id: &str, property: &str, value: &Value) {
        let Some(dev) = self.find_device(device_id) else {
            return;
        };
        match property {
            "bass" => {
                if let Some(v) = value.as_i64() {
                    let _ = soap::set_bass(&self.client, &dev, v as i32).await;
                }
            }
            "treble" => {
                if let Some(v) = value.as_i64() {
                    let _ = soap::set_treble(&self.client, &dev, v as i32).await;
                }
            }
            "loudness" => {
                if let Some(v) = value.as_bool() {
                    let _ = soap::set_loudness(&self.client, &dev, v).await;
                }
            }
            "crossfade" => {
                if let Some(v) = value.as_bool() {
                    let _ = soap::set_crossfade(&self.client, &dev, v).await;
                }
            }
            "ledState" => {
                if let Some(v) = value.as_bool() {
                    let _ = soap::set_led_state(&self.client, &dev, v).await;
                }
            }
            "touchControls" => {
                if let Some(v) = value.as_bool() {
                    let _ = soap::set_button_lock(&self.client, &dev, v).await;
                }
            }
            _ => {}
        }
    }
}
