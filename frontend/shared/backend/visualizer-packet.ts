export const VISUALIZER_PACKET_HEADER_BYTES = 12;
const STEREO_FRAME_BYTES = 4;
const MIN_SAMPLE_RATE = 8000;
const MAX_SAMPLE_RATE = 384000;

export interface DecodedVisualizerPacket {
    generation: number;
    pcm: Int16Array;
    sampleRate: number;
}

export function decodeVisualizerPacket(
    data: ArrayBuffer | ArrayBufferView,
): DecodedVisualizerPacket {
    const bytes =
        data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (bytes.byteLength < VISUALIZER_PACKET_HEADER_BYTES + STEREO_FRAME_BYTES) {
        throw new Error('Truncated visualizer packet');
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const generation = view.getUint32(0, true);
    const sampleRate = view.getUint32(4, true);
    const pcmByteLength = view.getUint32(8, true);
    if (sampleRate < MIN_SAMPLE_RATE || sampleRate > MAX_SAMPLE_RATE) {
        throw new Error('Invalid visualizer sample rate');
    }
    if (
        pcmByteLength < STEREO_FRAME_BYTES ||
        pcmByteLength % STEREO_FRAME_BYTES !== 0 ||
        VISUALIZER_PACKET_HEADER_BYTES + pcmByteLength !== bytes.byteLength
    ) {
        throw new Error('Invalid visualizer PCM packet length');
    }
    // Ensure 2-byte alignment for Int16Array view (true for standalone ArrayBuffer).
    const pcmOffset = bytes.byteOffset + VISUALIZER_PACKET_HEADER_BYTES;
    const pcm =
        pcmOffset % 2 === 0
            ? new Int16Array(bytes.buffer, pcmOffset, pcmByteLength / 2)
            : new Int16Array(
                  bytes.slice(
                      VISUALIZER_PACKET_HEADER_BYTES,
                      VISUALIZER_PACKET_HEADER_BYTES + pcmByteLength,
                  ).buffer,
              );
    return { generation, pcm, sampleRate };
}

export function encodeVisualizerPacket(
    generation: number,
    sampleRate: number,
    pcmBytes: Uint8Array,
): ArrayBuffer {
    if (
        pcmBytes.byteLength < STEREO_FRAME_BYTES ||
        pcmBytes.byteLength % STEREO_FRAME_BYTES !== 0
    ) {
        throw new Error('Invalid stereo PCM payload length');
    }
    const buffer = new ArrayBuffer(VISUALIZER_PACKET_HEADER_BYTES + pcmBytes.byteLength);
    const view = new DataView(buffer);
    view.setUint32(0, generation >>> 0, true);
    view.setUint32(4, sampleRate >>> 0, true);
    view.setUint32(8, pcmBytes.byteLength >>> 0, true);
    new Uint8Array(buffer, VISUALIZER_PACKET_HEADER_BYTES).set(pcmBytes);
    return buffer;
}
