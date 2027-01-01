import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ExportImportSettings } from '/@/renderer/features/settings/components/advanced/export-import-settings';
import { logger } from '/@/renderer/utils/logger';
import { ServerType } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerShuffle } from '/@/shared/types/types';

const fixture = vi.hoisted(() => ({
    listLyricsBindings: vi.fn(),
    toastError: vi.fn(),
}));
vi.mock('i18next', () => {
    const t = (key: string) => key;
    return { default: { t }, t };
});
vi.mock('@mantine/modals', () => ({ openModal: vi.fn() }));
vi.mock('/@/renderer/components/export-import-settings-modal/export-import-settings-modal', () => ({
    ExportImportSettingsModal: () => null,
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options.map(({ control, title }) => <div key={title}>{control}</div>),
}));
vi.mock('/@/renderer/features/lyrics/api/lyrics-service', () => ({
    getLyricsService: () => ({ listLyricsBindings: fixture.listLyricsBindings }),
}));
vi.mock('/@/renderer/store', () => ({
    useAuthStore: {
        getState: () => ({
            currentServer: null,
            serverList: {
                server: {
                    credential: 'SECRET',
                    id: 'server',
                    name: 'Home',
                    type: 'navidrome' as ServerType,
                    url: 'https://music.example',
                    username: 'listener',
                },
            },
        }),
    },
    usePlayerStoreBase: {
        getState: () => ({
            player: { index: 0, repeat: PlayerRepeat.NONE, shuffle: PlayerShuffle.NONE },
            queue: { default: [], priority: [], shuffled: [], songs: {} },
        }),
    },
    useSettingsForExport: () => ({ remote: { password: 'SECRET' }, version: 36 }),
    useSettingsStore: {
        getState: () => ({ actions: {}, remote: { password: 'SECRET' } }),
        persist: { getOptions: () => ({ version: 36 }) },
    },
}));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('/@/shared/components/button/button', () => ({
    Button: ({ children, onClick }: { children: string; onClick: () => void }) => (
        <button onClick={onClick}>{children}</button>
    ),
}));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: { error: fixture.toastError } }));

let saved: File[];
beforeEach(() => {
    saved = [];
    vi.clearAllMocks();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    URL.createObjectURL = (file) => {
        saved.push(file as File);
        return 'blob:export';
    };
    URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

it('saves a versioned file without secrets', async () => {
    fixture.listLyricsBindings.mockResolvedValue([]);
    render(<ExportImportSettings />);
    fireEvent.click(screen.getByText('setting.exportUserData'));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].name).toBe('hibiki-user-data.json');
    const text = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsText(saved[0]);
    });
    expect(JSON.parse(text)).toMatchObject({ formatVersion: 1, servers: [{ id: 'server' }] });
    expect(text).not.toContain('SECRET');
});

it('reports a storage failure instead of saving an incomplete file', async () => {
    fixture.listLyricsBindings.mockRejectedValue(new Error('locked'));
    render(<ExportImportSettings />);
    fireEvent.click(screen.getByText('setting.exportUserData'));

    await waitFor(() => expect(fixture.toastError).toHaveBeenCalledTimes(1));
    expect(logger.error).toHaveBeenCalled();
    expect(saved).toHaveLength(0);
});
