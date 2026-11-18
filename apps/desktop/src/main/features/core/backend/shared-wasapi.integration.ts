import { expect, it } from 'vitest';

import {
    audioFixture,
    testAudioSettings,
    testBackend,
    waitForAudio,
    waitForCommit,
} from './audio-test-fixture';

const backend =
    process.env.FEISHIN_WINDOWS_SHARED_OUTPUT === 'wasapi' ? 'wasapiShared' : 'cpalShared';

it.skipIf(process.platform !== 'win32' || process.env.FEISHIN_TEST_SHARED_CABLE !== '1')(
    `feeds ${backend} through gapless playback and suspend recovery on a muted virtual device`,
    async () => {
        const client = await testBackend();
        const fixture = await audioFixture();
        try {
            const { devices } = await client.request('listOutputDevices');
            const cable = devices.find(({ name }) => /^CABLE Input \(VB-Audio/i.test(name));
            if (!cable) throw new Error('The muted shared-mode test requires VB-Audio CABLE Input');

            const startedAt = performance.now();
            await client.request('load', {
                paused: false,
                settings: {
                    ...testAudioSettings,
                    deviceId: cable.id,
                    exclusive: false,
                    sampleRate: 44100,
                },
                start: 0,
                track: {
                    duration: 8,
                    gainDb: 0,
                    instanceId: 'muted-shared-cable-test',
                    queueRevision: 1,
                    url: fixture.url,
                },
            });
            await waitForAudio(client, (state) => state.position > 1);
            expect(performance.now() - startedAt).toBeLessThan(3000);
            await client.request('prepareNext', {
                track: {
                    duration: 8,
                    gainDb: 0,
                    instanceId: 'muted-shared-cable-next',
                    queueRevision: 1,
                    url: `${fixture.url}?next`,
                },
            });
            const playing = await waitForAudio(client, (state) => state.position > 6);
            expect(playing.sampleRate).toBe(44100);
            expect(playing.underruns).toBe(0);
            expect(playing.endpointBufferEmpty).toBe(0);
            expect(playing.output).toEqual({ backend, endpointBufferFrames: 2646 });
            const { committed, last, sawEnded } = await waitForCommit(
                client,
                'muted-shared-cable-next',
            );
            expect(sawEnded).toBe(false);
            expect(last.position).toBeGreaterThan(7.5);
            expect(committed.position).toBeLessThan(0.5);
            expect(committed.underruns).toBe(0);
            expect(committed.endpointBufferEmpty).toBe(0);
            const beforeSuspend = await waitForAudio(client, (state) => state.position > 0.4);
            await client.request('setSuspended', true);
            expect((await client.request('snapshot')).snapshot.output).toBeUndefined();
            fixture.failNextRequest(503);
            fixture.failNextRequest(503);
            const requestsBeforeResume = fixture.requests.length;
            await client.request('setSuspended', false);
            const resumed = await waitForAudio(
                client,
                (state) =>
                    state.instanceId === committed.instanceId &&
                    !state.buffering &&
                    state.position > beforeSuspend.position + 0.3,
            );
            expect(resumed.output).toEqual({ backend, endpointBufferFrames: 2646 });
            expect(resumed.paused).toBe(false);
            expect(resumed.underruns).toBe(0);
            expect(resumed.endpointBufferEmpty).toBe(0);
            expect(fixture.requests.length).toBeGreaterThanOrEqual(requestsBeforeResume + 3);

            await client.request('setPaused', { paused: true });
            await client.request('setSuspended', true);
            const pausedPosition = (await client.request('snapshot')).snapshot.position;
            fixture.failNextRequest(503);
            await client.request('setSuspended', false);
            const resumedPaused = await waitForAudio(client, (state) => !state.buffering);
            expect(resumedPaused.paused).toBe(true);
            expect(resumedPaused.position).toBeCloseTo(pausedPosition, 1);
            await client.request('stop');
            expect((await client.request('snapshot')).snapshot.instanceId).toBeNull();
        } finally {
            await client.stop();
            await fixture.close();
        }
    },
    20000,
);
