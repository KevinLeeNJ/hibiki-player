use super::CachedCoverEntry;
use std::collections::{BTreeMap, HashMap};

#[derive(Default)]
pub(super) struct MemoryLru {
    tick: u64,
    bytes: usize,
    entries: HashMap<String, (u64, CachedCoverEntry)>,
    order: BTreeMap<u64, String>,
}

impl MemoryLru {
    pub(super) fn get(&mut self, key: &str) -> Option<CachedCoverEntry> {
        let (old_tick, entry) = self.entries.get_mut(key)?;
        self.order.remove(old_tick);
        self.tick += 1;
        *old_tick = self.tick;
        self.order.insert(self.tick, key.to_string());
        Some(entry.clone())
    }

    pub(super) fn insert(
        &mut self,
        key: String,
        entry: CachedCoverEntry,
        max_entries: usize,
        max_bytes: usize,
    ) {
        let size = entry.bytes.len();
        if size > max_bytes {
            return;
        }
        if let Some((old_tick, old_entry)) = self.entries.remove(&key) {
            self.order.remove(&old_tick);
            self.bytes = self.bytes.saturating_sub(old_entry.bytes.len());
        }
        while !self.entries.is_empty()
            && (self.entries.len() >= max_entries || self.bytes + size > max_bytes)
        {
            let Some((&oldest_tick, _)) = self.order.iter().next() else {
                break;
            };
            if let Some(old_key) = self.order.remove(&oldest_tick) {
                if let Some((_, old_entry)) = self.entries.remove(&old_key) {
                    self.bytes = self.bytes.saturating_sub(old_entry.bytes.len());
                }
            }
        }
        self.tick += 1;
        self.order.insert(self.tick, key.clone());
        self.entries.insert(key, (self.tick, entry));
        self.bytes += size;
    }

    pub(super) fn clear(&mut self) {
        self.entries.clear();
        self.order.clear();
        self.bytes = 0;
    }

    pub(super) fn remove_by_prefixes(&mut self, prefixes: &[String]) {
        if prefixes.is_empty() {
            return;
        }
        let to_remove: Vec<String> = self
            .entries
            .keys()
            .filter(|key| {
                prefixes
                    .iter()
                    .any(|p| !p.is_empty() && key.starts_with(p.as_str()))
            })
            .cloned()
            .collect();
        for key in to_remove {
            if let Some((tick, entry)) = self.entries.remove(&key) {
                self.order.remove(&tick);
                self.bytes = self.bytes.saturating_sub(entry.bytes.len());
            }
        }
    }
}
