use crate::StoreError;

/// Symmetric `i8` quantized L2-normalized vector (`scale = max(|v_i|) / 127.0`).
#[derive(Clone, Debug, PartialEq)]
pub struct QuantizedVector {
    pub scale: f32,
    pub values: Vec<i8>,
}

impl QuantizedVector {
    pub fn dim(&self) -> usize {
        self.values.len()
    }

    pub fn to_blob(&self) -> Vec<u8> {
        self.values.iter().map(|&v| v as u8).collect()
    }

    pub fn from_row(dim: i64, scale: f64, blob: Vec<u8>) -> Result<Self, StoreError> {
        if dim <= 0 || blob.len() != dim as usize {
            return Err(StoreError::InvalidInput(
                "embedding blob dimension mismatch",
            ));
        }
        if !scale.is_finite() || scale <= 0.0 {
            return Err(StoreError::InvalidInput("embedding scale must be positive"));
        }
        let values = blob.into_iter().map(|b| b as i8).collect();
        Ok(Self {
            scale: scale as f32,
            values,
        })
    }
}

/// L2-normalizes a vector. Returns `None` if empty, non-finite, or zero norm.
pub fn l2_normalize(vec: &[f32]) -> Option<Vec<f32>> {
    if vec.is_empty() {
        return None;
    }
    let norm_sq: f64 = vec.iter().map(|&x| f64::from(x) * f64::from(x)).sum();
    if !norm_sq.is_finite() || norm_sq <= 1e-24 {
        return None;
    }
    let inv = (1.0 / norm_sq.sqrt()) as f32;
    Some(vec.iter().map(|&x| x * inv).collect())
}

/// L2-normalizes and symmetrically quantizes an `f32` vector to `i8`.
pub fn quantize_i8(vec: &[f32]) -> Option<QuantizedVector> {
    let norm = l2_normalize(vec)?;
    let max_abs = norm.iter().map(|v| v.abs()).fold(0.0_f32, f32::max);
    if !max_abs.is_finite() || max_abs <= f32::EPSILON {
        return None;
    }
    let scale = max_abs / 127.0;
    let inv_scale = 1.0 / scale;
    let values = norm
        .into_iter()
        .map(|v| (v * inv_scale).round().clamp(-127.0, 127.0) as i8)
        .collect();
    Some(QuantizedVector { scale, values })
}

/// Dequantizes an `i8` vector back to `f32`.
pub fn dequantize_i8(vector: &QuantizedVector) -> Vec<f32> {
    vector
        .values
        .iter()
        .map(|&q| f32::from(q) * vector.scale)
        .collect()
}
