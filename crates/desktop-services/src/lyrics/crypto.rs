// SPDX-License-Identifier: AGPL-3.0-only
// Ported from src/main/features/core/lyrics/providers/{krc-decode,qrc-decrypt}.ts
// (derived from Folia, AGPL-3.0-only).

use crate::error::{ServiceError, ServiceResult};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use std::io::{Read, Write};

const KRC_KEY: [u8; 16] = [
    64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105,
];
const QRC_KEY: &[u8; 24] = b"!@#)(*$%123ZXC!@!@#)(NHL";

#[rustfmt::skip]
const SBOX: [[u32; 64]; 8] = [
    [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
    [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,15,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
    [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
    [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,10,13,8,9,4,5,11,12,7,2,14],
    [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
    [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
    [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
    [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11],
];

const KEY_RND_SHIFT: [u32; 16] = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
#[rustfmt::skip]
const KEY_PERM_C: [usize; 28] = [
    56,48,40,32,24,16,8,0,57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,
];
#[rustfmt::skip]
const KEY_PERM_D: [usize; 28] = [
    62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,60,52,44,36,28,20,12,4,27,19,11,3,
];
#[rustfmt::skip]
const KEY_COMPRESSION: [usize; 48] = [
    13,16,10,23,0,4,2,27,14,5,20,9,22,18,11,3,25,7,15,6,26,19,12,1,
    40,51,30,36,46,54,29,39,50,44,32,47,43,48,38,55,33,52,45,41,49,35,28,31,
];
#[rustfmt::skip]
const IP_S0: [usize; 32] = [
    57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7,
];
#[rustfmt::skip]
const IP_S1: [usize; 32] = [
    56,48,40,32,24,16,8,0,58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,
];
#[rustfmt::skip]
const P_BOX: [usize; 32] = [
    15,6,19,20,28,11,27,16,0,14,22,25,4,17,30,9,1,7,23,13,31,26,2,8,18,12,29,5,21,10,3,24,
];

#[inline]
fn bitnum(a: &[u8], b: usize, c: u32) -> u32 {
    let index = (b / 32) * 4 + 3 - ((b % 32) / 8);
    let shift = 7 - (b % 8);
    u32::from((a[index] >> shift) & 1) << c
}

#[inline]
fn bitnum_intr(a: u32, b: usize, c: u32) -> u32 {
    ((a >> (31 - b)) & 1) << c
}

#[inline]
fn bitnum_intl(a: u32, b: usize, c: u32) -> u32 {
    ((a << b) & 0x8000_0000) >> c
}

#[inline]
fn sbox_bit(a: u8) -> usize {
    usize::from((a & 32) | ((a & 31) >> 1) | ((a & 1) << 4))
}

fn initial_permutation(input: &[u8; 8]) -> (u32, u32) {
    let mut s0 = 0u32;
    let mut s1 = 0u32;
    for i in 0..32 {
        s0 |= bitnum(input, IP_S0[i], 31 - i as u32);
        s1 |= bitnum(input, IP_S1[i], 31 - i as u32);
    }
    (s0, s1)
}

fn inverse_permutation(s0: u32, s1: u32) -> [u8; 8] {
    let order = [
        (3, 7),
        (2, 6),
        (1, 5),
        (0, 4),
        (7, 3),
        (6, 2),
        (5, 1),
        (4, 0),
    ];
    let mut data = [0u8; 8];
    for (idx, bit) in order {
        data[idx] = (bitnum_intr(s1, bit, 7)
            | bitnum_intr(s0, bit, 6)
            | bitnum_intr(s1, bit + 8, 5)
            | bitnum_intr(s0, bit + 8, 4)
            | bitnum_intr(s1, bit + 16, 3)
            | bitnum_intr(s0, bit + 16, 2)
            | bitnum_intr(s1, bit + 24, 1)
            | bitnum_intr(s0, bit + 24, 0)) as u8;
    }
    data
}

fn feistel(state: u32, key: &[u8; 6]) -> u32 {
    let t1 = bitnum_intl(state, 31, 0)
        | ((state & 0xf000_0000) >> 1)
        | bitnum_intl(state, 4, 5)
        | bitnum_intl(state, 3, 6)
        | ((state & 0x0f00_0000) >> 3)
        | bitnum_intl(state, 8, 11)
        | bitnum_intl(state, 7, 12)
        | ((state & 0x00f0_0000) >> 5)
        | bitnum_intl(state, 12, 17)
        | bitnum_intl(state, 11, 18)
        | ((state & 0x000f_0000) >> 7)
        | bitnum_intl(state, 16, 23);

    let t2 = bitnum_intl(state, 15, 0)
        | ((state & 0x0000_f000) << 15)
        | bitnum_intl(state, 20, 5)
        | bitnum_intl(state, 19, 6)
        | ((state & 0x0000_0f00) << 13)
        | bitnum_intl(state, 24, 11)
        | bitnum_intl(state, 23, 12)
        | ((state & 0x0000_00f0) << 11)
        | bitnum_intl(state, 28, 17)
        | bitnum_intl(state, 27, 18)
        | ((state & 0x0000_000f) << 9)
        | bitnum_intl(state, 0, 23);

    let x = [
        ((t1 >> 24) as u8) ^ key[0],
        ((t1 >> 16) as u8) ^ key[1],
        ((t1 >> 8) as u8) ^ key[2],
        ((t2 >> 24) as u8) ^ key[3],
        ((t2 >> 16) as u8) ^ key[4],
        ((t2 >> 8) as u8) ^ key[5],
    ];

    let out = (SBOX[0][sbox_bit(x[0] >> 2)] << 28)
        | (SBOX[1][sbox_bit(((x[0] & 0x03) << 4) | (x[1] >> 4))] << 24)
        | (SBOX[2][sbox_bit(((x[1] & 0x0f) << 2) | (x[2] >> 6))] << 20)
        | (SBOX[3][sbox_bit(x[2] & 0x3f)] << 16)
        | (SBOX[4][sbox_bit(x[3] >> 2)] << 12)
        | (SBOX[5][sbox_bit(((x[3] & 0x03) << 4) | (x[4] >> 4))] << 8)
        | (SBOX[6][sbox_bit(((x[4] & 0x0f) << 2) | (x[5] >> 6))] << 4)
        | SBOX[7][sbox_bit(x[5] & 0x3f)];

    let mut permuted = 0u32;
    for (pos, &src) in P_BOX.iter().enumerate() {
        permuted |= bitnum_intl(out, src, pos as u32);
    }
    permuted
}

fn des_crypt(input: [u8; 8], schedule: &[[u8; 6]; 16]) -> [u8; 8] {
    let (mut s0, mut s1) = initial_permutation(&input);
    for round in schedule.iter().take(15) {
        let prev = s1;
        s1 = feistel(s1, round) ^ s0;
        s0 = prev;
    }
    s0 ^= feistel(s1, &schedule[15]);
    inverse_permutation(s0, s1)
}

fn key_schedule(key: &[u8], encrypt: bool) -> [[u8; 6]; 16] {
    let mut schedule = [[0u8; 6]; 16];
    let mut c = 0u32;
    let mut d = 0u32;
    for i in 0..28 {
        c |= bitnum(key, KEY_PERM_C[i], 31 - i as u32);
        d |= bitnum(key, KEY_PERM_D[i], 31 - i as u32);
    }
    for (i, &shift) in KEY_RND_SHIFT.iter().enumerate() {
        c = ((c << shift) | (c >> (28 - shift))) & 0xffff_fff0;
        d = ((d << shift) | (d >> (28 - shift))) & 0xffff_fff0;
        let togen = if encrypt { i } else { 15 - i };
        for (j, &bit) in KEY_COMPRESSION.iter().enumerate().take(24) {
            schedule[togen][j / 8] |= bitnum_intr(c, bit, 7 - (j % 8) as u32) as u8;
        }
        for (j, &bit) in KEY_COMPRESSION.iter().enumerate().skip(24) {
            schedule[togen][j / 8] |= bitnum_intr(d, bit - 27, 7 - (j % 8) as u32) as u8;
        }
    }
    schedule
}

fn tripledes_setup(encrypt: bool) -> [[[u8; 6]; 16]; 3] {
    let (k0, k8, k16) = (&QRC_KEY[0..8], &QRC_KEY[8..16], &QRC_KEY[16..24]);
    if encrypt {
        [
            key_schedule(k0, true),
            key_schedule(k8, false),
            key_schedule(k16, true),
        ]
    } else {
        [
            key_schedule(k16, false),
            key_schedule(k8, true),
            key_schedule(k0, false),
        ]
    }
}

fn tripledes_block(mut data: [u8; 8], sched: &[[[u8; 6]; 16]; 3]) -> [u8; 8] {
    for sub in sched {
        data = des_crypt(data, sub);
    }
    data
}

pub fn decrypt_qrc_bytes(encrypted_hex: &str) -> ServiceResult<Vec<u8>> {
    let hex_str = encrypted_hex.trim();
    if hex_str.is_empty() {
        return Err(ServiceError::InvalidRequest(
            "No QRC data to decrypt".into(),
        ));
    }
    let bytes = hex::decode(hex_str)
        .map_err(|_| ServiceError::InvalidRequest("QRC payload is not valid hex".into()))?;
    decrypt_qrc_raw_bytes(&bytes)
}

pub fn decrypt_qrc_raw_bytes(encrypted_bytes: &[u8]) -> ServiceResult<Vec<u8>> {
    if encrypted_bytes.is_empty() {
        return Err(ServiceError::InvalidRequest(
            "No QRC data to decrypt".into(),
        ));
    }
    let sched = tripledes_setup(false);
    let mut out = Vec::with_capacity(encrypted_bytes.len());
    for chunk in encrypted_bytes.chunks(8) {
        let mut padded = [0u8; 8];
        padded[..chunk.len()].copy_from_slice(chunk);
        let dec = tripledes_block(padded, &sched);
        out.extend_from_slice(&dec[..chunk.len()]);
    }
    Ok(out)
}

pub fn inflate_qrc_text(bytes: &[u8]) -> ServiceResult<String> {
    let mut decoder = ZlibDecoder::new(bytes);
    let mut inflated = Vec::new();
    let _ = decoder.read_to_end(&mut inflated);
    if inflated.is_empty() {
        return Err(ServiceError::Other(
            "Failed to inflate QRC zlib payload".into(),
        ));
    }
    String::from_utf8(inflated).map_err(|e| ServiceError::Other(e.to_string()))
}

pub fn qrc_decrypt(encrypted_hex: &str) -> ServiceResult<String> {
    inflate_qrc_text(&decrypt_qrc_bytes(encrypted_hex)?)
}

pub fn qrc_encrypt(text: &str) -> ServiceResult<String> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(text.as_bytes())?;
    let mut compressed = encoder.finish()?;
    let pad = (8 - (compressed.len() % 8)) % 8;
    compressed.resize(compressed.len() + pad, 0);
    let sched = tripledes_setup(true);
    let mut encrypted = Vec::with_capacity(compressed.len());
    for &block in compressed.as_chunks::<8>().0 {
        encrypted.extend_from_slice(&tripledes_block(block, &sched));
    }
    Ok(hex::encode(encrypted))
}

pub fn krc_decode(base64_content: &str) -> ServiceResult<String> {
    let bytes = BASE64
        .decode(base64_content.trim())
        .map_err(|e| ServiceError::InvalidRequest(e.to_string()))?;
    if bytes.len() < 4 || &bytes[0..4] != b"krc1" {
        return Err(ServiceError::InvalidRequest("Unexpected KRC header".into()));
    }
    let xored: Vec<u8> = bytes[4..]
        .iter()
        .enumerate()
        .map(|(i, &b)| b ^ KRC_KEY[i % KRC_KEY.len()])
        .collect();
    let mut decoder = ZlibDecoder::new(xored.as_slice());
    let mut inflated = Vec::new();
    decoder.read_to_end(&mut inflated)?;
    String::from_utf8(inflated).map_err(|e| ServiceError::Other(e.to_string()))
}

pub fn krc_encode(text: &str) -> ServiceResult<String> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(text.as_bytes())?;
    let compressed = encoder.finish()?;
    let mut out = Vec::with_capacity(4 + compressed.len());
    out.extend_from_slice(b"krc1");
    for (i, b) in compressed.into_iter().enumerate() {
        out.push(b ^ KRC_KEY[i % KRC_KEY.len()]);
    }
    Ok(BASE64.encode(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn qrc_encrypt_decrypt_roundtrip_utf8() {
        let sample = "[0,5000](0,2500)你好(2500,2500)世界\n[5000,3000](5000,3000)テスト";
        let hex_payload = qrc_encrypt(sample).unwrap();
        assert_eq!(qrc_decrypt(&hex_payload).unwrap(), sample);
    }

    #[test]
    fn krc_encode_decode_roundtrip_and_header_check() {
        let sample = "[0,5000]<0,2500>Hello <2500,2500>world";
        let encoded = krc_encode(sample).unwrap();
        assert_eq!(krc_decode(&encoded).unwrap(), sample);
        assert!(krc_decode(&BASE64.encode(b"bad1xxxx")).is_err());
    }
}
