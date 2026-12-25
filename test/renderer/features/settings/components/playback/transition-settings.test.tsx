// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    transitionType: 'gapless',
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/player/components/transition-config', () => ({
    CrossfadeDurationConfig: () => <div data-testid="crossfade-duration" />,
    CrossfadeStyleConfig: () => <div data-testid="crossfade-style" />,
    TransitionTypeConfig: () => <div data-testid="transition-type" />,
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options, title }: { options: SettingOption[]; title?: string }) => (
        <section>
            <h3>{title}</h3>
            {options
                .filter((opt) => !opt.isHidden)
                .map((opt) => (
                    <div key={opt.title}>
                        <span>{opt.title}</span>
                        {opt.control}
                    </div>
                ))}
        </section>
    ),
}));
vi.mock('/@/renderer/store', () => ({
    usePlaybackType: () => 'local',
    usePlayerActions: () => ({ setRepeat: vi.fn() }),
    usePlayerProperties: () => ({ repeat: 'none', transitionType: state.transitionType }),
}));

import { TransitionSettings } from '/@/renderer/features/settings/components/playback/transition-settings';

describe('TransitionSettings', () => {
    afterEach(cleanup);

    it('renders playback style and hides crossfade controls unless transitionType is crossfade', () => {
        state.transitionType = 'gapless';
        render(<TransitionSettings />);

        expect(screen.getByTestId('transition-type')).toBeTruthy();
        expect(screen.queryByTestId('crossfade-style')).toBeNull();
        expect(screen.queryByTestId('crossfade-duration')).toBeNull();

        cleanup();
        state.transitionType = 'crossfade';
        render(<TransitionSettings />);

        expect(screen.getByTestId('crossfade-style')).toBeTruthy();
        expect(screen.getByTestId('crossfade-duration')).toBeTruthy();
    });
});
