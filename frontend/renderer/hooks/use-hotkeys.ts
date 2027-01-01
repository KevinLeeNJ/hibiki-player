import {
    type HotkeyItem as MantineHotkeyItem,
    useHotkeys as useMantineHotkeys,
} from '@mantine/hooks';
import { useMemo } from 'react';

import { useAppStore } from '/@/renderer/store';
import { withPhysicalKeys } from '/@/shared/utils/hotkeys';

const EMPTY_HOTKEYS: MantineHotkeyItem[] = [];
const ACTIVE_DIALOG_SELECTOR = '[role="dialog"], [aria-modal="true"]';
const SPACE_IGNORED_SELECTOR = 'button, a, [role="button"], [role="menuitem"], [role="option"]';

const isSpaceHotkey = (hotkey: string): boolean => {
    const lower = hotkey.toLowerCase();
    return lower === ' ' || lower.trim() === 'space';
};

const hasActiveDialog = (): boolean =>
    typeof document !== 'undefined' && Boolean(document.querySelector(ACTIVE_DIALOG_SELECTOR));

export const useHotkeys = (
    hotkeys: MantineHotkeyItem[],
    tagsToIgnore?: string[],
    triggerOnContentEditable?: boolean,
) => {
    const commandPaletteOpened = useAppStore((state) => state.commandPalette.opened);
    const physicalHotkeys = useMemo<MantineHotkeyItem[]>(
        () =>
            withPhysicalKeys(hotkeys).map(([hotkey, handler, options]) => {
                const spaceBinding = isSpaceHotkey(hotkey);
                const shouldPreventDefault = options?.preventDefault !== false;

                return [
                    hotkey,
                    (event) => {
                        if (hasActiveDialog()) {
                            return;
                        }
                        if (
                            spaceBinding &&
                            document.activeElement?.matches(SPACE_IGNORED_SELECTOR)
                        ) {
                            return;
                        }
                        if (shouldPreventDefault) {
                            event.preventDefault();
                        }
                        handler(event);
                    },
                    { ...options, preventDefault: false },
                ];
            }),
        [hotkeys],
    );

    useMantineHotkeys(
        commandPaletteOpened ? EMPTY_HOTKEYS : physicalHotkeys,
        tagsToIgnore,
        triggerOnContentEditable,
    );
};

export type HotkeyItem = MantineHotkeyItem;
