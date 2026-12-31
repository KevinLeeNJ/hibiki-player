// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReplayGainSettings } from '/@/renderer/features/settings/components/playback/replay-gain-settings';

const state = vi.hoisted(() => ({
    setSettings: vi.fn(),
    tCalls: [] as Array<{ key: string; opts?: Record<string, unknown> }>,
}));

vi.mock('react-i18next', () => ({
    initReactI18next: { init: vi.fn(), type: '3rdParty' },
    useTranslation: () => ({
        t: (key: string, opts?: Record<string, unknown>) => {
            state.tCalls.push({ key, opts });
            return opts?.context ? `${key}_${String(opts.context)}` : key;
        },
    }),
}));

vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: Array<{ description?: string; title: string }> }) =>
        options.map((o) => createElement('div', { key: o.title }, o.description)),
}));

vi.mock('/@/renderer/store', () => ({
    useSettingsStoreActions: () => ({ setSettings: state.setSettings }),
}));

describe('ReplayGainSettings P0 regression', () => {
    afterEach(() => {
        cleanup();
        state.setSettings.mockReset();
        state.tCalls.length = 0;
    });

    it('omits the retired startup gain from settings, including hidden options', () => {
        render(createElement(ReplayGainSettings));

        expect(state.tCalls.some((call) => call.key === 'setting.replayGainFallback')).toBe(false);
        expect(state.tCalls.some((call) => call.key === 'setting.replayGainPreamp')).toBe(true);
    });
});
