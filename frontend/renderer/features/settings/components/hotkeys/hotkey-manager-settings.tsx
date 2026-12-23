import clsx from 'clsx';
import { ChangeEvent, KeyboardEvent, memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './hotkeys-manager-settings.module.css';

import { CollapsibleAdvanced } from '/@/renderer/features/settings/components/primitives/collapsible-advanced';
import { SettingCard } from '/@/renderer/features/settings/components/primitives/setting-card';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { BindingActions, useHotkeySettings, useSettingsStoreActions } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Icon } from '/@/shared/components/icon/icon';
import {
    keyboardCodeToHotkeyKey,
    MODIFIER_KEY_CODES,
} from '/@/shared/utils/keyboard-code-to-hotkey';

const ipc = isDesktop() ? (getDesktopBridge()?.ipc ?? null) : null;

const BINDING_CONTEXT_MAP: Record<BindingActions, string> = {
    browserBack: 'browserBack',
    browserForward: 'browserForward',
    favoriteCurrentAdd: 'favoriteCurrentSong',
    favoriteCurrentRemove: 'unfavoriteCurrentSong',
    favoriteCurrentToggle: 'toggleCurrentSongFavorite',
    favoritePreviousAdd: 'favoritePreviousSong',
    favoritePreviousRemove: 'unfavoritePreviousSong',
    favoritePreviousToggle: 'togglePreviousSongFavorite',
    globalSearch: 'globalSearch',
    listNavigateToPage: 'listNavigateToPage',
    listPlayDefault: 'listPlayDefault',
    listPlayLast: 'listPlayLast',
    listPlayNext: 'listPlayNext',
    listPlayNow: 'listPlayNow',
    listShowPlayingSong: 'listShowPlayingSong',
    localSearch: 'localSearch',
    navigateHome: 'navigateHome',
    next: 'playbackNext',
    nextAlbum: 'playbackNextAlbum',
    pause: 'playbackPause',
    play: 'playbackPlay',
    playPause: 'playbackPlayPause',
    previous: 'playbackPrevious',
    previousAlbum: 'playbackPreviousAlbum',
    rate0: 'rate0',
    rate1: 'rate1',
    rate2: 'rate2',
    rate3: 'rate3',
    rate4: 'rate4',
    rate5: 'rate5',
    skipBackward: 'skipBackward',
    skipForward: 'skipForward',
    stop: 'playbackStop',
    toggleFullscreenPlayer: 'toggleFullScreenPlayer',
    toggleQueue: 'toggleQueue',
    toggleRepeat: 'toggleRepeat',
    toggleShuffle: 'toggleShuffle',
    volumeDown: 'volumeDown',
    volumeMute: 'volumeMute',
    volumeUp: 'volumeUp',
    zoomIn: 'zoomIn',
    zoomOut: 'zoomOut',
};

interface HotkeyGroupDef {
    collapsible?: boolean;
    id: string;
    keys: BindingActions[];
    titleKey: string;
}

const HOTKEY_GROUPS: HotkeyGroupDef[] = [
    {
        id: 'playback',
        keys: [
            BindingActions.PLAY_PAUSE,
            BindingActions.PLAY,
            BindingActions.PAUSE,
            BindingActions.STOP,
            BindingActions.NEXT,
            BindingActions.PREVIOUS,
            BindingActions.NEXT_ALBUM,
            BindingActions.PREVIOUS_ALBUM,
            BindingActions.SKIP_FORWARD,
            BindingActions.SKIP_BACKWARD,
            BindingActions.VOLUME_UP,
            BindingActions.VOLUME_DOWN,
            BindingActions.MUTE,
            BindingActions.SHUFFLE,
            BindingActions.TOGGLE_REPEAT,
        ],
        titleKey: 'setting.hotkeyGroups.playback',
    },
    {
        id: 'navigation',
        keys: [
            BindingActions.GLOBAL_SEARCH,
            BindingActions.LOCAL_SEARCH,
            BindingActions.NAVIGATE_HOME,
            BindingActions.BROWSER_BACK,
            BindingActions.BROWSER_FORWARD,
            BindingActions.TOGGLE_FULLSCREEN_PLAYER,
            BindingActions.TOGGLE_QUEUE,
        ],
        titleKey: 'setting.hotkeyGroups.navigation',
    },
    {
        id: 'list',
        keys: [
            BindingActions.LIST_PLAY_DEFAULT,
            BindingActions.LIST_PLAY_NOW,
            BindingActions.LIST_PLAY_NEXT,
            BindingActions.LIST_PLAY_LAST,
            BindingActions.LIST_NAVIGATE_TO_PAGE,
            BindingActions.LIST_SHOW_PLAYING_SONG,
        ],
        titleKey: 'setting.hotkeyGroups.list',
    },
    {
        id: 'favoritesAndView',
        keys: [
            BindingActions.FAVORITE_CURRENT_TOGGLE,
            BindingActions.FAVORITE_CURRENT_ADD,
            BindingActions.FAVORITE_CURRENT_REMOVE,
            BindingActions.FAVORITE_PREVIOUS_TOGGLE,
            BindingActions.FAVORITE_PREVIOUS_ADD,
            BindingActions.FAVORITE_PREVIOUS_REMOVE,
            BindingActions.ZOOM_IN,
            BindingActions.ZOOM_OUT,
        ],
        titleKey: 'setting.hotkeyGroups.favoritesAndView',
    },
    {
        collapsible: true,
        id: 'ratings',
        keys: [
            BindingActions.RATE_0,
            BindingActions.RATE_1,
            BindingActions.RATE_2,
            BindingActions.RATE_3,
            BindingActions.RATE_4,
            BindingActions.RATE_5,
        ],
        titleKey: 'setting.hotkeyGroups.ratings',
    },
];

export const HotkeyManagerSettings = memo(() => {
    const { t } = useTranslation();
    const { bindings } = useHotkeySettings();
    const { setSettings } = useSettingsStoreActions();
    const [selected, setSelected] = useState<BindingActions | null>(null);
    const { search: keyword } = useSettingSearchStore();
    const desktop = isDesktop();

    const getBindingLabel = useCallback(
        (binding: BindingActions): string =>
            t('setting.hotkey', { context: BINDING_CONTEXT_MAP[binding] }),
        [t],
    );

    const handleRecordKeyDown = useCallback(
        (binding: BindingActions, e: KeyboardEvent<HTMLButtonElement>) => {
            if (selected !== binding) return;
            e.preventDefault();
            e.stopPropagation();

            if (e.code === 'Escape') {
                setSelected(null);
                return;
            }

            if (MODIFIER_KEY_CODES.has(e.code)) {
                return;
            }

            const keys: string[] = [];
            if (e.ctrlKey) keys.push('mod');
            if (e.altKey) keys.push('alt');
            if (e.shiftKey) keys.push('shift');
            if (e.metaKey) keys.push('meta');

            const hotkeyKey = keyboardCodeToHotkeyKey(e.code);
            if (!hotkeyKey) return;
            keys.push(hotkeyKey);

            const bindingString = keys.join('+');
            const updatedBindings = {
                ...bindings,
                [binding]: { ...bindings[binding], hotkey: bindingString },
            };

            setSettings({ hotkeys: { bindings: updatedBindings } });
            ipc?.send('set-global-shortcuts', updatedBindings);
            setSelected(null);
        },
        [bindings, selected, setSettings],
    );

    const handleSetGlobalHotkey = useCallback(
        (binding: BindingActions, e: ChangeEvent<HTMLInputElement>) => {
            const updatedBindings = {
                ...bindings,
                [binding]: { ...bindings[binding], isGlobal: e.currentTarget.checked },
            };

            setSettings({ hotkeys: { bindings: updatedBindings } });
            ipc?.send('set-global-shortcuts', updatedBindings);
        },
        [bindings, setSettings],
    );

    const handleClearHotkey = useCallback(
        (binding: BindingActions) => {
            const updatedBindings = {
                ...bindings,
                [binding]: { ...bindings[binding], hotkey: '', isGlobal: false },
            };

            setSettings({ hotkeys: { bindings: updatedBindings } });
            ipc?.send('set-global-shortcuts', updatedBindings);
            if (selected === binding) {
                setSelected(null);
            }
        },
        [bindings, selected, setSettings],
    );

    const duplicateHotkeys = useMemo(() => {
        const counts = new Map<string, number>();
        for (const entry of Object.values(bindings)) {
            if (!entry?.hotkey) continue;
            counts.set(entry.hotkey, (counts.get(entry.hotkey) ?? 0) + 1);
        }
        return new Set(
            Array.from(counts.entries())
                .filter(([, count]) => count > 1)
                .map(([hotkey]) => hotkey),
        );
    }, [bindings]);

    const normalizedKeyword = keyword.trim().toLocaleLowerCase();

    const visibleGroups = useMemo(() => {
        return HOTKEY_GROUPS.map((group) => {
            const groupTitle = t(group.titleKey);
            const groupMatches =
                normalizedKeyword !== '' &&
                groupTitle.toLocaleLowerCase().includes(normalizedKeyword);
            const keys = group.keys.filter((key) => {
                if (!(key in bindings)) return false;
                if (normalizedKeyword === '' || groupMatches) return true;
                const label = getBindingLabel(key).toLocaleLowerCase();
                const value = (bindings[key]?.hotkey ?? '').toLocaleLowerCase();
                return label.includes(normalizedKeyword) || value.includes(normalizedKeyword);
            });
            return { ...group, keys, title: groupTitle };
        }).filter((g) => g.keys.length > 0);
    }, [bindings, getBindingLabel, normalizedKeyword, t]);

    if (visibleGroups.length === 0) {
        return null;
    }

    const renderGroupBody = (keys: BindingActions[]) => (
        <div className={styles.group}>
            <div className={clsx(styles.groupHeader, !desktop && styles.groupHeaderWeb)}>
                <span>{t('setting.hotkeyColumns.action')}</span>
                <span>{t('setting.hotkeyColumns.shortcut')}</span>
                {desktop && (
                    <span className={styles.colCenter}>{t('setting.hotkeyColumns.global')}</span>
                )}
                <span />
            </div>
            {keys.map((binding) => {
                const entry = bindings[binding];
                const isRecording = selected === binding;
                const isDuplicate = Boolean(entry.hotkey && duplicateHotkeys.has(entry.hotkey));
                const label = getBindingLabel(binding);

                return (
                    <div
                        className={clsx(styles.row, !desktop && styles.rowWeb)}
                        key={`hotkey-${binding}`}
                    >
                        <span className={styles.actionLabel}>{label}</span>
                        <button
                            aria-label={`${label}: ${entry.hotkey || t('setting.hotkeyUnassigned')}`}
                            aria-pressed={isRecording}
                            className={clsx(
                                styles.shortcutInput,
                                isRecording && styles.shortcutRecording,
                                !isRecording && isDuplicate && styles.shortcutDuplicate,
                                !isRecording && !entry.hotkey && styles.shortcutEmpty,
                            )}
                            data-testid={`hotkey-btn-${binding}`}
                            onBlur={() => setSelected((prev) => (prev === binding ? null : prev))}
                            onClick={() => setSelected(isRecording ? null : binding)}
                            onKeyDown={(e) => handleRecordKeyDown(binding, e)}
                            type="button"
                        >
                            <span className={styles.shortcutText}>
                                {isRecording
                                    ? t('setting.hotkeyPressKeys')
                                    : entry.hotkey || t('setting.hotkeyUnassigned')}
                            </span>
                            <Icon icon="keyboard" size="sm" />
                        </button>
                        {desktop && (
                            <div className={styles.globalCell}>
                                {entry.allowGlobal && (
                                    <Checkbox
                                        aria-label={`${label} ${t('setting.hotkeyColumns.global')}`}
                                        checked={entry.isGlobal}
                                        disabled={!entry.hotkey}
                                        onChange={(e) => handleSetGlobalHotkey(binding, e)}
                                        size="sm"
                                    />
                                )}
                            </div>
                        )}
                        <div className={styles.clearCell}>
                            {entry.hotkey && (
                                <ActionIcon
                                    aria-label={t('common.clear', { defaultValue: 'Clear' })}
                                    data-testid={`hotkey-clear-${binding}`}
                                    icon="x"
                                    iconProps={{ color: 'error', size: 'sm' }}
                                    onClick={() => handleClearHotkey(binding)}
                                    size="xs"
                                    variant="subtle"
                                />
                            )}
                        </div>
                    </div>
                );
            })}
        </div>
    );

    return (
        <div className={styles.root}>
            {visibleGroups.map((group) =>
                group.collapsible ? (
                    <CollapsibleAdvanced
                        count={group.keys.length}
                        defaultOpen={normalizedKeyword.length > 0}
                        key={`${group.id}-${normalizedKeyword.length > 0 ? 'open' : 'closed'}`}
                        label={group.title}
                    >
                        {renderGroupBody(group.keys)}
                    </CollapsibleAdvanced>
                ) : (
                    <SettingCard key={group.id} title={group.title}>
                        {renderGroupBody(group.keys)}
                    </SettingCard>
                ),
            )}
        </div>
    );
});
