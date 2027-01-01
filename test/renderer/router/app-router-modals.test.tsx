import type { ComponentType } from 'react';

// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AppRouter } from '/@/renderer/router/app-router';

const loaded = vi.hoisted(() => vi.fn());
let selected = 'lyricsSettings';

vi.mock('/@/shared/components/modal/modal', () => ({
    BaseContextModal: () => null,
    ModalsProvider: ({
        modals,
    }: {
        modals: Record<string, ComponentType<{ innerProps: { settingsKey: string } }>>;
    }) => {
        const Modal = modals[selected];
        return <Modal innerProps={{ settingsKey: 'album' }} />;
    },
}));
vi.mock('/@/renderer/features/settings/components/settings-content', () => {
    loaded();
    return { SettingsContent: () => <div>Settings form</div> };
});
vi.mock('/@/renderer/features/lyrics/components/lyrics-settings-form', () => ({
    LyricsSettingsForm: ({ settingsKey }: { settingsKey: string }) => <div>{settingsKey}</div>,
}));
vi.mock('/@/shared/components/spinner/spinner', () => ({ Spinner: () => <div>Loading</div> }));
vi.mock('/@/renderer/layouts/responsive-layout', () => ({ ResponsiveLayout: () => null }));
vi.mock('/@/renderer/layouts/authentication-outlet', () => ({ AuthenticationOutlet: () => null }));
vi.mock('/@/renderer/router/app-outlet', () => ({ AppOutlet: () => null }));
vi.mock('/@/renderer/router/titlebar-outlet', () => ({ TitlebarOutlet: () => null }));
vi.mock('/@/renderer/features/shared/components/page-error-boundary', () => ({
    PageErrorBoundary: () => null,
}));

afterEach(cleanup);
it('forwards context props and loads only the selected modal', async () => {
    const { rerender } = render(<AppRouter />);
    expect(screen.getByText('Loading')).toBeTruthy();
    expect(await screen.findByText('album')).toBeTruthy();
    expect(loaded).not.toHaveBeenCalled();
    selected = 'settings';
    rerender(<AppRouter />);
    expect(await screen.findByText('Settings form')).toBeTruthy();
    expect(loaded).toHaveBeenCalledTimes(1);
});
