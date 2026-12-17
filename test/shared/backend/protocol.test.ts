import { describe, expect, it } from 'vitest';

import { BACKEND_PROTOCOL_VERSION } from '/@/shared/backend/constants';
import { backendEventFrameSchema, backendResponseSchema } from '/@/shared/backend/protocol';

describe('backend response contract', () => {
    const response = {
        protocolVersion: BACKEND_PROTOCOL_VERSION,
        requestId: 'request',
        result: { method: 'health', uptimeMs: 1 },
        sessionId: 'session',
    };

    it('requires a single result or error with the supported protocol version', () => {
        expect(backendResponseSchema.safeParse(response).success).toBe(true);
        for (const invalid of [
            { ...response, protocolVersion: BACKEND_PROTOCOL_VERSION - 1 },
            { ...response, sessionId: '' },
            { ...response, error: { code: 'ERROR', message: 'error' } },
            { ...response, result: { method: 'health', uptimeMs: -1 } },
            { ...response, result: { method: 'play' } },
        ]) {
            expect(backendResponseSchema.safeParse(invalid).success).toBe(false);
        }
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
            expect(
                backendEventFrameSchema.safeParse({
                    event,
                    protocolVersion: BACKEND_PROTOCOL_VERSION,
                    sessionId: 'session',
                }).success,
            ).toBe(true);
        }
    });

    it('rejects invalid version, empty sessionId, or unknown event types', () => {
        for (const invalid of [
            {
                event: { action: { type: 'play' }, type: 'mediaRemoteAction' },
                protocolVersion: BACKEND_PROTOCOL_VERSION - 1,
                sessionId: 'session',
            },
            {
                event: { action: { type: 'play' }, type: 'mediaRemoteAction' },
                protocolVersion: BACKEND_PROTOCOL_VERSION,
                sessionId: '',
            },
            {
                event: { type: 'unknownEvent' },
                protocolVersion: BACKEND_PROTOCOL_VERSION,
                sessionId: 'session',
            },
        ]) {
            expect(backendEventFrameSchema.safeParse(invalid).success).toBe(false);
        }
    });
});
