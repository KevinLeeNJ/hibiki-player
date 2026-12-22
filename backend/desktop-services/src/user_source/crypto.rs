use aes::cipher::{block_padding::Pkcs7, BlockEncryptMut, KeyInit, KeyIvInit};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use md5::{Digest, Md5};
use num_bigint::BigUint;
use rand::RngCore;
use std::io::{Read, Write};
use std::net::IpAddr;
use url::Url;

const MAX_EXTERNAL_URL_LEN: usize = 4096;

type Aes128CbcEnc = cbc::Encryptor<aes::Aes128>;
type Aes128EcbEnc = ecb::Encryptor<aes::Aes128>;

pub fn aes_encrypt(buffer: &[u8], mode: &str, key: &[u8], iv: &[u8]) -> Result<Vec<u8>, String> {
    match mode.trim().to_ascii_lowercase().as_str() {
        "aes-128-cbc" => {
            if key.len() != 16 || iv.len() != 16 {
                return Err("aes-128-cbc requires 16-byte key and iv".into());
            }
            let enc = Aes128CbcEnc::new_from_slices(key, iv).map_err(|e| e.to_string())?;
            Ok(enc.encrypt_padded_vec_mut::<Pkcs7>(buffer))
        }
        "aes-128-ecb" => {
            if key.len() != 16 {
                return Err("aes-128-ecb requires 16-byte key".into());
            }
            let enc = Aes128EcbEnc::new_from_slice(key).map_err(|e| e.to_string())?;
            Ok(enc.encrypt_padded_vec_mut::<Pkcs7>(buffer))
        }
        other => Err(format!("Unsupported AES mode: {other}")),
    }
}

/// Encrypts `buffer` using RSA_NO_PADDING with left-zero-padding to modulus byte length
/// (matching LX Music v2 `lx.utils.crypto.rsaEncrypt`).
pub fn rsa_encrypt(buffer: &[u8], pem_key: &str) -> Result<Vec<u8>, String> {
    let der = decode_pem_der(pem_key)?;
    let (n, e) = parse_rsa_public_key_der(&der)?;
    let mod_len = (n.bits() as usize).div_ceil(8);
    if buffer.len() > mod_len {
        return Err("RSA plaintext exceeds modulus size".into());
    }
    let mut padded = vec![0u8; mod_len];
    padded[mod_len - buffer.len()..].copy_from_slice(buffer);
    let m = BigUint::from_bytes_be(&padded);
    let c = m.modpow(&e, &n);
    let raw = c.to_bytes_be();
    let mut out = vec![0u8; mod_len];
    out[mod_len.saturating_sub(raw.len())..]
        .copy_from_slice(&raw[raw.len().saturating_sub(mod_len)..]);
    Ok(out)
}

pub fn random_bytes(size: usize) -> Vec<u8> {
    let clamped = size.min(4096);
    let mut buf = vec![0u8; clamped];
    rand::thread_rng().fill_bytes(&mut buf);
    buf
}

pub fn md5_hex(data: &[u8]) -> String {
    let mut hasher = Md5::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

pub fn zlib_inflate(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut decoder = ZlibDecoder::new(data);
    let mut out = Vec::new();
    decoder.read_to_end(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

pub fn zlib_deflate(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(data).map_err(|e| e.to_string())?;
    encoder.finish().map_err(|e| e.to_string())
}

pub fn validate_external_url(raw: &str, allow_private_net: bool) -> Result<Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_EXTERNAL_URL_LEN {
        return Err("Invalid URL length".into());
    }
    let parsed = Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => {}
        scheme => return Err(format!("Blocked URL scheme: {scheme}")),
    }
    if !allow_private_net {
        let Some(host) = parsed.host_str() else {
            return Err("Missing URL host".into());
        };
        if is_blocked_host(host) {
            return Err(format!("Blocked private or local host: {host}"));
        }
    }
    Ok(parsed)
}

fn is_blocked_host(host: &str) -> bool {
    let lower = host.trim_matches(['[', ']']).to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") || lower.ends_with(".local") {
        return true;
    }
    if let Ok(ip) = lower.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => {
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || v4.is_unspecified()
                    || v4.is_broadcast()
                    || v4.is_documentation()
            }
            IpAddr::V6(v6) => {
                v6.is_loopback()
                    || v6.is_unspecified()
                    || (v6.segments()[0] & 0xfe00) == 0xfc00
                    || (v6.segments()[0] & 0xffc0) == 0xfe80
            }
        };
    }
    false
}

fn decode_pem_der(pem: &str) -> Result<Vec<u8>, String> {
    let body: String = pem
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("-----"))
        .collect();
    BASE64
        .decode(body.as_bytes())
        .map_err(|e| format!("Invalid PEM base64: {e}"))
}

fn read_der_tlv(data: &[u8]) -> Result<(u8, &[u8], &[u8]), String> {
    let (&tag, rest) = data.split_first().ok_or("Truncated DER tag")?;
    let (&first_len, rest) = rest.split_first().ok_or("Truncated DER length")?;
    let (len, rest) = if first_len < 0x80 {
        (first_len as usize, rest)
    } else {
        let count = (first_len & 0x7f) as usize;
        if count == 0 || count > 4 || rest.len() < count {
            return Err("Invalid DER length encoding".into());
        }
        let mut val = 0usize;
        for &b in &rest[..count] {
            val = (val << 8) | b as usize;
        }
        (val, &rest[count..])
    };
    if rest.len() < len {
        return Err("Truncated DER payload".into());
    }
    Ok((tag, &rest[..len], &rest[len..]))
}

fn parse_rsa_public_key_der(der: &[u8]) -> Result<(BigUint, BigUint), String> {
    let (tag, outer, _) = read_der_tlv(der)?;
    if tag != 0x30 {
        return Err("Expected DER SEQUENCE for RSA key".into());
    }
    let (first_tag, first_val, rest) = read_der_tlv(outer)?;
    // PKCS#1 RSAPublicKey: SEQUENCE { modulus INTEGER, exponent INTEGER }
    if first_tag == 0x02 {
        let (exp_tag, exp_val, _) = read_der_tlv(rest)?;
        if exp_tag != 0x02 {
            return Err("Expected DER INTEGER exponent".into());
        }
        return Ok((
            BigUint::from_bytes_be(first_val),
            BigUint::from_bytes_be(exp_val),
        ));
    }
    // SPKI SubjectPublicKeyInfo: SEQUENCE { AlgorithmIdentifier, BIT STRING }
    let (bit_tag, bit_val, _) = read_der_tlv(rest)?;
    if bit_tag != 0x03 || bit_val.is_empty() {
        return Err("Expected SPKI BIT STRING".into());
    }
    parse_rsa_public_key_der(&bit_val[1..])
}
