use crate::model::DlnaDevice;
use crate::soap::{get_rincon_id, get_zone_group_state};
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

#[derive(Clone, Debug)]
pub struct ZoneGroup {
    pub coordinator: String,
    pub member_uuids: Vec<String>,
    pub pair_uuids: HashSet<String>,
}

pub fn parse_zone_groups(xml: &str) -> Vec<ZoneGroup> {
    static GROUP_RE: OnceLock<Regex> = OnceLock::new();
    static MEMBER_RE: OnceLock<Regex> = OnceLock::new();
    let group_re = GROUP_RE
        .get_or_init(|| Regex::new(r#"(?s)<ZoneGroup\s+([^>]*)>(.*?)</ZoneGroup>"#).expect("zg"));
    let member_re =
        MEMBER_RE.get_or_init(|| Regex::new(r#"<ZoneGroupMember\s+([^>]*)/?>"#).expect("zgm"));

    let mut groups = Vec::new();
    for gcap in group_re.captures_iter(xml) {
        let gattrs = &gcap[1];
        let body = &gcap[2];
        let coordinator = attr(gattrs, "Coordinator").unwrap_or_default();
        if coordinator.is_empty() {
            continue;
        }
        let mut member_uuids = Vec::new();
        let mut pair_uuids = HashSet::new();
        let mut invisible = HashSet::new();
        for mcap in member_re.captures_iter(body) {
            let mattrs = &mcap[1];
            let Some(uuid) = attr(mattrs, "UUID") else {
                continue;
            };
            if attr(mattrs, "Invisible").as_deref() == Some("1") {
                invisible.insert(uuid.clone());
                continue;
            }
            if attr(mattrs, "ChannelMapSet")
                .is_some_and(|s| s.contains("LF,LF") && s.contains("RF,RF"))
            {
                pair_uuids.insert(uuid.clone());
            }
            member_uuids.push(uuid);
        }
        if !member_uuids.is_empty() {
            groups.push(ZoneGroup {
                coordinator,
                member_uuids,
                pair_uuids,
            });
        }
    }
    groups
}

fn attr(attrs: &str, name: &str) -> Option<String> {
    let needle = format!(r#"{name}=""#);
    let start = attrs.find(&needle)? + needle.len();
    let end = attrs[start..].find('"')? + start;
    Some(attrs[start..end].to_string())
}

pub async fn enrich_devices_with_topology(
    client: &reqwest::Client,
    devices: Vec<DlnaDevice>,
) -> Vec<DlnaDevice> {
    let mut xml = String::new();
    for dev in &devices {
        if get_rincon_id(dev).starts_with("RINCON_") {
            if let Ok(found) = get_zone_group_state(client, dev).await {
                if !found.is_empty() {
                    xml = found;
                    break;
                }
            }
        }
    }
    if xml.is_empty() {
        return devices;
    }
    consolidate_devices(&devices, &parse_zone_groups(&xml))
}

pub fn consolidate_devices(devices: &[DlnaDevice], groups: &[ZoneGroup]) -> Vec<DlnaDevice> {
    let by_rincon: HashMap<String, DlnaDevice> = devices
        .iter()
        .map(|d| (get_rincon_id(d), d.clone()))
        .collect();
    let mut coord_map: HashMap<String, String> = HashMap::new();
    let mut pair_set: HashSet<String> = HashSet::new();
    let mut members_by_coord: HashMap<String, Vec<DlnaDevice>> = HashMap::new();

    for group in groups {
        for uuid in &group.member_uuids {
            coord_map.insert(uuid.clone(), group.coordinator.clone());
            if let Some(dev) = by_rincon.get(uuid) {
                members_by_coord
                    .entry(group.coordinator.clone())
                    .or_default()
                    .push(dev.clone());
            }
        }
        for p in &group.pair_uuids {
            pair_set.insert(p.clone());
        }
    }

    devices
        .iter()
        .cloned()
        .map(|mut dev| {
            let rid = get_rincon_id(&dev);
            if let Some(coord) = coord_map.get(&rid) {
                dev.group_coordinator_id = Some(format!("uuid:{coord}"));
                if coord == &rid {
                    if let Some(members) = members_by_coord.get(coord) {
                        if members.len() > 1 {
                            dev.group_members = Some(members.clone());
                        }
                    }
                }
            }
            if pair_set.contains(&rid) {
                dev.is_pair = Some(true);
            }
            dev
        })
        .collect()
}
