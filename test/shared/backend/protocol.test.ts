import { describe, expect, it } from 'vitest';

import { backendEventSchema } from '/@/shared/backend/protocol';
import { backendMethods } from '/@/shared/backend/rpc.generated';

describe('native RPC registry', () => {
    it('covers all dispatch paths and excludes retired handshakes', () => {
        expect(backendMethods).toEqual(expect.arrayContaining([
            'health','snapshot','storeOpen','streamingSearch','dlnaDiscover','japaneseLyrics',
            'customThemesGet','customThemesReload','autodiscover',
        ]));
        expect(backendMethods).not.toContain('hello');
        expect(new Set(backendMethods).size).toBe(backendMethods.length);
    });
});

describe('backend push event contract', () => {
    const baseSnapshot = {
        buffering: false,
        duration: 180,
        ended: false,
        error: null,
        instanceId: 'track-1',
        outputLatencyMs: 10,
        paused: false,
        position: 12,
        queueRevision: 1,
        sampleRate: 48000,
        underruns: 0,
    };

    it('accepts audioStateChanged, positionHeartbeat, and mediaRemoteAction frames', () => {
        for (const event of [
            { snapshot: baseSnapshot, type: 'audioStateChanged' },
            { snapshot: baseSnapshot, type: 'positionHeartbeat' },
            { action: { type: 'pause' }, type: 'mediaRemoteAction' },
            { action: { position: 30, type: 'seek' }, type: 'mediaRemoteAction' },
        ]) {
            expect(backendEventSchema.safeParse(event).success).toBe(true);
        }
    });

    it('rejects malformed events and unknown event types', () => {
        for (const invalid of [
            { snapshot: { ...baseSnapshot, duration: -1 }, type: 'audioStateChanged' },
            { action: { type: 'unknown' }, type: 'mediaRemoteAction' },
            { type: 'unknownEvent' },
        ]) {
            expect(backendEventSchema.safeParse(invalid).success).toBe(false);
        }
    });
});
