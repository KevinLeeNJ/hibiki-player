import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { audioFixture, testAudioSettings, testBackend, waitForAudio } from './audio-test-fixture';

const fixtures = process.env.FEISHIN_TEST_FORMAT_FIXTURES;
const skip = process.platform !== 'win32' || process.env.FEISHIN_TEST_SHARED_CABLE !== '1';

it.skipIf(skip || !fixtures)(
    'plays and seeks raw ALAC, Ogg Opus, WMA and DSF on muted shared and exclusive endpoints',
    async () => {
        const client = await testBackend();
        try {
            const { devices } = await client.request('listOutputDevices');
            const cable = devices.find(({ name }) => /^CABLE Input \(VB-Audio/i.test(name));
            if (!cable || !fixtures)
                throw new Error('This test requires a virtual cable and fixtures');
            for (const [file, sourceRate] of [
                ['alac.m4a', 96000],
                ['opus.opus', 48000],
                ['wma.wma', 44100],
                ['dsd64.dsf', 88200],
            ] as const) {
                const fixture = await audioFixture(0, 44100, await readFile(join(fixtures, file)));
                try {
                    for (const exclusive of [false, true]) {
                        await client.request('load', {
                            paused: false,
                            settings: {
                                ...testAudioSettings,
                                deviceId: cable.id,
                                exclusive,
                                sampleRate: exclusive ? undefined : 48000,
                            },
                            start: 0,
                            track: {
                                duration: 4,
                                gainDb: 0,
                                instanceId: file,
                                queueRevision: 1,
                                url: fixture.url,
                            },
                        });
                        const playing = await waitForAudio(client, (state) => state.position > 0.5);
                        expect(playing.sampleRate).toBe(exclusive ? sourceRate : 48000);
                        await client.request('seek', { position: 2 });
                        await waitForAudio(
                            client,
                            (state) => state.position > 2.1 && !state.buffering,
                        );
                        await client.request('stop');
                    }
                } finally {
                    await fixture.close();
                }
            }
        } finally {
            await client.stop();
        }
    },
    60000,
);
