#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PowerActivityMode {
    /// Exempts audio playback from App Nap while still permitting normal idle sleep.
    AppNap,
    /// Prevents idle system sleep (display may still sleep).
    PreventSystemSleep,
    /// Prevents both idle system sleep and display sleep.
    PreventDisplaySleep,
}

#[cfg(target_os = "macos")]
mod imp {
    use super::PowerActivityMode;
    use objc2::{rc::Retained, runtime::ProtocolObject};
    use objc2_foundation::{ns_string, NSActivityOptions, NSObjectProtocol, NSProcessInfo};

    /// Holds a macOS `NSProcessInfo` activity token that manages App Nap exemption
    /// or sleep prevention, releasing it immediately when deactivated or dropped.
    #[derive(Default)]
    pub struct PowerActivity {
        mode: Option<PowerActivityMode>,
        token: Option<Retained<ProtocolObject<dyn NSObjectProtocol>>>,
    }

    // Safety: `NSProcessInfo` activity tokens are opaque Objective-C objects documented
    // by Foundation as safe to pass to `endActivity:` from any thread; `PowerActivity`
    // mutates `token` exclusively via `&mut self`.
    unsafe impl Send for PowerActivity {}

    impl PowerActivity {
        pub fn set_active(&mut self, active: bool) {
            self.set_mode(active.then_some(PowerActivityMode::AppNap));
        }

        pub fn set_mode(&mut self, mode: Option<PowerActivityMode>) {
            if self.mode == mode {
                return;
            }
            self.release();
            let Some(next_mode) = mode else {
                return;
            };
            let (options, reason) = match next_mode {
                PowerActivityMode::AppNap => (
                    NSActivityOptions::UserInitiatedAllowingIdleSystemSleep
                        | NSActivityOptions::LatencyCritical,
                    ns_string!("Hibiki audio playback"),
                ),
                PowerActivityMode::PreventSystemSleep => (
                    NSActivityOptions::UserInitiated | NSActivityOptions::IdleSystemSleepDisabled,
                    ns_string!("Hibiki preventing system sleep"),
                ),
                PowerActivityMode::PreventDisplaySleep => (
                    NSActivityOptions::UserInitiated | NSActivityOptions::IdleDisplaySleepDisabled,
                    ns_string!("Hibiki preventing display sleep"),
                ),
            };
            let token =
                NSProcessInfo::processInfo().beginActivityWithOptions_reason(options, reason);
            self.token = Some(token);
            self.mode = Some(next_mode);
        }

        #[cfg(test)]
        pub fn is_active(&self) -> bool {
            self.token.is_some()
        }

        #[cfg(test)]
        pub fn mode(&self) -> Option<PowerActivityMode> {
            self.mode
        }

        fn release(&mut self) {
            self.mode = None;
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
    use super::PowerActivityMode;

    #[derive(Default)]
    pub struct PowerActivity {
        mode: Option<PowerActivityMode>,
    }

    impl PowerActivity {
        pub fn set_active(&mut self, active: bool) {
            self.set_mode(active.then_some(PowerActivityMode::AppNap));
        }

        pub fn set_mode(&mut self, mode: Option<PowerActivityMode>) {
            self.mode = mode;
        }

        #[cfg(test)]
        pub fn is_active(&self) -> bool {
            self.mode.is_some()
        }

        #[cfg(test)]
        pub fn mode(&self) -> Option<PowerActivityMode> {
            self.mode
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
        assert_eq!(activity.mode(), None);

        activity.set_active(true);
        assert!(activity.is_active());
        assert_eq!(activity.mode(), Some(PowerActivityMode::AppNap));
        activity.set_active(true);
        assert!(activity.is_active());

        activity.set_mode(Some(PowerActivityMode::PreventSystemSleep));
        assert_eq!(activity.mode(), Some(PowerActivityMode::PreventSystemSleep));

        activity.set_mode(Some(PowerActivityMode::PreventDisplaySleep));
        assert_eq!(
            activity.mode(),
            Some(PowerActivityMode::PreventDisplaySleep)
        );

        activity.set_active(false);
        assert!(!activity.is_active());
        assert_eq!(activity.mode(), None);
        activity.set_active(false);
        assert!(!activity.is_active());
    }
}
