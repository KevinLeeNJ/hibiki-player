import type { SidebarPlaylistFolderMoveUpdate } from '/@/renderer/features/playlists/mutations/sidebar-playlist-folder-move-mutation';

import { LibraryItem, Playlist } from '/@/shared/types/domain-types';
import { DragData, DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';

export type TreeNode = FolderNode | { displayName: string; item: Playlist; type: 'leaf' };
type FolderNode = {
    children: TreeNode[];
    leafCount: number;
    name: string;
    path: string;
    type: 'folder';
};

export const getPlaylistLeafName = (name: string, separator: string) =>
    separator ? (name.split(separator).filter(Boolean).at(-1) ?? name) : name;

export function buildPlaylistTree(items: Playlist[], separator: string, single = false) {
    const root: TreeNode[] = [];
    const folders = new Map<string, FolderNode>();
    for (const item of items) {
        const segments = playlistSegments(item.name, separator, single);
        const displayName = segments.length > 1 ? (segments.at(-1) ?? item.name) : item.name;
        let parent = root;
        let path = '';
        for (const name of segments.slice(0, -1)) {
            path = path ? path + separator + name : name;
            let folder = folders.get(path);
            if (!folder) {
                folder = { children: [], leafCount: 0, name, path, type: 'folder' };
                folders.set(path, folder);
                parent.push(folder);
            }
            folder.leafCount++;
            parent = folder.children;
        }
        parent.push({ displayName, item, type: 'leaf' });
    }
    const foldersFirst = (nodes: TreeNode[]) =>
        nodes.sort((a, b) => Number(a.type === 'leaf') - Number(b.type === 'leaf'));
    for (const folder of folders.values()) foldersFirst(folder.children);
    return foldersFirst(root);
}

function playlistSegments(name: string, separator: string, single: boolean) {
    if (!separator) return [name];
    if (!single) return name.split(separator).filter(Boolean);
    const index = name.indexOf(separator);
    // Single-level view strips just the first delimiter character from the label.
    return index > 0 && index < name.length - separator.length
        ? [name.slice(0, index), name.slice(index + 1)]
        : [name];
}

export const collectFolderPaths = (nodes: TreeNode[]): string[] =>
    nodes.flatMap((node) =>
        node.type === 'folder' ? [node.path, ...collectFolderPaths(node.children)] : [],
    );

export function visiblePlaylistNodes(nodes: TreeNode[], path: string[]) {
    for (const name of path) {
        const folder = nodes.find((node) => node.type === 'folder' && node.name === name);
        if (folder?.type !== 'folder') return [];
        nodes = folder.children;
    }
    return nodes;
}

const sourcePath = (source: DragData) =>
    source.id[0] ?? (source.metadata?.folderName as string | undefined);

export function canDropOnPlaylistFolder(source: DragData, target: string, separator: string) {
    if (source.type !== DragTarget.SIDEBAR_PLAYLIST_FOLDER) {
        return (
            source.itemType === LibraryItem.PLAYLIST &&
            Array.isArray(source.item) &&
            source.item.length > 0
        );
    }
    if (!target) return Boolean(source.id[0]);
    const path = sourcePath(source);
    return !!path && path !== target && !target.startsWith(path + separator);
}

export const canDragOverPlaylistFolder = (source: DragData, target: string, separator: string) =>
    canDropOnPlaylistFolder(source, target, separator) ||
    (source.itemType !== undefined &&
        source.type !== DragTarget.PLAYLIST &&
        !!source.operation?.includes(DragOperation.ADD));

export function playlistFolderUpdates(
    source: DragData,
    target: string,
    separator: string,
    all: Playlist[],
) {
    const updates: SidebarPlaylistFolderMoveUpdate[] = [];
    if (!canDropOnPlaylistFolder(source, target, separator)) return updates;
    if (source.type === DragTarget.SIDEBAR_PLAYLIST_FOLDER) {
        const path = sourcePath(source);
        if (!path) return updates;
        for (const playlist of all) {
            const newName = moveFolder(playlist.name, path, target, separator);
            if (newName && (!target || newName !== playlist.name))
                updates.push({ newName, playlist });
        }
    } else {
        for (const playlist of source.item as Playlist[]) {
            const leaf = getPlaylistLeafName(playlist.name, separator);
            const newName = target ? target + separator + leaf : leaf.trim();
            if (!target || newName !== playlist.name) updates.push({ newName, playlist });
        }
    }
    return updates;
}

export function reorderPlaylistIds(
    ids: string[],
    sources: string[],
    target: string,
    edge: 'bottom' | 'top',
) {
    const index = ids.indexOf(target);
    if (index < 0) return;
    const moved = new Set(sources);
    const remaining = ids.filter((id) => !moved.has(id));
    const before = new Set(ids.slice(0, index));
    const offset = sources.filter((id) => before.has(id)).length;
    remaining.splice(Math.max(0, index - offset + Number(edge === 'bottom')), 0, ...sources);
    return remaining;
}

function moveFolder(name: string, path: string, target: string, separator: string) {
    const prefix = path + separator;
    if (!name.startsWith(prefix) || name === prefix) return null;
    const rest = name.slice(prefix.length);
    const leaf = getPlaylistLeafName(path, separator);
    if (!target) {
        return path.split(separator).filter(Boolean).length === 1
            ? getPlaylistLeafName(name, separator).trim()
            : leaf + separator + rest;
    }
    const parent = target + separator;
    // Dropping on a direct parent flattens the folder. A higher ancestor keeps its name.
    if (path.startsWith(parent)) {
        const relative = path.slice(parent.length);
        return relative && !relative.includes(separator)
            ? parent + rest
            : parent + leaf + separator + rest;
    }
    return parent + name;
}
