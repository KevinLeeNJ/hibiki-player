// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { useSettingsStore } from '/@/renderer/store/settings.store';

describe('settings store lyrics offset unification', () => {
    it('defaults delayMs to 0 and removes lineLeadTimeMs', () => {
        const { lyrics } = useSettingsStore.getState();

        expect(lyrics.delayMs).toBe(0);
        expect('lineLeadTimeMs' in lyrics).toBe(false);
    });

    it('drops legacy lineLeadTimeMs and resets delayMs to 0 when migrating from v37', async () => {
        const migrate = useSettingsStore.persist.getOptions().migrate;
        expect(migrate).toBeDefined();

        const current = useSettingsStore.getState();
        const persisted = {
            ...current,
            lyrics: {
                ...current.lyrics,
                delayMs: 250,
                lineLeadTimeMs: 800,
            },
        };

        const migrated = (await migrate!(persisted, 37)) as typeof persisted;

        expect('lineLeadTimeMs' in migrated.lyrics).toBe(false);
        expect(migrated.lyrics.delayMs).toBe(0);
    });
});
