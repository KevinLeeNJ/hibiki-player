// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';

vi.mock('/@/renderer/store', () => ({
    useAppStore: (selector: (state: { commandPalette: { opened: boolean } }) => unknown) =>
        selector({ commandPalette: { opened: false } }),
}));

const dispatchSpace = (target: EventTarget) => {
    const event = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        code: 'Space',
        key: ' ',
    });
    target.dispatchEvent(event);
    return event;
};

describe('useHotkeys', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('triggers Space hotkey on non-interactive targets and prevents default', () => {
        const handler = vi.fn();
        renderHook(() => useHotkeys([['space', handler]]));

        const event = dispatchSpace(document.body);

        expect(handler).toHaveBeenCalledTimes(1);
        expect(event.defaultPrevented).toBe(true);
    });

    it('ignores Space hotkey when an <input> is focused', () => {
        const handler = vi.fn();
        renderHook(() => useHotkeys([['space', handler]]));

        const input = document.createElement('input');
        document.body.appendChild(input);
        input.focus();

        const event = dispatchSpace(input);

        expect(handler).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
    });

    it('ignores Space hotkey when a <button> is focused so Space activates the button', () => {
        const handler = vi.fn();
        renderHook(() => useHotkeys([['space', handler]]));

        const button = document.createElement('button');
        document.body.appendChild(button);
        button.focus();

        const event = dispatchSpace(button);

        expect(handler).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
    });

    it('ignores global hotkeys when a [role="dialog"] is open', () => {
        const spaceHandler = vi.fn();
        const keyHandler = vi.fn();
        renderHook(() =>
            useHotkeys([
                ['space', spaceHandler],
                ['k', keyHandler],
            ]),
        );

        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'dialog');
        document.body.appendChild(dialog);

        const spaceEvent = dispatchSpace(document.body);
        const keyEvent = new KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            code: 'KeyK',
            key: 'k',
        });
        document.body.dispatchEvent(keyEvent);

        expect(spaceHandler).not.toHaveBeenCalled();
        expect(spaceEvent.defaultPrevented).toBe(false);
        expect(keyHandler).not.toHaveBeenCalled();
        expect(keyEvent.defaultPrevented).toBe(false);
    });
});
