// @vitest-environment jsdom
import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FolderTreeBrowser } from '/@/renderer/features/folders/components/folder-tree-browser';
import { Folder, LibraryItem } from '/@/shared/types/domain-types';

const mocks = vi.hoisted(() => ({
    tooltipRendered: vi.fn(),
}));

vi.mock('overlayscrollbars-react', () => ({
    useOverlayScrollbars: () => [vi.fn(), () => null],
}));

vi.mock('react-window-v2', () => ({
    List: ({
        rowComponent: Row,
        rowCount,
        rowProps,
    }: {
        rowComponent: (props: Record<string, unknown>) => ReactNode;
        rowCount: number;
        rowProps: Record<string, unknown>;
    }) => (
        <div data-testid="folder-tree-list">
            {Array.from({ length: rowCount }, (_, index) => (
                <Row index={index} key={index} style={{ height: 32 }} {...rowProps} />
            ))}
        </div>
    ),
}));

vi.mock('/@/renderer/features/context-menu/context-menu-controller', () => ({
    ContextMenuController: { call: vi.fn() },
}));

vi.mock('/@/renderer/features/folders/hooks/use-folder-list-filters', () => ({
    useFolderListFilters: () => ({
        currentFolderId: '0',
        folderPath: [],
        setFolderPath: vi.fn(),
    }),
}));

vi.mock('/@/renderer/hooks/use-drag-drop', () => ({
    useDragDrop: () => ({
        isDragging: false,
        ref: vi.fn(),
    }),
}));

vi.mock('/@/shared/components/icon/icon', () => ({
    Icon: ({ icon }: { icon: string }) => <span data-icon={icon} />,
}));

vi.mock('/@/shared/components/tooltip/tooltip', () => ({
    Tooltip: ({ children, label }: { children: ReactNode; label: string }) => {
        mocks.tooltipRendered(label);
        return (
            <div data-testid="unexpected-tooltip">
                <span>{label}</span>
                {children}
            </div>
        );
    },
}));

afterEach(() => {
    cleanup();
    mocks.tooltipRendered.mockClear();
});

describe('FolderTreeBrowser', () => {
    it('renders folder rows cleanly without a hover tooltip popup', () => {
        const ajrFolder: Folder = {
            _itemType: LibraryItem.FOLDER,
            _serverId: 'server-1',
            _serverType: 'navidrome' as Folder['_serverType'],
            children: { folders: [], songs: [] },
            id: 'folder-ajr',
            name: 'AJR',
            parentId: '0',
        };

        const rootFolderQuery = {
            data: {
                _itemType: LibraryItem.FOLDER,
                _serverId: 'server-1',
                _serverType: 'navidrome' as Folder['_serverType'],
                children: {
                    folders: [ajrFolder],
                    songs: [],
                },
                id: '0',
                name: 'Root',
                parentId: null,
            },
        } as unknown as UseQueryResult<Folder, Error>;

        render(
            <FolderTreeBrowser
                fetchFolder={vi.fn(async () => ajrFolder)}
                rootFolderQuery={rootFolderQuery}
            />,
        );

        expect(screen.getByText('AJR')).toBeTruthy();
        expect(mocks.tooltipRendered).not.toHaveBeenCalled();
        expect(screen.queryByTestId('unexpected-tooltip')).toBeNull();
    });
});
