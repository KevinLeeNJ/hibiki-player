// Normalized autocorrelation of positive spectral flux. Restrict lag search
// to musical tempi and reject short, uniform or weakly periodic recordings.
pub(super) fn estimate(beats: &[f32]) -> (f32, f32, [f32; 8]) {
    if beats.len() < 200 {
        return (0.0, 0.0, [0.0; 8]);
    }
    let mean = beats.iter().sum::<f32>() / beats.len() as f32;
    let mut corr = [0.0; 52];
    let mut rhythm = [0.0; 8];
    for (lag, slot) in corr.iter_mut().enumerate().skip(1) {
        let mut power = 0.0;
        let mut product = 0.0;
        for (a, b) in beats.iter().zip(&beats[lag..]) {
            let (a, b) = (a - mean, b - mean);
            power += a * a + b * b;
            product += a * b;
        }
        *slot = (2.0 * product / power.max(1e-8)).clamp(0.0, 1.0);
        if lag <= 40 {
            rhythm[(lag - 1) / 5] += *slot;
        }
    }
    // The double period helps resolve onsets midway between sample bins.
    let score = |i: usize| corr[i] * 0.7 + corr[2 * i] * 0.3;
    let best = (8..=25)
        .rev()
        .max_by(|&a, &b| score(a).total_cmp(&score(b)))
        .expect("nonempty lag range");
    let confidence = score(best);
    let rhythm = super::normalize(rhythm);
    if confidence < 0.18 {
        return (0.0, 0.0, rhythm);
    }
    let (a, b, c) = (corr[best - 1], corr[best], corr[best + 1]);
    let delta = ((c - a) * 0.5 / (2.0 * b - a - c).max(1e-6)).clamp(-0.5, 0.5);
    let period = refine_period(&corr, best as f32 + delta);
    (1500.0 / period, confidence, rhythm)
}

// A 120 BPM pulse falls every 12.5 frames. Its 25-frame peak can be stronger
// than either adjacent bin. Require independent support at every subdivision
// before shortening the period, otherwise a real 60 BPM pulse would double.
fn refine_period(corr: &[f32], period: f32) -> f32 {
    for divisor in [3, 2] {
        let shorter = period / divisor as f32;
        if shorter < 7.5 {
            continue;
        }
        let supported = (1..divisor).all(|multiple| {
            let lag = shorter * multiple as f32;
            let left = lag.floor() as usize;
            let right = lag.ceil() as usize;
            corr[left..=right].iter().sum::<f32>() >= 0.75 && corr[left].min(corr[right]) >= 0.15
        });
        if supported {
            return shorter;
        }
    }
    period
}
