// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
    usePlaybackSettings: () => ({
        replayGainClip: true,
        replayGainFallbackDB: 0,
        replayGainMode: 'track',
        replayGainPreampDB: 0,
    }),
    useSettingsStoreActions: () => ({ setSettings: state.setSettings }),
}));

describe('ReplayGainSettings P0 regression', () => {
    afterEach(() => {
        cleanup();
        state.setSettings.mockReset();
        state.tCalls.length = 0;
    });

    it('passes description context for fallback and avoids zh-Hans "数据库" mistranslation', () => {
        render(createElement(ReplayGainSettings));

        const descCall = state.tCalls.find(
            (c) => c.key === 'setting.replayGainFallback' && c.opts?.context === 'description',
        );
        expect(descCall).toBeDefined();

        const zhHans = JSON.parse(
            readFileSync(resolve(process.cwd(), 'frontend/i18n/locales/zh-Hans.json'), 'utf8'),
        ) as { setting: Record<string, string> };
        expect(zhHans.setting.replayGainFallback_description).not.toContain('数据库');
        expect(zhHans.setting.replayGainFallback_description).toContain('dB');
    });
});
