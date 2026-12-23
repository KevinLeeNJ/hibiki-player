import clsx from 'clsx';
import { motion } from 'motion/react';
import {
    ComponentPropsWithoutRef,
    createContext,
    CSSProperties,
    MouseEvent,
    ReactElement,
    ReactNode,
    useCallback,
    useContext,
    useMemo,
    useRef,
    useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import styles from './playlist-folder-tree.module.css';

import { useSidebarPlaylistFolderMove } from '/@/renderer/features/playlists/mutations/sidebar-playlist-folder-move-mutation';
import { PlaylistRowButton } from '/@/renderer/features/sidebar/components/sidebar-playlist-list';
import {
    buildPlaylistTree,
    canDragOverPlaylistFolder,
    canDropOnPlaylistFolder,
    playlistFolderUpdates,
    TreeNode,
    visiblePlaylistNodes,
} from '/@/renderer/features/sidebar/utils/playlist-folders';
import { useDragDrop } from '/@/renderer/hooks/use-drag-drop';
import {
    useCurrentServerId,
    useSidebarPlaylistFolders,
    useSidebarPlaylistFolderSeparator,
    useSidebarPlaylistFolderTreeIndent,
    useSidebarPlaylistFolderTreeLineColor,
    useSidebarPlaylistFolderView,
} from '/@/renderer/store';
import { Accordion } from '/@/shared/components/accordion/accordion';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import { Playlist } from '/@/shared/types/domain-types';
import { DragData, DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';

const STORAGE_KEY_PREFIX = 'feishin:playlist-folder-state';

const FOLDER_COLLAPSE_TRANSITION = { duration: 0.2, ease: 'easeInOut' } as const;

interface PlaylistFolderCollapseProps {
    children: ReactNode;
    className?: string;
    open: boolean;
}

const PlaylistFolderCollapse = ({ children, className, open }: PlaylistFolderCollapseProps) => (
    <motion.div
        animate={{ height: open ? 'auto' : 0, opacity: open ? 1 : 0 }}
        className={clsx(styles.collapse, className)}
        initial={false}
        transition={FOLDER_COLLAPSE_TRANSITION}
    >
        {children}
    </motion.div>
);

export { getPlaylistLeafName } from '/@/renderer/features/sidebar/utils/playlist-folders';

interface PlaylistRootAccordionControlProps extends Omit<
    ComponentPropsWithoutRef<typeof Accordion.Control>,
    'ref'
> {
    allPlaylists: Playlist[];
}

export const PlaylistRootAccordionControl = ({
    allPlaylists,
    children,
    className,
    ...controlProps
}: PlaylistRootAccordionControlProps) => {
    const { isDraggedOver, ref } = usePlaylistFolderDrop('', allPlaylists);

    return (
        <Accordion.Control
            className={clsx(className, {
                [styles.rootDropTargetDraggedOver]: isDraggedOver,
            })}
            component="div"
            ref={ref}
            role="button"
            style={{ userSelect: 'none' }}
            {...controlProps}
        >
            {children}
        </Accordion.Control>
    );
};

interface PlaylistFolderDragExpandContextValue {
    onFolderDragHover: (folderPath: string) => void;
    onFolderDragLeave: (folderPath: string) => void;
    onFolderDrop: (folderPath: string) => void;
}

const PlaylistFolderDragExpandContext = createContext<null | PlaylistFolderDragExpandContextValue>(
    null,
);

interface PlaylistFolderDragExpandProviderProps {
    children: ReactNode;
    expandedSet: Set<string>;
    setMany: (paths: string[], shouldExpand: boolean) => void;
}

export const PlaylistFolderDragExpandProvider = ({
    children,
    expandedSet,
    setMany,
}: PlaylistFolderDragExpandProviderProps) => {
    const separator = useSidebarPlaylistFolderSeparator();
    const autoExpandedRef = useRef<Set<string>>(new Set());
    const activeHoveredRef = useRef<null | string>(null);

    const getOpenChain = useCallback(
        (folderPath: string) => {
            const segments = folderPath.split(separator).filter((segment) => segment.length > 0);
            const chain: string[] = [];

            for (let index = 1; index < segments.length; index++) {
                chain.push(segments.slice(0, index).join(separator));
            }

            chain.push(folderPath);
            return chain;
        },
        [separator],
    );

    const collapseAutoExpanded = useCallback(
        (paths: string[]) => {
            const toCollapse = paths.filter((path) => autoExpandedRef.current.has(path));
            if (toCollapse.length === 0) return;

            for (const path of toCollapse) autoExpandedRef.current.delete(path);
            setMany(toCollapse, false);
        },
        [setMany],
    );

    const onFolderDragHover = useCallback(
        (folderPath: string) => {
            const current = activeHoveredRef.current;
            if (
                current &&
                current !== folderPath &&
                current.startsWith(`${folderPath}${separator}`)
            ) {
                return;
            }

            const openChain = getOpenChain(folderPath);
            activeHoveredRef.current = folderPath;

            const toCollapse = [...autoExpandedRef.current].filter(
                (path) => !openChain.includes(path),
            );
            if (toCollapse.length > 0) {
                collapseAutoExpanded(toCollapse);
            }

            const toExpand = openChain.filter(
                (path) => !expandedSet.has(path) && !autoExpandedRef.current.has(path),
            );
            if (toExpand.length === 0) return;

            for (const path of toExpand) autoExpandedRef.current.add(path);
            setMany(toExpand, true);
        },
        [collapseAutoExpanded, expandedSet, getOpenChain, separator, setMany],
    );

    const onFolderDragLeave = useCallback(
        (folderPath: string) => {
            const active = activeHoveredRef.current;
            if (active && active !== folderPath && active.startsWith(`${folderPath}${separator}`)) {
                return;
            }

            if (active === folderPath) {
                activeHoveredRef.current = null;
            }
            collapseAutoExpanded([folderPath]);
        },
        [collapseAutoExpanded, separator],
    );

    const onFolderDrop = useCallback(
        (folderPath: string) => {
            for (const path of getOpenChain(folderPath)) autoExpandedRef.current.delete(path);
            if (activeHoveredRef.current === folderPath) {
                activeHoveredRef.current = null;
            }
        },
        [getOpenChain],
    );

    const value = useMemo(
        () => ({ onFolderDragHover, onFolderDragLeave, onFolderDrop }),
        [onFolderDragHover, onFolderDragLeave, onFolderDrop],
    );

    return (
        <PlaylistFolderDragExpandContext.Provider value={value}>
            {children}
        </PlaylistFolderDragExpandContext.Provider>
    );
};

const usePlaylistFolderExpandDrop = (folderPath: string) => {
    const separator = useSidebarPlaylistFolderSeparator();
    const dragExpand = useContext(PlaylistFolderDragExpandContext);

    return useDragDrop<HTMLDivElement>({
        drop: {
            canDrop: (args) => canDragOverPlaylistFolder(args.source, folderPath, separator),
            getData: () => ({
                id: [folderPath],
                type: DragTarget.SIDEBAR_PLAYLIST_FOLDER,
            }),
            onDrag: ({ source }) => {
                if (!dragExpand) return;
                if (!canDragOverPlaylistFolder(source, folderPath, separator)) return;
                dragExpand.onFolderDragHover(folderPath);
            },
            onDragLeave: () => {
                dragExpand?.onFolderDragLeave(folderPath);
            },
            onDrop: () => {
                dragExpand?.onFolderDrop(folderPath);
            },
        },
        isEnabled: Boolean(dragExpand),
    });
};

interface PlaylistFolderProps {
    children: ReactNode;
    folderPath: string;
}

const PlaylistFolder = ({ children, folderPath }: PlaylistFolderProps) => {
    const { ref } = usePlaylistFolderExpandDrop(folderPath);

    return (
        <div className={styles.folder} ref={ref}>
            {children}
        </div>
    );
};

// Drag-and-drop on folder headers: folders can be dragged, and accept folder or playlist drops.
const usePlaylistFolderDrop = (folderPath: string, allPlaylists: Playlist[]) => {
    const { t } = useTranslation();
    const serverId = useCurrentServerId();
    const separator = useSidebarPlaylistFolderSeparator();
    const folderMoveMutation = useSidebarPlaylistFolderMove();
    const dragExpand = useContext(PlaylistFolderDragExpandContext);

    const handleDrop = async (source: DragData) => {
        if (folderPath) dragExpand?.onFolderDrop(folderPath);
        if (!serverId) return;
        const updates = playlistFolderUpdates(source, folderPath, separator, allPlaylists);
        if (!updates.length) return;
        try {
            await folderMoveMutation.mutateAsync({ serverId, updates });
        } catch (err) {
            toast.error({
                message: err instanceof Error ? err.message : undefined,
                title: t('error.genericError'),
            });
        }
    };
    return useDragDrop<HTMLButtonElement>({
        drag: folderPath
            ? {
                  getId: () => [folderPath],
                  getItem: () => [],
                  metadata: { folderName: folderPath },
                  operation: [DragOperation.ADD],
                  target: DragTarget.SIDEBAR_PLAYLIST_FOLDER,
              }
            : undefined,
        drop: {
            canDrop: ({ source }) => canDropOnPlaylistFolder(source, folderPath, separator),
            getData: () => ({ id: [folderPath], type: DragTarget.SIDEBAR_PLAYLIST_FOLDER }),
            onDrag: () => undefined,
            onDragLeave: () => undefined,
            onDrop: ({ source }) => void handleDrop(source),
        },
        isEnabled: true,
    });
};

interface PlaylistFolderHeaderProps {
    allPlaylists: Playlist[];
    folderPath: string;
    isOpen?: boolean;
    leafCount: number;
    name: string;
    onClick: () => void;
    variant: 'header' | 'nav';
}

const PlaylistFolderHeader = ({
    allPlaylists,
    folderPath,
    isOpen,
    leafCount,
    name,
    onClick,
    variant,
}: PlaylistFolderHeaderProps) => {
    const { isDraggedOver, isDragging, ref } = usePlaylistFolderDrop(folderPath, allPlaylists);

    if (variant === 'nav') {
        return (
            <button
                aria-label={name}
                className={clsx(styles.navFolder, {
                    [styles.headerDraggedOver]: isDraggedOver,
                })}
                onClick={onClick}
                ref={ref}
                style={{ opacity: isDragging ? 0.5 : 1 }}
                type="button"
            >
                <div className={styles.navFolderIcon}>
                    <Icon color="muted" icon={isOpen ? 'folder' : 'folderClosed'} size="md" />
                </div>
                <Text className={styles.name} fw={500} size="md">
                    {name}
                </Text>
                <Text className={styles.count} isMuted size="sm">
                    {leafCount}
                </Text>
                <Icon className={styles.navChevron} icon="arrowRightS" size="sm" />
            </button>
        );
    }

    return (
        <button
            aria-expanded={isOpen}
            aria-label={name}
            className={clsx(styles.header, {
                [styles.headerDraggedOver]: isDraggedOver,
            })}
            onClick={onClick}
            ref={ref}
            style={{ opacity: isDragging ? 0.5 : 1 }}
            type="button"
        >
            <Icon color="muted" icon={isOpen ? 'folder' : 'folderClosed'} size="md" />
            <Text className={styles.name} fw={500} size="md">
                {name}
            </Text>
            <Text className={styles.count} isMuted size="sm">
                {leafCount}
            </Text>
            <motion.span
                animate={{ rotate: isOpen ? 180 : 0 }}
                className={styles.chevron}
                initial={false}
                transition={FOLDER_COLLAPSE_TRANSITION}
            >
                <Icon icon="arrowUpS" size="md" />
            </motion.span>
        </button>
    );
};

export type PlaylistFolderScope = 'owned' | 'shared';

export const usePlaylistFolderState = (scope: PlaylistFolderScope) => {
    const [expanded, setExpanded] = useLocalStorage<string[]>({
        defaultValue: [],
        key: `${STORAGE_KEY_PREFIX}:${scope}`,
    });

    const expandedSet = useMemo(() => new Set(expanded), [expanded]);

    const toggle = useCallback(
        (path: string) => {
            setExpanded((prev) => {
                const next = new Set(prev);
                if (next.has(path)) next.delete(path);
                else next.add(path);
                return Array.from(next);
            });
        },
        [setExpanded],
    );

    const setMany = useCallback(
        (paths: string[], shouldExpand: boolean) => {
            setExpanded((prev) => {
                const next = new Set(prev);
                if (shouldExpand) {
                    for (const p of paths) next.add(p);
                } else {
                    for (const p of paths) next.delete(p);
                }
                return Array.from(next);
            });
        },
        [setExpanded],
    );

    return { expandedSet, setMany, toggle };
};

export interface PlaylistNavigationState {
    currentName: string | undefined;
    enter: (name: string) => void;
    goUp: () => void;
    pathStack: string[];
}

export const usePlaylistNavigationState = (): PlaylistNavigationState => {
    const [pathStack, setPathStack] = useState<string[]>([]);
    const enter = useCallback((name: string) => setPathStack((prev) => [...prev, name]), []);
    const goUp = useCallback(() => setPathStack((prev) => prev.slice(0, -1)), []);
    return {
        currentName: pathStack[pathStack.length - 1],
        enter,
        goUp,
        pathStack,
    };
};

export type PlaylistFolderViewState = {
    foldersEnabled: boolean;
    folderView: 'navigation' | 'single' | 'tree';
    tree: TreeNode[];
    treeStyle: CSSProperties;
};

export const usePlaylistFolderViewState = (items: Playlist[]): PlaylistFolderViewState => {
    const foldersEnabled = useSidebarPlaylistFolders();
    const folderView = useSidebarPlaylistFolderView();
    const separator = useSidebarPlaylistFolderSeparator();
    const treeIndent = useSidebarPlaylistFolderTreeIndent();
    const treeLineColor = useSidebarPlaylistFolderTreeLineColor();

    const tree = useMemo(
        () => buildPlaylistTree(items, foldersEnabled ? separator : '', folderView === 'single'),
        [items, foldersEnabled, separator, folderView],
    );

    const treeStyle = useMemo<CSSProperties>(
        () => ({
            ...(typeof treeIndent === 'number'
                ? { ['--playlist-folder-tree-indent' as never]: `${treeIndent}px` }
                : {}),
            ...(treeLineColor
                ? { ['--playlist-folder-tree-line-color' as never]: treeLineColor }
                : {}),
        }),
        [treeIndent, treeLineColor],
    );

    return { foldersEnabled, folderView, tree, treeStyle };
};

interface PlaylistFolderViewsProps extends PlaylistFolderViewState {
    allPlaylists: Playlist[];
    expandedSet: Set<string>;
    navigation: PlaylistNavigationState;
    onContextMenu: (e: MouseEvent<HTMLAnchorElement>, item: Playlist) => void;
    onReorder: (sourceIds: string[], targetId: string, edge: 'bottom' | 'top' | null) => void;
    onToggleFolder: (path: string) => void;
}

export const PlaylistFolderViews = (props: PlaylistFolderViewsProps) => {
    const {
        allPlaylists,
        expandedSet,
        foldersEnabled,
        folderView,
        navigation,
        onContextMenu,
        onReorder,
        onToggleFolder,
        tree,
        treeStyle,
    } = props;
    const navigate = foldersEnabled && folderView === 'navigation';
    const nested = foldersEnabled && folderView === 'tree';
    const renderNode = (node: TreeNode): ReactElement => {
        if (node.type === 'leaf') {
            return (
                <PlaylistRowButton
                    item={node.item}
                    key={node.item.id}
                    name={node.displayName}
                    onContextMenu={onContextMenu}
                    onReorder={onReorder}
                    to={node.item.id}
                />
            );
        }
        const { children, leafCount, name, path } = node;
        const header = { allPlaylists, folderPath: path, leafCount, name };
        if (navigate) {
            return (
                <PlaylistFolderHeader
                    {...header}
                    key={`navfolder:${path}`}
                    onClick={() => navigation.enter(name)}
                    variant="nav"
                />
            );
        }
        const isOpen = expandedSet.has(path);
        return (
            <PlaylistFolder folderPath={path} key={`folder:${path}`}>
                <PlaylistFolderHeader
                    {...header}
                    isOpen={isOpen}
                    onClick={() => onToggleFolder(path)}
                    variant="header"
                />
                <PlaylistFolderCollapse
                    className={nested ? styles.treeChildren : styles.children}
                    open={isOpen}
                >
                    {children.map((child) =>
                        nested ? (
                            <div
                                className={styles.treeBranch}
                                key={
                                    child.type === 'leaf'
                                        ? `leaf:${child.item.id}`
                                        : `folder:${child.path}`
                                }
                            >
                                {renderNode(child)}
                            </div>
                        ) : (
                            renderNode(child)
                        ),
                    )}
                </PlaylistFolderCollapse>
            </PlaylistFolder>
        );
    };
    if (navigate)
        return (
            <div className={styles.navigation}>
                {visiblePlaylistNodes(tree, navigation.pathStack).map(renderNode)}
            </div>
        );
    return nested ? (
        <div style={treeStyle}>{tree.map(renderNode)}</div>
    ) : (
        <>{tree.map(renderNode)}</>
    );
};
