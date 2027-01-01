// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DownloadAction } from '/@/renderer/features/context-menu/actions/download-action';
import { ShareAction } from '/@/renderer/features/context-menu/actions/share-action';
import { ShowInFileExplorerAction } from '/@/renderer/features/context-menu/actions/show-in-file-explorer-action';
import { LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';
import { ServerFeature, ServerFeatures } from '/@/shared/types/features-types';

const mockState = {
    isDesktop: true,
    pathReplace: '',
    pathReplaceWith: '',
    server: {
        features: {} as ServerFeatures,
        id: 'srv-1',
        type: ServerType.LOCAL,
    },
};

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({ utils: { download: vi.fn(), openItem: vi.fn() } }),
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

vi.mock('/@/shared/components/context-menu/context-menu', () => ({
    ContextMenu: {
        Item: ({ children }: PropsWithChildren) => <button type="button">{children}</button>,
    },
}));

vi.mock('/@/renderer/api', () => ({
    api: { controller: { getDownloadUrl: vi.fn() } },
}));

vi.mock('@mantine/modals', () => ({
    openContextModal: vi.fn(),
}));

const sampleSong = {
    _serverId: 'srv-1',
    id: 'song-1',
    path: '/srv/music/track.flac',
} as Song;

describe('context menu actions capability visibility', () => {
    beforeEach(() => {
        mockState.isDesktop = true;
        mockState.pathReplace = '';
        mockState.pathReplaceWith = '';
        mockState.server = {
            features: {},
            id: 'srv-1',
            type: ServerType.LOCAL,
        };
    });

    afterEach(cleanup);

    it('hides DownloadAction and ShareAction on LOCAL server', () => {
        const download = render(<DownloadAction ids={['song-1']} items={[sampleSong]} />);
        expect(download.container.innerHTML).toBe('');

        const share = render(
            <ShareAction ids={['song-1']} items={[sampleSong]} itemType={LibraryItem.SONG} />,
        );
        expect(share.container.innerHTML).toBe('');
    });

    it('shows DownloadAction on Navidrome and gates ShareAction on SHARING_ALBUM_SONG feature', () => {
        mockState.server = { features: {}, id: 'srv-1', type: ServerType.NAVIDROME };

        const { unmount } = render(<DownloadAction ids={['song-1']} items={[sampleSong]} />);
        expect(screen.getByText('page.contextMenu.download')).toBeTruthy();
        unmount();

        const shareDisabled = render(
            <ShareAction ids={['song-1']} items={[sampleSong]} itemType={LibraryItem.SONG} />,
        );
        expect(shareDisabled.container.innerHTML).toBe('');
        shareDisabled.unmount();

        mockState.server = {
            features: { [ServerFeature.SHARING_ALBUM_SONG]: [1] },
            id: 'srv-1',
            type: ServerType.NAVIDROME,
        };
        render(<ShareAction ids={['song-1']} items={[sampleSong]} itemType={LibraryItem.SONG} />);
        expect(screen.getByText('page.contextMenu.shareItem')).toBeTruthy();
    });

    it('hides ShowInFileExplorerAction on Navidrome without pathReplace and shows when mapped or LOCAL', () => {
        mockState.server = { features: {}, id: 'srv-1', type: ServerType.NAVIDROME };
        const hidden = render(<ShowInFileExplorerAction items={[sampleSong]} />);
        expect(hidden.container.innerHTML).toBe('');
        hidden.unmount();

        mockState.pathReplace = '/srv/music';
        mockState.pathReplaceWith = '/Volumes/Music';
        const mapped = render(<ShowInFileExplorerAction items={[sampleSong]} />);
        expect(screen.getByText('page.itemDetail.openFile')).toBeTruthy();
        mapped.unmount();

        mockState.pathReplace = '';
        mockState.pathReplaceWith = '';
        mockState.server = { features: {}, id: 'local-1', type: ServerType.LOCAL };
        render(<ShowInFileExplorerAction items={[sampleSong]} />);
        expect(screen.getByText('page.itemDetail.openFile')).toBeTruthy();
    });
});
