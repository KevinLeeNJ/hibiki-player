use serde::Deserialize;
use symphonia::core::meta::{Metadata, StandardTagKey, Tag, Value};

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Tags {
    pub track_gain: Option<f32>,
    pub track_peak: Option<f32>,
    pub album_gain: Option<f32>,
    pub album_peak: Option<f32>,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplayGain {
    mode: Mode,
    clip: bool,
    preamp_db: f32,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Mode {
    Album,
    Auto,
    #[default]
    No,
    Track,
}

// ReplayGain's -18 LUFS target minus the -8.3 LUFS mean of 54 Global 200 hits.
// https://izotope.com/community/blog/mastering-trends
const AUTO_FALLBACK_STARTUP_DB: f32 = -9.7;

impl ReplayGain {
    pub fn enabled(self) -> bool {
        self.mode != Mode::No
    }

    pub fn gain_db(self, tags: Tags, measured: Option<(f32, f32)>) -> f32 {
        let album = tags
            .album_gain
            .map(|db| (db, tags.album_peak.or(tags.track_peak)));
        let track = tags
            .track_gain
            .map(|db| (db, tags.track_peak.or(tags.album_peak)));
        let tagged = match self.mode {
            Mode::Track => track.or(album),
            Mode::Auto | Mode::Album => album.or(track),
            Mode::No => return 0.0,
        };
        // A quiet intro can suggest +24 dB before the first loud transient.
        // Only explicit ReplayGain tags may request automatic amplification.
        let (gain, peak) = tagged
            .or_else(|| measured.map(|(db, peak)| (db.min(0.0), Some(peak))))
            .unwrap_or((AUTO_FALLBACK_STARTUP_DB, None));
        self.apply_preamp_and_clip(gain, peak)
    }

    fn apply_preamp_and_clip(self, gain: f32, peak: Option<f32>) -> f32 {
        let adjusted = gain + self.preamp_db;
        let limited = if self.clip {
            adjusted.min(-20.0 * peak.unwrap_or(1.0).log10())
        } else {
            adjusted
        };
        limited.clamp(-60.0, 30.0)
    }

    pub fn is_valid(self) -> bool {
        self.preamp_db.is_finite()
    }
}

impl Tags {
    pub fn has_gain(self) -> bool {
        self.track_gain.is_some() || self.album_gain.is_some()
    }
    pub fn or(self, other: Self) -> Self {
        Self {
            track_gain: self
                .track_gain
                .or(other.track_gain)
                .filter(|x| x.is_finite()),
            track_peak: self.track_peak.or(other.track_peak).filter(valid_peak),
            album_gain: self
                .album_gain
                .or(other.album_gain)
                .filter(|x| x.is_finite()),
            album_peak: self.album_peak.or(other.album_peak).filter(valid_peak),
        }
    }

    pub fn from_metadata(metadata: Metadata<'_>) -> Self {
        let mut tags = Self::default();
        if let Some(revision) = metadata.current() {
            for tag in revision.tags() {
                tags.add(tag);
            }
        }
        tags
    }

    fn add(&mut self, tag: &Tag) {
        use StandardTagKey::*;
        let key = tag.std_key.or_else(|| {
            let key = tag
                .key
                .rsplit_once(':')
                .map_or(tag.key.as_str(), |(_, name)| name);
            match key.to_ascii_lowercase().as_str() {
                "replaygain_track_gain" => Some(ReplayGainTrackGain),
                "replaygain_track_peak" => Some(ReplayGainTrackPeak),
                "replaygain_album_gain" => Some(ReplayGainAlbumGain),
                "replaygain_album_peak" => Some(ReplayGainAlbumPeak),
                _ => None,
            }
        });
        let target = match key {
            Some(ReplayGainTrackGain) => &mut self.track_gain,
            Some(ReplayGainTrackPeak) => &mut self.track_peak,
            Some(ReplayGainAlbumGain) => &mut self.album_gain,
            Some(ReplayGainAlbumPeak) => &mut self.album_peak,
            _ => return,
        };
        let value = match &tag.value {
            Value::Float(value) => Some(*value as f32),
            Value::String(value) => value.split_whitespace().next().and_then(|n| n.parse().ok()),
            _ => None,
        };
        let is_peak = matches!(key, Some(ReplayGainTrackPeak | ReplayGainAlbumPeak));
        if let Some(value) = value.filter(|n| n.is_finite() && (!is_peak || valid_peak(n))) {
            *target = Some(value);
        }
    }
}

fn valid_peak(peak: &f32) -> bool {
    peak.is_finite() && *peak > 0.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn untagged_quiet_intro_does_not_amplify_the_first_loud_packet() {
        let mut settings = crate::engine::test_settings();
        settings.replay_gain = ReplayGain {
            mode: Mode::Auto,
            clip: true,
            ..Default::default()
        };
        let mut pipeline =
            crate::processing::Pipeline::new(48000, 48000, settings.clone(), 0.0, Tags::default())
                .unwrap();
        let packet = |level| {
            (0..4800)
                .map(|i| [(i as f32 * std::f32::consts::TAU / 48.0).sin() * level; 2])
                .collect::<Vec<_>>()
        };
        let quiet = packet(0.005);
        for _ in 0..90 {
            pipeline.process(&quiet, false, &settings).unwrap();
        }
        let loud = packet(0.95);
        let output = pipeline.process(&loud, false, &settings).unwrap();
        let peak = output
            .iter()
            .map(|frame| frame[0].abs())
            .fold(0.0, f32::max);
        assert!(
            (0.1..=0.951).contains(&peak),
            "first loud packet peak {peak}"
        );
        settings.replay_gain = ReplayGain::default();
        pipeline.process(&quiet, false, &settings).unwrap();
        assert!(pipeline.take_cacheable_loudness(true).is_none());
        settings.replay_gain.mode = Mode::Auto;
        for _ in 0..30 {
            pipeline.process(&loud, false, &settings).unwrap();
        }
        assert!(pipeline.take_cacheable_loudness(true).unwrap().0 < 0.0);
    }

    #[test]
    fn matches_mode_preamp_clipping_and_missing_tag_fallback() {
        let mut tags = Tags::default();
        tags.add(&Tag::new(
            Some(StandardTagKey::ReplayGainAlbumGain),
            "REPLAYGAIN_ALBUM_GAIN",
            Value::String("-7.5 dB".into()),
        ));
        tags.add(&Tag::new(
            None,
            "TXXX:replaygain_track_peak",
            Value::Float(0.5),
        ));
        let settings = ReplayGain {
            mode: Mode::Track,
            clip: true,
            preamp_db: 16.0,
        };
        assert!((settings.gain_db(tags, None) - 6.0206).abs() < 0.001);
        let album = ReplayGain {
            mode: Mode::Album,
            clip: false,
            preamp_db: 2.0,
        };
        assert_eq!(album.gain_db(tags, None), -5.5);
        assert_eq!(
            album.gain_db(Tags::default(), None),
            AUTO_FALLBACK_STARTUP_DB + 2.0
        );
        assert_eq!(ReplayGain::default().gain_db(tags, None), 0.0);
    }

    #[test]
    fn modes_prioritize_tags_then_measurement_then_startup() {
        let measured = Some((-6.0, 0.9));
        for (mode, expected) in [(Mode::Auto, -2.0), (Mode::Album, -2.0), (Mode::Track, -8.0)] {
            let settings = ReplayGain {
                mode,
                ..Default::default()
            };
            let mut tags = Tags::default();
            assert_eq!(settings.gain_db(tags, None), -9.7);
            assert_eq!(settings.gain_db(tags, Some((18.0, 0.01))), 0.0);
            assert_eq!(settings.gain_db(tags, measured), -6.0);
            tags.track_gain = Some(-8.0);
            assert_eq!(settings.gain_db(tags, measured), -8.0);
            tags.album_gain = Some(-2.0);
            assert_eq!(settings.gain_db(tags, measured), expected);
            tags.track_gain = None;
            tags.album_gain = Some(0.0);
            assert_eq!(settings.gain_db(tags, measured), 0.0);
            tags.album_gain = Some(3.0);
            assert_eq!(settings.gain_db(tags, measured), 3.0);
        }
        assert_eq!(
            ReplayGain::default().gain_db(Tags::default(), measured),
            0.0
        );
    }
}
