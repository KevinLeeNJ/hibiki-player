// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { useSettingsStore } from '/@/renderer/store/settings.store';

describe('settings store side queue layout', () => {
    it('defaults sideQueueType to sideQueue and removes sideQueueLayout option', () => {
        const { general } = useSettingsStore.getState();

        expect(general.sideQueueType).toBe('sideQueue');
        expect('sideQueueLayout' in general).toBe(false);
    });

    it('removes legacy persisted v36 sideQueueLayout field on migration', async () => {
        const migrate = useSettingsStore.persist.getOptions().migrate;
        expect(migrate).toBeDefined();

        const current = useSettingsStore.getState();
        const persisted = {
            ...current,
            general: {
                ...current.general,
                sideQueueLayout: 'vertical',
            },
        };

        const migrated = (await migrate!(persisted, 36)) as typeof persisted;

        expect('sideQueueLayout' in migrated.general).toBe(false);
    });
});
