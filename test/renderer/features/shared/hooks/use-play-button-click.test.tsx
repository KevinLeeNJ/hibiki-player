// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import { usePlayButtonClick } from '/@/renderer/features/shared/hooks/use-play-button-click';

function TestPlayButton({
    disabled,
    onClick,
    onLongPress,
}: {
    disabled?: boolean;
    onClick: () => void;
    onLongPress: () => void;
}) {
    const { handlers, props } = usePlayButtonClick({ disabled, onClick, onLongPress });

    return (
        <button type="button" {...handlers} {...props}>
            Play
        </button>
    );
}

describe('usePlayButtonClick', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    it('invokes onClick on short press without invoking onLongPress', () => {
        const onClick = vi.fn();
        const onLongPress = vi.fn();

        render(<TestPlayButton onClick={onClick} onLongPress={onLongPress} />);
        const button = screen.getByRole('button', { name: 'Play' });

        fireEvent.mouseDown(button, { button: 0 });
        expect(button.getAttribute('data-pressing')).toBe('true');

        act(() => {
            vi.advanceTimersByTime(150);
        });
        fireEvent.mouseUp(button);

        expect(onClick).toHaveBeenCalledTimes(1);
        expect(onLongPress).not.toHaveBeenCalled();
        expect(button.getAttribute('data-pressing')).toBeNull();
    });

    it('invokes onLongPress after 400ms hold without double-firing onClick on release', () => {
        const onClick = vi.fn();
        const onLongPress = vi.fn();

        render(<TestPlayButton onClick={onClick} onLongPress={onLongPress} />);
        const button = screen.getByRole('button', { name: 'Play' });

        fireEvent.mouseDown(button, { button: 0 });
        expect(button.getAttribute('data-pressing')).toBe('true');

        act(() => {
            vi.advanceTimersByTime(400);
        });

        expect(onLongPress).toHaveBeenCalledTimes(1);
        expect(button.getAttribute('data-pressing')).toBeNull();

        fireEvent.mouseUp(button);
        fireEvent.click(button);

        expect(onLongPress).toHaveBeenCalledTimes(1);
        expect(onClick).not.toHaveBeenCalled();
    });

    it('prevents onClick and onLongPress when disabled', () => {
        const onClick = vi.fn();
        const onLongPress = vi.fn();

        render(<TestPlayButton disabled onClick={onClick} onLongPress={onLongPress} />);
        const button = screen.getByRole('button', { name: 'Play' });

        expect(button).toHaveProperty('disabled', true);
        fireEvent.mouseDown(button, { button: 0 });
        act(() => {
            vi.advanceTimersByTime(450);
        });
        fireEvent.mouseUp(button);
        fireEvent.click(button);

        expect(onClick).not.toHaveBeenCalled();
        expect(onLongPress).not.toHaveBeenCalled();
    });
});
