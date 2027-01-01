use crate::error::{ServiceError, ServiceResult};
use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use parking_lot::Mutex;
use rand::RngCore;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};

type Aes256CbcEnc = cbc::Encryptor<aes::Aes256>;
type Aes256CbcDec = cbc::Decryptor<aes::Aes256>;

const CREDENTIALS_FILENAME: &str = "credentials.enc";
const KEY_FILENAME: &str = ".cred_key";
const MAGIC: &[u8; 4] = b"HBK1";
const IV_LEN: usize = 16;
const MAC_LEN: usize = 32;
const KEY_LEN: usize = 32;
const KEY_SALT: &[u8] = b"org.hibiki.player.credentials.v1";

static CRED_IO_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

pub fn credential_get(store_dir: &Path, key: &str) -> ServiceResult<Option<String>> {
    let _guard = CRED_IO_LOCK.lock();
    let map = read_credentials_map(store_dir)?;
    Ok(map.get(key).cloned())
}

pub fn credential_set(store_dir: &Path, key: &str, value: &str) -> ServiceResult<bool> {
    let _guard = CRED_IO_LOCK.lock();
    let mut map = read_credentials_map(store_dir).unwrap_or_default();
    map.insert(key.to_string(), value.to_string());
    write_credentials_map(store_dir, &map)?;
    Ok(true)
}

pub fn credential_remove(store_dir: &Path, key: &str) -> ServiceResult<()> {
    let _guard = CRED_IO_LOCK.lock();
    let mut map = match read_credentials_map(store_dir) {
        Ok(m) => m,
        Err(_) => return Ok(()),
    };
    if map.remove(key).is_some() {
        write_credentials_map(store_dir, &map)?;
    }
    Ok(())
}

fn load_or_create_master_key(store_dir: &Path) -> ServiceResult<[u8; KEY_LEN]> {
    std::fs::create_dir_all(store_dir)?;
    let key_path = store_dir.join(KEY_FILENAME);
    if let Ok(bytes) = std::fs::read(&key_path) {
        if bytes.len() == KEY_LEN {
            let mut key = [0u8; KEY_LEN];
            key.copy_from_slice(&bytes);
            return Ok(key);
        }
    }
    let mut key = [0u8; KEY_LEN];
    rand::rngs::OsRng.fill_bytes(&mut key);
    write_private_atomic(&key_path, &key)?;
    Ok(key)
}

fn derive_subkeys(master: &[u8; KEY_LEN]) -> ([u8; 32], [u8; 32]) {
    let mut enc_hasher = Sha256::new();
    enc_hasher.update(KEY_SALT);
    enc_hasher.update(b":enc:");
    enc_hasher.update(master);
    let enc_key: [u8; 32] = enc_hasher.finalize().into();

    let mut mac_hasher = Sha256::new();
    mac_hasher.update(KEY_SALT);
    mac_hasher.update(b":mac:");
    mac_hasher.update(master);
    let mac_key: [u8; 32] = mac_hasher.finalize().into();
    (enc_key, mac_key)
}

fn compute_mac(mac_key: &[u8; 32], iv: &[u8], ciphertext: &[u8]) -> [u8; MAC_LEN] {
    let mut hasher = Sha256::new();
    hasher.update(mac_key);
    hasher.update(MAGIC);
    hasher.update(iv);
    hasher.update(ciphertext);
    hasher.finalize().into()
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn read_credentials_map(store_dir: &Path) -> ServiceResult<BTreeMap<String, String>> {
    let cred_path = store_dir.join(CREDENTIALS_FILENAME);
    let raw = match std::fs::read(&cred_path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(e) => return Err(ServiceError::Io(e)),
    };
    let min_len = MAGIC.len() + IV_LEN + MAC_LEN + 1;
    if raw.len() < min_len || &raw[..4] != MAGIC {
        return Err(ServiceError::Storage("corrupted credentials header".into()));
    }
    let key_path = store_dir.join(KEY_FILENAME);
    let key_bytes = std::fs::read(&key_path)
        .map_err(|e| ServiceError::Storage(format!("missing credential key: {e}")))?;
    if key_bytes.len() != KEY_LEN {
        return Err(ServiceError::Storage(
            "invalid credential key length".into(),
        ));
    }
    let mut master = [0u8; KEY_LEN];
    master.copy_from_slice(&key_bytes);
    let (enc_key, mac_key) = derive_subkeys(&master);

    let iv = &raw[4..4 + IV_LEN];
    let mac_offset = raw.len() - MAC_LEN;
    let ciphertext = &raw[4 + IV_LEN..mac_offset];
    let stored_mac = &raw[mac_offset..];
    let expected_mac = compute_mac(&mac_key, iv, ciphertext);
    if !constant_time_eq(stored_mac, &expected_mac) {
        return Err(ServiceError::Storage(
            "credentials integrity check failed".into(),
        ));
    }

    let dec = Aes256CbcDec::new_from_slices(&enc_key, iv)
        .map_err(|e| ServiceError::Storage(e.to_string()))?;
    let plaintext = dec
        .decrypt_padded_vec_mut::<Pkcs7>(ciphertext)
        .map_err(|e| ServiceError::Storage(format!("credentials decrypt failed: {e}")))?;
    let map: BTreeMap<String, String> = serde_json::from_slice(&plaintext)
        .map_err(|e| ServiceError::Storage(format!("credentials parse failed: {e}")))?;
    Ok(map)
}

fn write_credentials_map(store_dir: &Path, map: &BTreeMap<String, String>) -> ServiceResult<()> {
    let master = load_or_create_master_key(store_dir)?;
    let (enc_key, mac_key) = derive_subkeys(&master);
    let plaintext = serde_json::to_vec(map)?;
    let mut iv = [0u8; IV_LEN];
    rand::rngs::OsRng.fill_bytes(&mut iv);
    let enc = Aes256CbcEnc::new_from_slices(&enc_key, &iv)
        .map_err(|e| ServiceError::Storage(e.to_string()))?;
    let ciphertext = enc.encrypt_padded_vec_mut::<Pkcs7>(&plaintext);
    let mac = compute_mac(&mac_key, &iv, &ciphertext);

    let mut payload = Vec::with_capacity(MAGIC.len() + IV_LEN + ciphertext.len() + MAC_LEN);
    payload.extend_from_slice(MAGIC);
    payload.extend_from_slice(&iv);
    payload.extend_from_slice(&ciphertext);
    payload.extend_from_slice(&mac);
    write_private_atomic(&store_dir.join(CREDENTIALS_FILENAME), &payload)
}

fn write_private_atomic(path: &Path, bytes: &[u8]) -> ServiceResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let tmp = path.with_extension(format!("{}.{}.tmp", std::process::id(), nonce));
    std::fs::write(&tmp, bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_roundtrip_remove_and_reject_tampering() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(credential_get(dir.path(), "server-1").unwrap(), None);

        assert!(credential_set(dir.path(), "server-1", "s3cr3t!").unwrap());
        assert!(credential_set(dir.path(), "bilibili:cookie", "SESSDATA=abc").unwrap());
        assert_eq!(
            credential_get(dir.path(), "server-1").unwrap().as_deref(),
            Some("s3cr3t!")
        );
        assert_eq!(
            credential_get(dir.path(), "bilibili:cookie")
                .unwrap()
                .as_deref(),
            Some("SESSDATA=abc")
        );

        // Ciphertext on disk must not contain plaintext secret.
        let raw = std::fs::read(dir.path().join(CREDENTIALS_FILENAME)).unwrap();
        assert!(!raw.windows(7).any(|w| w == b"s3cr3t!"));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.path().join(CREDENTIALS_FILENAME))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }

        credential_remove(dir.path(), "server-1").unwrap();
        assert_eq!(credential_get(dir.path(), "server-1").unwrap(), None);
        assert_eq!(
            credential_get(dir.path(), "bilibili:cookie")
                .unwrap()
                .as_deref(),
            Some("SESSDATA=abc")
        );

        // Tampering with ciphertext must fail integrity check.
        let mut tampered = std::fs::read(dir.path().join(CREDENTIALS_FILENAME)).unwrap();
        tampered[20] ^= 0xFF;
        std::fs::write(dir.path().join(CREDENTIALS_FILENAME), &tampered).unwrap();
        assert!(credential_get(dir.path(), "bilibili:cookie").is_err());
    }
}
