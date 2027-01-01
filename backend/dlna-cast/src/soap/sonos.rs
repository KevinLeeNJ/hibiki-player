use super::didl::{get_device_properties_url, get_rincon_id, get_topology_control_url};
use super::{
    soap_request, tag_value, AVT_SERVICE, COMMAND_TIMEOUT, DP_SERVICE, RC_SERVICE, TOPOLOGY_SERVICE,
};
use crate::model::DlnaDevice;
use crate::ssdp::decode_xml_entities;

pub async fn join_group(
    client: &reqwest::Client,
    member: &DlnaDevice,
    coordinator: &DlnaDevice,
) -> Result<(), String> {
    let rincon = get_rincon_id(coordinator);
    let body = format!("<InstanceID>0</InstanceID><CurrentURI>x-rincon:{rincon}</CurrentURI><CurrentURIMetaData></CurrentURIMetaData>");
    soap_request(
        client,
        &member.control_url,
        AVT_SERVICE,
        "SetAVTransportURI",
        &body,
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn become_standalone(
    client: &reqwest::Client,
    device: &DlnaDevice,
) -> Result<(), String> {
    soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "BecomeCoordinatorOfStandaloneGroup",
        "<InstanceID>0</InstanceID>",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn get_zone_group_state(
    client: &reqwest::Client,
    device: &DlnaDevice,
) -> Result<String, String> {
    let url = get_topology_control_url(device).ok_or_else(|| "Invalid location URL".to_string())?;
    let xml = soap_request(
        client,
        &url,
        TOPOLOGY_SERVICE,
        "GetZoneGroupState",
        "",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(tag_value(&xml, "ZoneGroupState").map_or_else(String::new, |v| decode_xml_entities(&v)))
}

pub async fn get_bass(client: &reqwest::Client, device: &DlnaDevice) -> Result<i32, String> {
    let xml = soap_request(
        client,
        &device.rendering_control_url,
        RC_SERVICE,
        "GetBass",
        "<InstanceID>0</InstanceID>",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(tag_value(&xml, "CurrentBass")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0))
}

pub async fn set_bass(
    client: &reqwest::Client,
    device: &DlnaDevice,
    val: i32,
) -> Result<(), String> {
    soap_request(
        client,
        &device.rendering_control_url,
        RC_SERVICE,
        "SetBass",
        &format!("<InstanceID>0</InstanceID><DesiredBass>{val}</DesiredBass>"),
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn get_treble(client: &reqwest::Client, device: &DlnaDevice) -> Result<i32, String> {
    let xml = soap_request(
        client,
        &device.rendering_control_url,
        RC_SERVICE,
        "GetTreble",
        "<InstanceID>0</InstanceID>",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(tag_value(&xml, "CurrentTreble")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0))
}

pub async fn set_treble(
    client: &reqwest::Client,
    device: &DlnaDevice,
    val: i32,
) -> Result<(), String> {
    soap_request(
        client,
        &device.rendering_control_url,
        RC_SERVICE,
        "SetTreble",
        &format!("<InstanceID>0</InstanceID><DesiredTreble>{val}</DesiredTreble>"),
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn get_loudness(client: &reqwest::Client, device: &DlnaDevice) -> Result<bool, String> {
    let xml = soap_request(
        client,
        &device.rendering_control_url,
        RC_SERVICE,
        "GetLoudness",
        "<InstanceID>0</InstanceID><Channel>Master</Channel>",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(tag_value(&xml, "CurrentLoudness")
        .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true")))
}

pub async fn set_loudness(
    client: &reqwest::Client,
    device: &DlnaDevice,
    val: bool,
) -> Result<(), String> {
    let flag = if val { "1" } else { "0" };
    soap_request(
        client,
        &device.rendering_control_url,
        RC_SERVICE,
        "SetLoudness",
        &format!(
            "<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredLoudness>{flag}</DesiredLoudness>"
        ),
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn get_crossfade(client: &reqwest::Client, device: &DlnaDevice) -> Result<bool, String> {
    let xml = soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "GetCrossfadeMode",
        "<InstanceID>0</InstanceID>",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(
        tag_value(&xml, "CrossfadeMode")
            .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true")),
    )
}

pub async fn set_crossfade(
    client: &reqwest::Client,
    device: &DlnaDevice,
    val: bool,
) -> Result<(), String> {
    let flag = if val { "1" } else { "0" };
    soap_request(
        client,
        &device.control_url,
        AVT_SERVICE,
        "SetCrossfadeMode",
        &format!("<InstanceID>0</InstanceID><CrossfadeMode>{flag}</CrossfadeMode>"),
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn get_led_state(client: &reqwest::Client, device: &DlnaDevice) -> Result<bool, String> {
    let xml = soap_request(
        client,
        &get_device_properties_url(device),
        DP_SERVICE,
        "GetLEDState",
        "",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(tag_value(&xml, "CurrentLEDState").is_some_and(|v| v.eq_ignore_ascii_case("on")))
}

pub async fn set_led_state(
    client: &reqwest::Client,
    device: &DlnaDevice,
    on: bool,
) -> Result<(), String> {
    let state = if on { "On" } else { "Off" };
    soap_request(
        client,
        &get_device_properties_url(device),
        DP_SERVICE,
        "SetLEDState",
        &format!("<DesiredLEDState>{state}</DesiredLEDState>"),
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}

pub async fn get_button_lock(
    client: &reqwest::Client,
    device: &DlnaDevice,
) -> Result<bool, String> {
    let xml = soap_request(
        client,
        &get_device_properties_url(device),
        DP_SERVICE,
        "GetButtonLockState",
        "",
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(tag_value(&xml, "CurrentButtonLockState").is_none_or(|v| v.eq_ignore_ascii_case("off")))
}

pub async fn set_button_lock(
    client: &reqwest::Client,
    device: &DlnaDevice,
    touch_enabled: bool,
) -> Result<(), String> {
    let state = if touch_enabled { "Off" } else { "On" };
    soap_request(
        client,
        &get_device_properties_url(device),
        DP_SERVICE,
        "SetButtonLockState",
        &format!("<DesiredButtonLockState>{state}</DesiredButtonLockState>"),
        COMMAND_TIMEOUT,
    )
    .await?;
    Ok(())
}
