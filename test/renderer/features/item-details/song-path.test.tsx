// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { PropsWithChildren, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SongPath } from '/@/renderer/features/item-details/components/song-path';
import { ServerType } from '/@/shared/types/domain-types';

const mockState = {
    isDesktop: true,
    openItem: vi.fn().mockResolvedValue(undefined),
    pathReplace: '',
    pathReplaceWith: '',
    server: { id: 'srv-1', type: ServerType.NAVIDROME } as { id: string; type: ServerType },
};

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({ utils: { openItem: mockState.openItem } }),
    isDesktop: () => mockState.isDesktop,
}));

vi.mock('/@/renderer/store', () => ({
    useCurrentServer: () => mockState.server,
    usePathReplace: () => ({
        pathReplace: mockState.pathReplace,
        pathReplaceWith: mockState.pathReplaceWith,
    }),
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    usePathReplace: () => ({
        pathReplace: mockState.pathReplace,
        pathReplaceWith: mockState.pathReplaceWith,
    }),
    useSettingsStore: {
        getState: () => ({
            general: {
                pathReplace: mockState.pathReplace,
                pathReplaceWith: mockState.pathReplaceWith,
            },
        }),
    },
}));

vi.mock('/@/shared/components/action-icon/action-icon', () => ({
    ActionIcon: ({
        children,
        icon,
        onClick,
    }: PropsWithChildren<{ icon?: string; onClick?: () => void }>) => (
        <button data-icon={icon} onClick={onClick} type="button">
            {children ?? icon}
        </button>
    ),
}));

vi.mock('@mantine/core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@mantine/core')>()),
    CopyButton: ({
        children,
    }: {
        children: (args: { copied: boolean; copy: () => void }) => ReactNode;
    }) => children({ copied: false, copy: vi.fn() }),
}));

vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: PropsWithChildren) => <div>{children}</div>,
}));

vi.mock('/@/shared/components/icon/icon', () => ({
    Icon: ({ icon }: { icon: string }) => <span data-testid={`icon-${icon}`}>{icon}</span>,
}));

vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: PropsWithChildren) => <span>{children}</span>,
}));

vi.mock('/@/shared/components/tooltip/tooltip', () => ({
    Tooltip: ({ children, label }: PropsWithChildren<{ label: string }>) => (
        <div data-tooltip={label}>{children}</div>
    ),
}));

vi.mock('/@/shared/components/toast/toast', () => ({
    toast: { error: vi.fn() },
}));

describe('SongPath', () => {
    beforeEach(() => {
        mockState.isDesktop = true;
        mockState.pathReplace = '';
        mockState.pathReplaceWith = '';
        mockState.server = { id: 'srv-1', type: ServerType.NAVIDROME };
    });

    afterEach(cleanup);

    it('hides reveal-in-file-manager button on Navidrome without pathReplace while keeping copy button and path', () => {
        const { container } = render(<SongPath path="/srv/music/track.flac" />);

        expect(screen.getByText('/srv/music/track.flac')).toBeTruthy();
        expect(container.querySelector('[data-tooltip="page.itemDetail.copyPath"]')).toBeTruthy();
        expect(container.querySelector('[data-tooltip="page.itemDetail.openFile"]')).toBeNull();
    });

    it('shows reveal-in-file-manager button on Navidrome when pathReplace matches', () => {
        mockState.pathReplace = '/srv/music';
        mockState.pathReplaceWith = '/Volumes/Music';

        const { container } = render(<SongPath path="/srv/music/track.flac" />);

        expect(screen.getByText('/Volumes/Music/track.flac')).toBeTruthy();
        expect(container.querySelector('[data-tooltip="page.itemDetail.openFile"]')).toBeTruthy();
    });

    it('shows reveal-in-file-manager button on LOCAL server', () => {
        mockState.server = { id: 'local-1', type: ServerType.LOCAL };

        const { container } = render(<SongPath path="/Users/me/Music/track.flac" />);

        expect(screen.getByText('/Users/me/Music/track.flac')).toBeTruthy();
        expect(container.querySelector('[data-tooltip="page.itemDetail.openFile"]')).toBeTruthy();
    });
});
