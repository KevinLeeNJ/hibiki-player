import { useMemo } from 'react';

import { HotkeyItem, useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { useHotkeySettings, usePlayerActions } from '/@/renderer/store';

export const usePlaybackHotkeys = () => {
    const { bindings } = useHotkeySettings();
    const {
        mediaNext,
        mediaPause,
        mediaPlay,
        mediaPrevious,
        mediaSkipBackward,
        mediaSkipForward,
        mediaStop,
        mediaTogglePlayPause,
        toggleRepeat,
        toggleShuffle,
    } = usePlayerActions();

    const playbackHotkeysItems = useMemo(() => {
        const hotkeyItems: HotkeyItem[] = [];

        const bindingHandlers: Array<{
            binding: (typeof bindings)[keyof typeof bindings];
            handler: () => void;
        }> = [
            { binding: bindings.next, handler: () => mediaNext(false) },
            { binding: bindings.nextAlbum, handler: () => mediaNext(true) },
            { binding: bindings.pause, handler: () => mediaPause() },
            { binding: bindings.play, handler: () => mediaPlay() },
            { binding: bindings.playPause, handler: () => mediaTogglePlayPause() },
            { binding: bindings.previous, handler: () => mediaPrevious(false) },
            { binding: bindings.previousAlbum, handler: () => mediaPrevious(true) },
            { binding: bindings.skipBackward, handler: () => mediaSkipBackward() },
            { binding: bindings.skipForward, handler: () => mediaSkipForward() },
            { binding: bindings.stop, handler: () => mediaStop() },
            { binding: bindings.toggleRepeat, handler: () => toggleRepeat() },
            { binding: bindings.toggleShuffle, handler: () => toggleShuffle() },
        ];

        // Filter and map to hotkey items
        bindingHandlers.forEach(({ binding, handler }) => {
            if (!binding.isGlobal && binding.hotkey && binding.hotkey !== '') {
                hotkeyItems.push([binding.hotkey, handler]);
            }
        });

        return hotkeyItems;
    }, [
        bindings,
        mediaNext,
        mediaPause,
        mediaPlay,
        mediaPrevious,
        mediaSkipBackward,
        mediaSkipForward,
        mediaStop,
        mediaTogglePlayPause,
        toggleRepeat,
        toggleShuffle,
    ]);

    useHotkeys(playbackHotkeysItems);
};

export const PlaybackHotkeysHook = () => {
    usePlaybackHotkeys();
    return null;
};
