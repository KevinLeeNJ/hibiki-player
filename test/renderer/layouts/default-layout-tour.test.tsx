// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('/@/renderer/features/context-menu/context-menu-controller', () => ({
    ContextMenuController: { Root: () => null },
}));
vi.mock('/@/renderer/features/onboarding/spotlight-tour', () => ({
    SpotlightTour: () => <div data-testid="spotlight-tour-stub" />,
}));
vi.mock('/@/renderer/layouts/default-layout/main-content', () => ({
    MainContent: () => null,
}));
vi.mock('/@/renderer/layouts/default-layout/player-bar', () => ({
    PlayerBar: () => null,
}));
vi.mock('/@/renderer/layouts/window-bar', () => ({
    WindowBar: () => null,
}));
vi.mock('/@/renderer/platform/runtime', () => ({
    isDesktop: () => true,
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    useSettingsStore: {
        getState: () => ({ actions: { setSettings: vi.fn() }, playback: { type: 'mpv' } }),
    },
    useWindowBarStyle: () => 'macos',
}));

import { DefaultLayout } from '/@/renderer/layouts/default-layout';

describe('DefaultLayout SpotlightTour guard', () => {
    afterEach(cleanup);

    it('does not mount SpotlightTour on shell routes', () => {
        render(<DefaultLayout shell />);
        expect(screen.queryByTestId('spotlight-tour-stub')).toBeNull();
    });

    it('mounts SpotlightTour on the main app layout', () => {
        render(<DefaultLayout />);
        expect(screen.getByTestId('spotlight-tour-stub')).toBeTruthy();
    });
});
