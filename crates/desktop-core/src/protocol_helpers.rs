use serde_json::{json, Value};

pub(crate) fn sanitize_error_message(raw: &str) -> String {
    let mut sanitized = String::with_capacity(raw.len().min(200));
    let mut rest = raw;
    while let Some(idx) = rest.find("http://").or_else(|| rest.find("https://")) {
        sanitized.push_str(&rest[..idx]);
        sanitized.push_str("[redacted URL]");
        let after = &rest[idx..];
        let end = after
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>'))
            .unwrap_or(after.len());
        rest = &after[end..];
    }
    sanitized.push_str(rest);
    if sanitized.chars().count() > 200 {
        sanitized.chars().take(200).collect()
    } else if sanitized.is_empty() {
        "Audio command failed".to_string()
    } else {
        sanitized
    }
}

pub(crate) fn valid_envelope(request: &Value) -> bool {
    request.as_object().is_some_and(|object| {
        (object.len() == 3 || (object.len() == 4 && object.contains_key("params")))
            && object.contains_key("requestId")
            && object.contains_key("protocolVersion")
            && object.get("method").is_some_and(Value::is_string)
    })
}

pub(crate) fn output_devices() -> Result<Value, (&'static str, &'static str)> {
    let devices = music_audio_engine::platform::list_output_devices().map_err(|error| {
        eprintln!("Output device enumeration failed: {error}");
        ("DEVICE_ERROR", "Output device enumeration failed")
    })?;
    let devices: Vec<Value> = devices
        .into_iter()
        .map(|device| {
            json!({ "id": device.id, "name": device.name, "isDefault": device.is_default })
        })
        .collect();
    Ok(json!({ "method": "listOutputDevices", "devices": devices }))
}
