use super::{DlnaHostEvent, DlnaSession};
use crate::soap;
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

impl DlnaSession {
    pub(super) fn stop_polling(&self) {
        if let Some(flag) = self.state.lock().poll_stop.take() {
            flag.store(true, Ordering::Relaxed);
        }
    }

    pub(super) fn start_polling(&self) {
        let stop = Arc::new(AtomicBool::new(false));
        self.state.lock().poll_stop = Some(stop.clone());
        let state = self.state.clone();
        let client = self.client.clone();
        let on_event = self.on_event.clone();

        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(1));
            loop {
                interval.tick().await;
                if stop.load(Ordering::Relaxed) {
                    break;
                }
                let dev = state.lock().device.clone();
                let Some(dev) = dev else {
                    break;
                };
                if let Ok(pos) = soap::get_position_info(&client, &dev).await {
                    let offset = {
                        let mut st = state.lock();
                        st.last_position = pos.position;
                        st.position_offset
                    };
                    on_event(DlnaHostEvent {
                        channel: "renderer-dlna-current-time".into(),
                        payload: Some(json!(pos.position + offset)),
                    });
                }
                if let Ok(tr) = soap::get_transport_info(&client, &dev).await {
                    let changed = {
                        let mut st = state.lock();
                        let prev = st.last_transport.clone();
                        let diff = prev != tr;
                        st.last_transport = tr.clone();
                        (prev, diff)
                    };
                    if changed.1 {
                        on_event(DlnaHostEvent {
                            channel: "renderer-dlna-transport-state".into(),
                            payload: Some(json!(tr)),
                        });
                        if changed.0 == "PLAYING" && tr == "STOPPED" {
                            on_event(DlnaHostEvent {
                                channel: "renderer-dlna-track-ended".into(),
                                payload: Some(json!({ "gapless": false })),
                            });
                        }
                    }
                }
            }
        });
    }
}
