import { describe, expect, it } from 'vitest';

import {
    decodeVisualizerPacket,
    encodeVisualizerPacket,
    VISUALIZER_PACKET_HEADER_BYTES,
} from '/@/shared/backend/visualizer-packet';

describe('visualizer binary packet codec', () => {
    it('encodes and decodes stereo Int16LE PCM packets without loss', () => {
        const pcm = new Int16Array([-32768, 16384, 0, 32767]);
        const bytes = new Uint8Array(pcm.buffer);
        const packet = encodeVisualizerPacket(42, 48000, bytes);

        expect(packet.byteLength).toBe(VISUALIZER_PACKET_HEADER_BYTES + bytes.byteLength);

        const decoded = decodeVisualizerPacket(packet);
        expect(decoded.generation).toBe(42);
        expect(decoded.sampleRate).toBe(48000);
        expect(Array.from(decoded.pcm)).toEqual([-32768, 16384, 0, 32767]);
    });

    it('rejects malformed or truncated packets', () => {
        expect(() => encodeVisualizerPacket(1, 48000, new Uint8Array(3))).toThrow(
            'Invalid stereo PCM payload length',
        );
        expect(() => decodeVisualizerPacket(new ArrayBuffer(8))).toThrow(
            'Truncated visualizer packet',
        );

        const badRate = encodeVisualizerPacket(1, 48000, new Uint8Array(4));
        new DataView(badRate).setUint32(4, 100, true);
        expect(() => decodeVisualizerPacket(badRate)).toThrow('Invalid visualizer sample rate');
    });
});
