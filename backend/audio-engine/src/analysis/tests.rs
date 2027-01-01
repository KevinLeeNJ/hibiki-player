use super::*;
use std::f32::consts::TAU;

fn analyze(rate: u32, hz: f32, with_lyrics: bool) -> AudioFeatures {
    let mut analyzer = Analyzer::new(rate, 12.0, with_lyrics).unwrap();
    for start in (0..rate * 12).step_by(777) {
        let packet: Vec<_> = (start..(start + 777).min(12 * rate))
            .map(|i| {
                let time = i as f32 / rate as f32;
                let amplitude = if (1.0..10.0).contains(&time) {
                    0.7
                } else {
                    0.01
                };
                let v = amplitude * (TAU * hz * time).sin();
                [v, -v]
            })
            .collect();
        analyzer.record(&packet);
    }
    analyzer.finish(12.0).unwrap()
}

#[test]
fn spectrum_distinguishes_tones_and_tracks_edges_across_packet_boundaries() {
    for rate in [8000, 44100, 48000, 96000] {
        let result = analyze(rate, 440.0, true);
        assert_eq!(result.hints.intro_ms, 1000);
        assert_eq!(result.hints.outro_ms, 2000);
        assert_eq!(result.onsets.len(), 300);
        assert_eq!(result.onsets[25], 255);
        assert!(result.chroma[9] > 0.8);
        assert!(result.timbre[3] > 0.85);
        assert!(result.dynamics > 0.5);
    }
    let high = analyze(44100, 1900.0, false);
    assert!(high.timbre[5] > 0.85);
    assert!(high.onsets.is_empty());
}

#[test]
fn tempo_requires_periodic_onsets() {
    let pulses: Vec<_> = (0..500)
        .map(|i| if i % 12 == 0 { 1.0 } else { 0.0 })
        .collect();
    let (tempo, confidence, _) = rhythm::estimate(&pulses);
    assert!((tempo - 125.0).abs() < 1.0, "tempo {tempo}");
    assert!(confidence > 0.9);
    assert_eq!(rhythm::estimate(&[1.0; 500]).0, 0.0);
}

#[test]
fn recovers_beats_between_analysis_frames_without_doubling_slow_pulses() {
    for expected in [60.0, 75.0, 90.0, 100.0, 120.0, 150.0, 180.0] {
        let mut beats = vec![0.0; 1500];
        for pulse in 0..expected as usize {
            beats[(pulse as f32 * 1500.0 / expected).round() as usize] = 1.0;
        }
        let (bpm, confidence, _) = rhythm::estimate(&beats);
        assert!((bpm - expected).abs() < 3.0, "wanted {expected}, got {bpm}");
        assert!(confidence > 0.35);
    }
}

#[test]
fn rejects_silence_truncation_and_unbounded_inputs() {
    assert!(Analyzer::new(44100, 3600.0, false).is_none());
    let mut silence = Analyzer::new(8000, 4.0, true).unwrap();
    silence.record(&vec![[0.0; 2]; 32000]);
    assert!(silence.finish(4.0).is_none());
    let mut short = Analyzer::new(8000, 4.0, true).unwrap();
    short.record(&vec![[0.5; 2]; 18000]);
    assert!(short.finish(4.0).is_none());
}
