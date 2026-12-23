const VISUALIZER_PACKET_HEADER_BYTES: usize = 12;
const STEREO_FRAME_BYTES: usize = 4;

pub fn encode_visualizer_packet(
    generation: u64,
    sample_rate: u32,
    pcm_bytes: &[u8],
) -> Option<Vec<u8>> {
    if pcm_bytes.len() < STEREO_FRAME_BYTES || !pcm_bytes.len().is_multiple_of(STEREO_FRAME_BYTES) {
        return None;
    }
    let mut packet = Vec::with_capacity(VISUALIZER_PACKET_HEADER_BYTES + pcm_bytes.len());
    packet.extend_from_slice(&(generation as u32).to_le_bytes());
    packet.extend_from_slice(&sample_rate.to_le_bytes());
    packet.extend_from_slice(&(pcm_bytes.len() as u32).to_le_bytes());
    packet.extend_from_slice(pcm_bytes);
    Some(packet)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_exact_twelve_byte_header_and_pcm_payload() {
        let pcm = [1u8, 2, 3, 4, 5, 6, 7, 8];
        let packet = encode_visualizer_packet(7, 48_000, &pcm).expect("valid packet");
        assert_eq!(packet.len(), 12 + 8);
        assert_eq!(u32::from_le_bytes(packet[0..4].try_into().unwrap()), 7);
        assert_eq!(u32::from_le_bytes(packet[4..8].try_into().unwrap()), 48_000);
        assert_eq!(u32::from_le_bytes(packet[8..12].try_into().unwrap()), 8);
        assert_eq!(&packet[12..], &pcm);

        assert!(encode_visualizer_packet(1, 48_000, &[1, 2]).is_none());
        assert!(encode_visualizer_packet(1, 48_000, &[1, 2, 3, 4, 5]).is_none());
    }
}
