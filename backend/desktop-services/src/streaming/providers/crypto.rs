use aes::cipher::{block_padding::Pkcs7, BlockEncryptMut, KeyIvInit};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use md5::{Digest, Md5};
use num_bigint::BigUint;
use rand::Rng;
use reqwest::header::{HeaderMap, SET_COOKIE};
use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};

type Aes128CbcEnc = cbc::Encryptor<aes::Aes128>;

const NETEASE_PRESET_KEY: &[u8; 16] = b"0CoJUm6Qyw8W8jud";
const NETEASE_IV: &[u8; 16] = b"0102030405060708";
const NETEASE_RSA_MOD_HEX: &str = "00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7";
const NETEASE_RSA_EXP: u32 = 0x10001;
const BASE62: &[u8; 62] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

pub(crate) fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

pub(crate) fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

pub(crate) fn md5_hex(input: &str) -> String {
    hex::encode(Md5::digest(input.as_bytes()))
}

pub(crate) fn cookie_value(cookie: &str, name: &str) -> Option<String> {
    cookie.split(';').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k.trim() == name && !v.trim().is_empty()).then(|| v.trim().to_string())
    })
}

pub(crate) fn parse_set_cookies(headers: &HeaderMap, allow: Option<&[&str]>) -> String {
    let mut jar = BTreeMap::new();
    for raw in headers.get_all(SET_COOKIE).iter() {
        let Ok(text) = raw.to_str() else { continue };
        let Some(pair) = text.split(';').next() else {
            continue;
        };
        let Some((k, v)) = pair.split_once('=') else {
            continue;
        };
        let (key, val) = (k.trim(), v.trim());
        if val.is_empty() || allow.is_some_and(|list| !list.contains(&key)) {
            continue;
        }
        jar.insert(key.to_string(), val.to_string());
    }
    jar.into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ")
}

pub(crate) fn merge_cookie_map(base: &str, extra: &[(String, String)]) -> String {
    let mut jar = BTreeMap::new();
    for pair in base.split(';') {
        if let Some((k, v)) = pair.split_once('=') {
            let (k, v) = (k.trim(), v.trim());
            if !k.is_empty() && !v.is_empty() {
                jar.insert(k.to_string(), v.to_string());
            }
        }
    }
    for (k, v) in extra {
        if !k.trim().is_empty() && !v.trim().is_empty() {
            jar.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    jar.into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ")
}

pub(crate) fn netease_weapi(payload: &str) -> Result<[(String, String); 2], String> {
    let mut rng = rand::thread_rng();
    let secret: Vec<u8> = (0..16)
        .map(|_| BASE62[rng.gen_range(0..BASE62.len())])
        .collect();
    let first = aes_cbc_b64(payload.as_bytes(), NETEASE_PRESET_KEY)?;
    let params = aes_cbc_b64(first.as_bytes(), &secret)?;
    let reversed: Vec<u8> = secret.into_iter().rev().collect();
    let enc_sec_key = rsa_encrypt_hex(&reversed)?;
    Ok([("params".into(), params), ("encSecKey".into(), enc_sec_key)])
}

fn aes_cbc_b64(plaintext: &[u8], key: &[u8]) -> Result<String, String> {
    let enc = Aes128CbcEnc::new_from_slices(key, NETEASE_IV)
        .map_err(|e| format!("AES init failed: {e}"))?;
    Ok(BASE64.encode(enc.encrypt_padded_vec_mut::<Pkcs7>(plaintext)))
}

fn rsa_encrypt_hex(input: &[u8]) -> Result<String, String> {
    let modulus = BigUint::parse_bytes(NETEASE_RSA_MOD_HEX.as_bytes(), 16)
        .ok_or_else(|| "invalid RSA modulus".to_string())?;
    let base = BigUint::from_bytes_be(input);
    let exp = BigUint::from(NETEASE_RSA_EXP);
    let encrypted = base.modpow(&exp, &modulus);
    Ok(format!("{:0>256}", encrypted.to_str_radix(16)))
}

pub(crate) fn kugou_md5_sign(params: &BTreeMap<String, String>, body: &str, salt: &str) -> String {
    let mut raw = String::from(salt);
    for (k, v) in params {
        raw.push_str(k);
        raw.push('=');
        raw.push_str(v);
    }
    raw.push_str(body);
    raw.push_str(salt);
    md5_hex(&raw)
}
