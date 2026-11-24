import { expect, it } from 'vitest';

import {
    audioFixture,
    testAudioSettings,
    testBackend,
    testWave,
    waitForAudio,
} from './audio-test-fixture';

const skip = process.platform !== 'win32' || process.env.FEISHIN_TEST_SHARED_CABLE !== '1';

// A muted output skips fades, so this plays digital silence at full gain on a virtual device.
it.skipIf(skip).each([
    ['pauses before returning to the start', ['setPaused', 'seek']],
    ['returns to the start before the pause arrives', ['seek', 'setPaused']],
])(
    'keeps the opening silent when a one-song queue ends and %s',
    async (_name, order) => {
        const client = await testBackend();
        const silence = testWave();
        silence.fill(0, 44);
        const fixture = await audioFixture(0, 44100, silence);
        try {
            const { devices } = await client.request('listOutputDevices');
            const cable = devices.find(({ name }) => /^CABLE Input \(VB-Audio/i.test(name));
            if (!cable) throw new Error('This test requires VB-Audio CABLE Input');
            await client.request('load', {
                paused: false,
                settings: {
                    ...testAudioSettings,
                    deviceId: cable.id,
                    fadeOnPause: true,
                    muted: false,
                    volume: 100,
                },
                start: 7,
                track: {
                    duration: 8,
                    gainDb: 0,
                    instanceId: 'only-song',
                    queueRevision: 1,
                    url: fixture.url,
                },
            });
            await waitForAudio(client, (state) => state.ended);

            await Promise.all(
                order.map((method) =>
                    method === 'seek'
                        ? client.request('seek', { position: 0 })
                        : client.request('setPaused', { paused: true }),
                ),
            );
            await new Promise((resolve) => setTimeout(resolve, 600));
            const { snapshot } = await client.request('snapshot');
            expect(snapshot).toMatchObject({ ended: false, error: null, paused: true });
            expect(snapshot.position).toBeLessThan(0.1);

            await client.request('setPaused', { paused: false });
            await waitForAudio(client, (state) => state.position > 0.5);
        } finally {
            await client.stop();
            await fixture.close();
        }
    },
    30000,
);
