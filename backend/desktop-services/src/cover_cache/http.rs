use super::disk::{normalize_image_content_type, sniff_image_content_type};
use super::CachedCoverEntry;
use crate::error::{ServiceError, ServiceResult};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::IpAddr;

const MAX_SINGLE_FILE_BYTES: usize = 16 * 1024 * 1024;
const MAX_PLACEHOLDER_CHECK_BYTES: usize = 16_384;
const KNOWN_PLACEHOLDER_SHA256: &[&str] = &[
    // QQ Music 300x300 green-shirt mic default artist webp
    "56380f5f950be32101ddb1e0abc8deee77ca6f45b7fad47a4a8c2a918f4fd274",
    // QQ Music 500x500 green-shirt mic default artist webp
    "06dde3c3495fc12f6e59c9a4a488cc3a08ab5c97f31943a5e8577c18bce44d24",
    // NetEase 240x240 gray silhouette default artist jpg
    "ff506a106d59340ae5d6639c6832f2e14eb06826cd443731d24d12a2f84504a8",
    // NetEase 500x500 gray silhouette default artist jpg
    "d3ee54729282470de2f3126bee7c850119d9bca4931eabf22ca3889d186c6397",
];
const ALLOWED_AUTH_HEADERS: &[&str] = &[
    "authorization",
    "x-emby-authorization",
    "x-mediabrowser-token",
];

pub(super) enum UpstreamOutcome {
    NotModified {
        etag: Option<String>,
        last_modified: Option<String>,
    },
    Ok {
        entry: CachedCoverEntry,
        etag: Option<String>,
        last_modified: Option<String>,
    },
}

pub(super) struct ConditionalHeaders<'a> {
    pub etag: Option<&'a str>,
    pub last_modified: Option<&'a str>,
}

pub(super) fn sanitize_auth_headers(
    headers: Option<&HashMap<String, String>>,
) -> Vec<(String, String)> {
    let Some(map) = headers else {
        return Vec::new();
    };
    map.iter()
        .filter(|(k, v)| {
            let lower = k.trim().to_ascii_lowercase();
            ALLOWED_AUTH_HEADERS.contains(&lower.as_str()) && !v.trim().is_empty()
        })
        .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
        .collect()
}

pub(super) async fn send_cover_get(
    client: &reqwest::Client,
    target_url: &str,
    auth_headers: &[(String, String)],
    cond: Option<ConditionalHeaders<'_>>,
) -> Result<reqwest::Response, reqwest::Error> {
    let mut req = client.get(target_url).header(
        reqwest::header::ACCEPT,
        "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
    );
    for (k, v) in auth_headers {
        req = req.header(k.as_str(), v.as_str());
    }
    if let Some(c) = cond {
        if let Some(etag) = c.etag.filter(|s| !s.is_empty()) {
            req = req.header(reqwest::header::IF_NONE_MATCH, etag);
        }
        if let Some(lm) = c.last_modified.filter(|s| !s.is_empty()) {
            req = req.header(reqwest::header::IF_MODIFIED_SINCE, lm);
        }
    }
    if let Ok(parsed) = url::Url::parse(target_url) {
        if let Some(host) = parsed.host_str() {
            if let Some(referer) = referer_for_cover_host(host) {
                req = req.header(reqwest::header::REFERER, referer).header(
                    reqwest::header::USER_AGENT,
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
                );
            }
        }
    }
    req.send().await
}

pub(super) fn is_known_placeholder_bytes(target_url: &str, body: &[u8]) -> bool {
    if body.len() > MAX_PLACEHOLDER_CHECK_BYTES {
        return false;
    }
    let is_cdn = url::Url::parse(target_url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .is_some_and(|h| {
            h == "music.126.net"
                || h.ends_with(".music.126.net")
                || h == "y.gtimg.cn"
                || h.ends_with(".y.gtimg.cn")
        });
    if !is_cdn {
        return false;
    }
    let digest = hex::encode(Sha256::digest(body));
    KNOWN_PLACEHOLDER_SHA256.contains(&digest.as_str())
}

pub(super) async fn parse_upstream_response(
    target_url: &str,
    response: reqwest::Response,
) -> ServiceResult<UpstreamOutcome> {
    let status = response.status().as_u16();
    let etag = response
        .headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let last_modified = response
        .headers()
        .get(reqwest::header::LAST_MODIFIED)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if status == 304 {
        return Ok(UpstreamOutcome::NotModified {
            etag,
            last_modified,
        });
    }
    if status != 200 {
        return Err(ServiceError::UpstreamStatus {
            status,
            message: format!("Upstream status {status}"),
        });
    }
    let header_ct = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(normalize_image_content_type);
    if response
        .content_length()
        .is_some_and(|len| len as usize > MAX_SINGLE_FILE_BYTES)
    {
        return Err(ServiceError::UpstreamStatus {
            status: 502,
            message: "Cover art exceeds size limit".into(),
        });
    }
    let body = response
        .bytes()
        .await
        .map_err(|e| ServiceError::UpstreamStatus {
            status: 502,
            message: e.to_string(),
        })?;
    if body.len() > MAX_SINGLE_FILE_BYTES {
        return Err(ServiceError::UpstreamStatus {
            status: 502,
            message: "Cover art exceeds size limit".into(),
        });
    }
    let Some(content_type) =
        header_ct.or_else(|| sniff_image_content_type(&body).map(str::to_string))
    else {
        return Err(ServiceError::UpstreamStatus {
            status: 502,
            message: "Upstream response is not an image".into(),
        });
    };
    if is_known_placeholder_bytes(target_url, &body) {
        return Err(ServiceError::UpstreamStatus {
            status: 404,
            message: "Upstream placeholder image".into(),
        });
    }
    Ok(UpstreamOutcome::Ok {
        entry: CachedCoverEntry {
            bytes: body.to_vec(),
            content_type,
        },
        etag,
        last_modified,
    })
}

pub(super) fn is_immutable_cover_key(cache_key: &str, target_url: &str) -> bool {
    cache_key.contains("&_=") || target_url.contains("tag=") || target_url.contains("&_=")
}

pub(super) fn revalidate_interval_ms(target_url: &str) -> i64 {
    let is_external = url::Url::parse(target_url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .is_some_and(|h| {
            h.contains("music.126.net")
                || h.contains("y.gtimg.cn")
                || h.contains("y.qq.com")
                || h.contains("kuwo.cn")
                || h.contains("kugou.com")
                || h.contains("migu.cn")
                || h.contains("hdslb.com")
                || h.contains("coverartarchive.org")
                || h.contains("archive.org")
                || h.contains("fastly.net")
                || h.contains("spotifycdn.com")
                || h.contains("scdn.co")
                || h.contains("fanart.tv")
                || h.contains("theaudiodb.com")
                || h.contains("dzcdn.net")
                || h.contains("deezer.com")
                || h.contains("mzstatic.com")
                || h.contains("discogs.com")
                || h.contains("wikimedia.org")
                || h.contains("tidal.com")
        });
    if is_external {
        30 * 24 * 60 * 60 * 1000
    } else {
        7 * 24 * 60 * 60 * 1000
    }
}

fn referer_for_cover_host(host: &str) -> Option<&'static str> {
    let lower = host.to_ascii_lowercase();
    if lower == "hdslb.com" || lower.ends_with(".hdslb.com") {
        Some("https://www.bilibili.com/")
    } else if lower == "music.126.net" || lower.ends_with(".music.126.net") {
        Some("https://music.163.com/")
    } else if lower == "y.gtimg.cn" || lower == "y.qq.com" || lower.ends_with(".y.qq.com") {
        Some("https://y.qq.com/")
    } else {
        None
    }
}

pub fn should_bypass_proxy(target_url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(target_url) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let stripped = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = stripped.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => {
                let o = v4.octets();
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || (o[0] == 100 && (o[1] & 0b1100_0000) == 64)
            }
            IpAddr::V6(v6) => {
                v6.is_loopback()
                    || (v6.segments()[0] & 0xfe00) == 0xfc00
                    || (v6.segments()[0] & 0xffc0) == 0xfe80
            }
        };
    }
    let lower = stripped.to_ascii_lowercase();
    lower == "localhost"
        || !lower.contains('.')
        || lower.ends_with(".local")
        || lower.ends_with(".localhost")
        || lower.ends_with(".lan")
        || lower.ends_with(".internal")
        || lower.ends_with(".home")
}
