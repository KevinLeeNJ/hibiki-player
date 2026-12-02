#[cfg(target_os = "macos")]
mod imp {
    use objc2::{rc::Retained, runtime::ProtocolObject};
    use objc2_foundation::{ns_string, NSActivityOptions, NSObjectProtocol, NSProcessInfo};

    /// Holds a macOS `NSProcessInfo` activity token that exempts the sidecar from App Nap
    /// while audio playback or buffering is active, and releases it immediately when idle.
    #[derive(Default)]
    pub struct PowerActivity {
        token: Option<Retained<ProtocolObject<dyn NSObjectProtocol>>>,
    }

    impl PowerActivity {
        pub fn set_active(&mut self, active: bool) {
            if active {
                if self.token.is_some() {
                    return;
                }
                let options = NSActivityOptions::UserInitiatedAllowingIdleSystemSleep
                    | NSActivityOptions::LatencyCritical;
                let reason = ns_string!("Hibiki audio playback");
                let token =
                    NSProcessInfo::processInfo().beginActivityWithOptions_reason(options, reason);
                self.token = Some(token);
            } else {
                self.release();
            }
        }

        #[cfg(test)]
        pub fn is_active(&self) -> bool {
            self.token.is_some()
        }

        fn release(&mut self) {
            if let Some(token) = self.token.take() {
                unsafe {
                    NSProcessInfo::processInfo().endActivity(&token);
                }
            }
        }
    }

    impl Drop for PowerActivity {
        fn drop(&mut self) {
            self.release();
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    #[derive(Default)]
    pub struct PowerActivity {
        active: bool,
    }

    impl PowerActivity {
        pub fn set_active(&mut self, active: bool) {
            self.active = active;
        }

        #[cfg(test)]
        pub fn is_active(&self) -> bool {
            self.active
        }
    }
}

pub use imp::PowerActivity;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn power_activity_transitions_idempotently_and_releases() {
        let mut activity = PowerActivity::default();
        assert!(!activity.is_active());
        activity.set_active(true);
        assert!(activity.is_active());
        activity.set_active(true);
        assert!(activity.is_active());
        activity.set_active(false);
        assert!(!activity.is_active());
        activity.set_active(false);
        assert!(!activity.is_active());
    }
}
