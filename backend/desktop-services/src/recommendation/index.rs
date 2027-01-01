use crate::error::{ServiceError, ServiceResult};
use music_local_store::{
    l2_normalize, Item2VecEmbeddingRecord, QuantizedVector, Store, TrackEmbeddingRecord,
};
use parking_lot::RwLock;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Clone, Debug)]
pub struct VectorEntry {
    pub track_id: String,
    pub scale: f32,
    pub values: Vec<i8>,
}

#[derive(Clone, Debug)]
pub struct VectorSnapshot {
    pub library_id: String,
    pub model_version: String,
    pub dim: usize,
    pub entries: Vec<VectorEntry>,
    id_to_pos: HashMap<String, usize>,
}

impl VectorSnapshot {
    pub fn new(
        library_id: String,
        model_version: String,
        dim: usize,
        entries: Vec<VectorEntry>,
    ) -> Self {
        let mut id_to_pos = HashMap::with_capacity(entries.len());
        for (idx, entry) in entries.iter().enumerate() {
            id_to_pos.insert(entry.track_id.clone(), idx);
        }
        Self {
            library_id,
            model_version,
            dim,
            entries,
            id_to_pos,
        }
    }

    pub fn get(&self, track_id: &str) -> Option<&VectorEntry> {
        let &idx = self.id_to_pos.get(track_id)?;
        self.entries.get(idx)
    }

    pub fn dequantized(&self, track_id: &str) -> Option<Vec<f32>> {
        let entry = self.get(track_id)?;
        Some(
            entry
                .values
                .iter()
                .map(|&q| f32::from(q) * entry.scale)
                .collect(),
        )
    }

    /// Computes an L2-normalized weighted centroid vector for the given `(track_id, weight)` pairs.
    pub fn weighted_mean(&self, weighted_ids: &[(String, f32)]) -> Option<Vec<f32>> {
        if self.dim == 0 || weighted_ids.is_empty() {
            return None;
        }
        let mut acc = vec![0.0_f32; self.dim];
        let mut total_weight = 0.0_f32;
        for (track_id, weight) in weighted_ids {
            if *weight <= 0.0 {
                continue;
            }
            if let Some(entry) = self.get(track_id) {
                let s = entry.scale * (*weight);
                for (a, &q) in acc.iter_mut().zip(entry.values.iter()) {
                    *a += f32::from(q) * s;
                }
                total_weight += *weight;
            }
        }
        if total_weight <= 0.0 {
            return None;
        }
        l2_normalize(&acc)
    }

    /// Exact cosine similarity between a unit-norm `f32` query and all entries, returning Top-K.
    pub fn cosine_search(
        &self,
        query_norm: &[f32],
        top_k: usize,
        exclude: Option<&HashSet<String>>,
    ) -> Vec<(String, f32)> {
        if top_k == 0 || query_norm.len() != self.dim || self.entries.is_empty() {
            return Vec::new();
        }
        let mut scored: Vec<(String, f32)> = Vec::with_capacity(self.entries.len());
        for entry in &self.entries {
            if exclude.is_some_and(|ex| ex.contains(&entry.track_id)) {
                continue;
            }
            let sim = dot_f32_i8(query_norm, entry.scale, &entry.values);
            scored.push((entry.track_id.clone(), sim));
        }
        scored.sort_by(|a, b| b.1.total_cmp(&a.1));
        scored.truncate(top_k);
        scored
    }

    /// Exact cosine similarity between two stored tracks using integer `i32` multiply-add.
    pub fn cosine_between(&self, a_id: &str, b_id: &str) -> Option<f32> {
        let a = self.get(a_id)?;
        let b = self.get(b_id)?;
        Some(dot_i8_i8(&a.values, a.scale, &b.values, b.scale))
    }

    pub fn score_map(&self, query_norm: &[f32]) -> HashMap<String, f32> {
        if query_norm.len() != self.dim {
            return HashMap::new();
        }
        self.entries
            .iter()
            .map(|entry| {
                let sim = dot_f32_i8(query_norm, entry.scale, &entry.values);
                (entry.track_id.clone(), sim)
            })
            .collect()
    }
}

/// Computes `scale * sum(query_norm[i] * quantized[i])` for cosine similarity.
#[inline]
pub fn dot_f32_i8(query_norm: &[f32], entry_scale: f32, entry_vec: &[i8]) -> f32 {
    let sum: f32 = query_norm
        .iter()
        .zip(entry_vec.iter())
        .map(|(&q, &v)| q * f32::from(v))
        .sum();
    (sum * entry_scale).clamp(-1.0, 1.0)
}

/// Computes `scale_a * scale_b * sum(i32(a[i]) * i32(b[i]))` using integer accumulation.
#[inline]
pub fn dot_i8_i8(a: &[i8], scale_a: f32, b: &[i8], scale_b: f32) -> f32 {
    let sum: i32 = a
        .iter()
        .zip(b.iter())
        .map(|(&x, &y)| i32::from(x) * i32::from(y))
        .sum();
    ((sum as f32) * scale_a * scale_b).clamp(-1.0, 1.0)
}

/// Thread-safe, `Arc`-swappable in-memory `i8` vector index supporting lock-free scanning
/// and memory-pressure unload/reload.
#[derive(Clone, Default)]
pub struct VectorIndex {
    inner: Arc<RwLock<Option<Arc<VectorSnapshot>>>>,
}

impl VectorIndex {
    pub fn new() -> Self {
        Self::default()
    }

    /// Returns a cloned snapshot handle so callers scan without holding any lock.
    pub fn snapshot(&self) -> Option<Arc<VectorSnapshot>> {
        self.inner.read().clone()
    }

    pub fn swap(&self, snapshot: VectorSnapshot) {
        *self.inner.write() = Some(Arc::new(snapshot));
    }

    pub fn unload(&self) {
        *self.inner.write() = None;
    }

    pub fn is_loaded(&self) -> bool {
        self.inner.read().is_some()
    }

    pub fn len(&self) -> usize {
        self.inner.read().as_ref().map_or(0, |s| s.entries.len())
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn replace_from_pairs(
        &self,
        library_id: impl Into<String>,
        model_version: impl Into<String>,
        pairs: Vec<(String, QuantizedVector)>,
    ) {
        let Some(dim) = pairs.first().map(|(_, v)| v.dim()) else {
            self.unload();
            return;
        };
        let entries = pairs
            .into_iter()
            .filter(|(_, v)| v.dim() == dim)
            .map(|(track_id, v)| VectorEntry {
                track_id,
                scale: v.scale,
                values: v.values,
            })
            .collect();
        self.swap(VectorSnapshot::new(
            library_id.into(),
            model_version.into(),
            dim,
            entries,
        ));
    }

    pub fn load_track_embeddings(
        &self,
        store: &Store,
        library_id: &str,
        model_version: &str,
    ) -> ServiceResult<usize> {
        let records = store
            .list_track_embeddings(library_id, model_version)
            .map_err(|e| ServiceError::Storage(e.to_string()))?;
        let count = records.len();
        self.swap_from_track_records(library_id, model_version, records);
        Ok(count)
    }

    pub fn swap_from_track_records(
        &self,
        library_id: &str,
        model_version: &str,
        records: Vec<TrackEmbeddingRecord>,
    ) {
        let pairs = records
            .into_iter()
            .map(|r| (r.track_id, r.vector))
            .collect();
        self.replace_from_pairs(library_id, model_version, pairs);
    }

    pub fn load_item2vec_embeddings(
        &self,
        store: &Store,
        library_id: &str,
    ) -> ServiceResult<usize> {
        let records = store
            .list_item2vec_embeddings(library_id)
            .map_err(|e| ServiceError::Storage(e.to_string()))?;
        let count = records.len();
        self.swap_from_item2vec_records(library_id, records);
        Ok(count)
    }

    pub fn swap_from_item2vec_records(
        &self,
        library_id: &str,
        records: Vec<Item2VecEmbeddingRecord>,
    ) {
        let model_version = records
            .first()
            .map(|r| r.model_version.clone())
            .unwrap_or_default();
        let pairs = records
            .into_iter()
            .map(|r| (r.track_id, r.vector))
            .collect();
        self.replace_from_pairs(library_id, model_version, pairs);
    }

    pub fn ensure_track_embeddings_loaded(
        &self,
        store: &Store,
        library_id: &str,
        model_version: &str,
    ) -> ServiceResult<Option<Arc<VectorSnapshot>>> {
        if let Some(snap) = self.snapshot() {
            if snap.library_id == library_id && snap.model_version == model_version {
                return Ok(Some(snap));
            }
        }
        let count = self.load_track_embeddings(store, library_id, model_version)?;
        Ok((count > 0).then(|| self.snapshot()).flatten())
    }

    pub fn ensure_item2vec_loaded(
        &self,
        store: &Store,
        library_id: &str,
    ) -> ServiceResult<Option<Arc<VectorSnapshot>>> {
        if let Some(snap) = self.snapshot() {
            if snap.library_id == library_id {
                return Ok(Some(snap));
            }
        }
        let count = self.load_item2vec_embeddings(store, library_id)?;
        Ok((count > 0).then(|| self.snapshot()).flatten())
    }
}
