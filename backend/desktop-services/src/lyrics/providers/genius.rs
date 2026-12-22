use crate::lyrics::matching::order_search_results;
use crate::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricSearchQuery, LyricSource, ProviderLyricsResult,
};
use crate::lyrics::parsers::parse_lrc;
use crate::lyrics::providers::{build_provider_result, BuildResultArgs};
use scraper::{Html, Selector};
use serde_json::Value;
use std::time::Duration;
use url::Url;

const SEARCH_URL: &str = "https://genius.com/api/search/song";
const TIMEOUT: Duration = Duration::from_secs(8);
const MAX_BYTES: usize = 5 * 1024 * 1024;

pub fn is_valid_genius_lyrics_url(raw_url: &str) -> bool {
    let Ok(parsed) = Url::parse(raw_url) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    matches!(parsed.host_str(), Some(h) if h == "genius.com" || h.ends_with(".genius.com"))
}

pub fn extract_genius_lyrics_from_html(html: &str) -> String {
    let normalized = html
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("<br>", "\n");
    let doc = Html::parse_document(&normalized);
    if let Ok(sel) = Selector::parse("div.lyrics") {
        let mut iter = doc.select(&sel);
        if let Some(el) = iter.next() {
            return el.text().collect::<String>().trim().to_string();
        }
    }
    let Ok(container_sel) = Selector::parse(r#"div[data-lyrics-container="true"]"#) else {
        return String::new();
    };
    let mut parts = Vec::new();
    for container in doc.select(&container_sel) {
        let mut buf = String::new();
        collect_non_excluded_text(container, &mut buf);
        parts.push(buf);
    }
    parts.join("\n")
}

fn collect_non_excluded_text(node: scraper::ElementRef<'_>, out: &mut String) {
    if node.value().attr("data-exclude-from-selection") == Some("true") {
        return;
    }
    for child in node.children() {
        if let Some(text) = child.value().as_text() {
            out.push_str(text);
        } else if let Some(el) = scraper::ElementRef::wrap(child) {
            collect_non_excluded_text(el, out);
        }
    }
}

pub async fn search(
    client: &reqwest::Client,
    params: &LyricSearchQuery,
) -> Option<Vec<InternetProviderLyricSearchResponse>> {
    let query = format!(
        "{} {}",
        params.artist.as_deref().unwrap_or(""),
        params.name.as_deref().unwrap_or("")
    );
    if query.trim().is_empty() {
        return None;
    }
    let data = client
        .get(SEARCH_URL)
        .timeout(TIMEOUT)
        .query(&[("per_page", "5"), ("q", query.as_str())])
        .send()
        .await
        .ok()?
        .json::<Value>()
        .await
        .ok()?;

    let hits = data.pointer("/response/sections/0/hits")?.as_array()?;
    let results: Vec<InternetProviderLyricSearchResponse> = hits
        .iter()
        .filter_map(|hit| {
            let song = hit.get("result")?;
            Some(InternetProviderLyricSearchResponse {
                artist: song.get("artist_names")?.as_str()?.to_string(),
                duration: None,
                id: song.get("url")?.as_str()?.to_string(),
                is_sync: None,
                name: song.get("full_title")?.as_str()?.to_string(),
                score: None,
                source: LyricSource::Genius,
            })
        })
        .collect();
    Some(order_search_results(params, &results))
}

pub async fn fetch(client: &reqwest::Client, remote_url: &str) -> Option<ProviderLyricsResult> {
    if !is_valid_genius_lyrics_url(remote_url) {
        return None;
    }
    let resp = client.get(remote_url).timeout(TIMEOUT).send().await.ok()?;
    let body = resp.bytes().await.ok()?;
    if body.len() > MAX_BYTES {
        return None;
    }
    let html = String::from_utf8_lossy(&body);
    let raw_text = extract_genius_lyrics_from_html(&html);
    if raw_text.is_empty() {
        return None;
    }
    Some(build_provider_result(BuildResultArgs {
        artist: String::new(),
        match_confidence: None,
        name: String::new(),
        offset_ms: None,
        parsed: parse_lrc(&raw_text, None, None),
        raw_text,
        remote_id: remote_url.to_string(),
        source: LyricSource::Genius,
        source_format: "lrc",
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_genius_urls_and_extracts_containers() {
        assert!(is_valid_genius_lyrics_url(
            "https://genius.com/Artist-song-lyrics"
        ));
        assert!(is_valid_genius_lyrics_url("https://sub.genius.com/page"));
        assert!(!is_valid_genius_lyrics_url("http://genius.com/insecure"));
        assert!(!is_valid_genius_lyrics_url("https://evil.com/genius.com"));

        let html = r#"<div data-lyrics-container="true"><span data-exclude-from-selection="true">Header</span>Line 1<br/>Line 2</div>"#;
        assert_eq!(extract_genius_lyrics_from_html(html), "Line 1\nLine 2");
    }
}
