use crate::error::{ServiceError, ServiceResult};
use crate::recommendation::index::VectorIndex;
use music_local_store::{quantize_i8, Item2VecEmbeddingRecord, Store};
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use std::collections::HashMap;

pub const ITEM2VEC_SMALL_DIM: usize = 64;
pub const ITEM2VEC_LARGE_DIM: usize = 128;
pub const ITEM2VEC_DIM_THRESHOLD: usize = 3_000;
pub const ITEM2VEC_EVENT_TRIGGER: i64 = 50;
pub const ITEM2VEC_PLAYLIST_COOLDOWN_MS: i64 = 6 * 60 * 60 * 1000;
pub const ITEM2VEC_FIRST_MIN_EVENTS: i64 = 100;
pub const ITEM2VEC_FIRST_MIN_PLAYLISTS: usize = 3;

#[derive(Clone, Debug)]
pub struct Item2VecConfig {
    pub window: usize,
    pub negative_samples: usize,
    pub epochs: usize,
    pub learning_rate: f32,
    pub seed: u64,
    pub playlist_repeat_weight: usize,
}

impl Default for Item2VecConfig {
    fn default() -> Self {
        Self {
            window: 4,
            negative_samples: 5,
            epochs: 15,
            learning_rate: 0.05,
            seed: 42,
            playlist_repeat_weight: 2,
        }
    }
}

impl Item2VecConfig {
    pub fn dim_for_library(track_count: usize) -> usize {
        if track_count < ITEM2VEC_DIM_THRESHOLD {
            ITEM2VEC_SMALL_DIM
        } else {
            ITEM2VEC_LARGE_DIM
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Item2VecTrainSummary {
    pub track_count: usize,
    pub sequence_count: usize,
    pub dim: usize,
    pub model_version: String,
}

/// Evaluates the idle-trigger retraining thresholds from Section 6.2.
pub fn should_retrain(
    has_existing_model: bool,
    new_positive_events: i64,
    playlists_changed: bool,
    last_trained_age_ms: i64,
    total_positive_events: i64,
    valid_playlist_count: usize,
) -> bool {
    if !has_existing_model {
        return total_positive_events >= ITEM2VEC_FIRST_MIN_EVENTS
            || valid_playlist_count >= ITEM2VEC_FIRST_MIN_PLAYLISTS;
    }
    if new_positive_events >= ITEM2VEC_EVENT_TRIGGER {
        return true;
    }
    playlists_changed && last_trained_age_ms > ITEM2VEC_PLAYLIST_COOLDOWN_MS
}

#[inline]
fn sigmoid(x: f32) -> f32 {
    if x >= 8.0 {
        1.0
    } else if x <= -8.0 {
        0.0
    } else {
        1.0 / (1.0 + (-x).exp())
    }
}

fn build_vocab_and_corpus(
    session_sequences: &[Vec<String>],
    playlist_sequences: &[Vec<String>],
    playlist_repeat_weight: usize,
) -> (Vec<String>, Vec<Vec<usize>>, Vec<usize>) {
    let mut id_to_idx: HashMap<String, usize> = HashMap::new();
    let mut vocab: Vec<String> = Vec::new();
    let mut freq: Vec<usize> = Vec::new();
    let mut corpus: Vec<Vec<usize>> = Vec::new();

    let mut push_seq = |seq: &[String], repeat: usize| {
        if seq.len() < 2 {
            return;
        }
        let encoded: Vec<usize> = seq
            .iter()
            .map(|tid| {
                if let Some(&idx) = id_to_idx.get(tid) {
                    freq[idx] += repeat;
                    idx
                } else {
                    let idx = vocab.len();
                    vocab.push(tid.clone());
                    freq.push(repeat);
                    id_to_idx.insert(tid.clone(), idx);
                    idx
                }
            })
            .collect();
        for _ in 0..repeat {
            corpus.push(encoded.clone());
        }
    };

    for seq in session_sequences {
        push_seq(seq, 1);
    }
    if playlist_repeat_weight > 0 {
        for seq in playlist_sequences {
            push_seq(seq, playlist_repeat_weight);
        }
    }
    (vocab, corpus, freq)
}

fn build_negative_cdf(freq: &[usize]) -> Vec<f64> {
    let mut cdf = Vec::with_capacity(freq.len());
    let mut total = 0.0_f64;
    for &f in freq {
        total += (f as f64).powf(0.75);
        cdf.push(total);
    }
    if total > 0.0 {
        for v in &mut cdf {
            *v /= total;
        }
    }
    cdf
}

fn sample_negative(cdf: &[f64], rng: &mut StdRng) -> usize {
    let u: f64 = rng.gen();
    match cdf.binary_search_by(|v| v.total_cmp(&u)) {
        Ok(i) => i.min(cdf.len().saturating_sub(1)),
        Err(i) => i.min(cdf.len().saturating_sub(1)),
    }
}

fn sgns_step(target_vec: &mut [f32], context_vec: &mut [f32], label: f32, lr: f32) {
    let dot: f32 = target_vec
        .iter()
        .zip(context_vec.iter())
        .map(|(a, b)| a * b)
        .sum();
    let grad = (label - sigmoid(dot)) * lr;
    for (t, c) in target_vec.iter_mut().zip(context_vec.iter_mut()) {
        let old_t = *t;
        *t += grad * (*c);
        *c += grad * old_t;
    }
}

pub struct Item2VecTrainer {
    config: Item2VecConfig,
}

impl Default for Item2VecTrainer {
    fn default() -> Self {
        Self::new(Item2VecConfig::default())
    }
}

impl Item2VecTrainer {
    pub fn new(config: Item2VecConfig) -> Self {
        Self { config }
    }

    /// Trains Skip-Gram with Negative Sampling (SGNS) embeddings from sessions and playlists.
    pub fn train(
        &self,
        session_sequences: &[Vec<String>],
        playlist_sequences: &[Vec<String>],
        library_track_count_hint: Option<usize>,
    ) -> HashMap<String, Vec<f32>> {
        let (vocab, corpus, freq) = build_vocab_and_corpus(
            session_sequences,
            playlist_sequences,
            self.config.playlist_repeat_weight,
        );
        let n = vocab.len();
        if n < 2 || corpus.is_empty() {
            return HashMap::new();
        }
        let dim = Item2VecConfig::dim_for_library(library_track_count_hint.unwrap_or(n));
        let mut rng = StdRng::seed_from_u64(self.config.seed);
        let init_bound = 0.5 / (dim as f32);
        let mut w_in: Vec<Vec<f32>> = (0..n)
            .map(|_| {
                (0..dim)
                    .map(|_| rng.gen_range(-init_bound..init_bound))
                    .collect()
            })
            .collect();
        let mut w_out: Vec<Vec<f32>> = vec![vec![0.0_f32; dim]; n];
        let cdf = build_negative_cdf(&freq);

        let total_epochs = self.config.epochs.max(1);
        for epoch in 0..total_epochs {
            let decay = 1.0 - (epoch as f32) / (total_epochs as f32 + 1.0);
            let lr = (self.config.learning_rate * decay).max(0.002);
            self.train_epoch(&corpus, &cdf, &mut w_in, &mut w_out, lr, &mut rng);
        }

        vocab.into_iter().zip(w_in).collect()
    }

    fn train_epoch(
        &self,
        corpus: &[Vec<usize>],
        cdf: &[f64],
        w_in: &mut [Vec<f32>],
        w_out: &mut [Vec<f32>],
        lr: f32,
        rng: &mut StdRng,
    ) {
        let vocab_len = w_in.len();
        for seq in corpus {
            for (pos, &center) in seq.iter().enumerate() {
                let start = pos.saturating_sub(self.config.window);
                let end = (pos + self.config.window + 1).min(seq.len());
                for (ctx_pos, &context) in seq.iter().enumerate().take(end).skip(start) {
                    if ctx_pos == pos || context == center {
                        continue;
                    }
                    sgns_step(&mut w_in[center], &mut w_out[context], 1.0, lr);
                    for _ in 0..self.config.negative_samples {
                        let neg = sample_negative(cdf, rng);
                        if neg == center || neg == context || neg >= vocab_len {
                            continue;
                        }
                        sgns_step(&mut w_in[center], &mut w_out[neg], 0.0, lr);
                    }
                }
            }
        }
    }

    /// Loads positive playback sessions + playlists from `store`, trains SGNS, persists
    /// quantized vectors to `item2vec_embeddings`, and hot-swaps `target_index`.
    pub fn train_and_persist(
        &self,
        store: &mut Store,
        library_id: &str,
        model_version: &str,
        updated_at: i64,
        target_index: &VectorIndex,
    ) -> ServiceResult<Item2VecTrainSummary> {
        let sessions = store
            .playback_positive_sequences(library_id, 2)
            .map_err(|e| ServiceError::Storage(e.to_string()))?;
        let playlists = store
            .playlist_track_sequences(library_id)
            .map_err(|e| ServiceError::Storage(e.to_string()))?;
        let track_count = store
            .list_tracks_for_recommendation(library_id)
            .map(|v| v.len())
            .unwrap_or(0);
        let trained = self.train(&sessions, &playlists, Some(track_count));
        let dim = trained.values().next().map_or(0, Vec::len);
        let records: Vec<Item2VecEmbeddingRecord> = trained
            .into_iter()
            .filter_map(|(track_id, vec)| {
                let vector = quantize_i8(&vec)?;
                Some(Item2VecEmbeddingRecord {
                    library_id: library_id.to_string(),
                    track_id,
                    model_version: model_version.to_string(),
                    vector,
                    updated_at,
                })
            })
            .collect();
        let count = records.len();
        if count > 0 {
            store
                .replace_item2vec_embeddings(library_id, &records)
                .map_err(|e| ServiceError::Storage(e.to_string()))?;
            target_index.swap_from_item2vec_records(library_id, records);
        }
        Ok(Item2VecTrainSummary {
            track_count: count,
            sequence_count: sessions.len() + playlists.len(),
            dim,
            model_version: model_version.to_string(),
        })
    }
}
