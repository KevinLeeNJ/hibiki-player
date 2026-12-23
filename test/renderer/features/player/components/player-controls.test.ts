// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useAlbumArtFrame } from '/@/renderer/features/player/components/use-album-art-frame';
import {
    bindWaveformDrag,
    waveformDelayMs,
} from '/@/renderer/features/player/components/waveform-drag';
import { createPlayerControls } from '/@/renderer/features/player/context/player-controls';
import { usePlayerActions } from '/@/renderer/store/player.store';

vi.mock('/@/renderer/utils/logger', () => ({ logger: { debug: vi.fn() } }));
vi.mock('idb-keyval', () => ({ del: vi.fn(), get: vi.fn(), set: vi.fn() }));

describe('player controls', () => {
    it('forwards transport and drop arguments in store order without passing click events as offsets', () => {
        const { result } = renderHook(() => usePlayerActions());
        const actions = {
            ...result.current,
            mediaPlay: vi.fn(),
            mediaSkipForward: vi.fn(),
            mediaStop: vi.fn(),
            moveSelectedTo: vi.fn(),
        };
        const controls = createPlayerControls(actions);
        controls.moveSelectedTo([], 'top', 'song', true);
        expect(actions.moveSelectedTo).toHaveBeenCalledWith([], 'song', 'top', true);
        controls.mediaPlay();
        expect(actions.mediaPlay).toHaveBeenCalledWith(undefined);
        controls.mediaStop({ reset: true });
        expect(actions.mediaStop).toHaveBeenCalledWith({ reset: true });
        Reflect.apply(controls.mediaSkipForward, null, [new MouseEvent('click')]);
        expect(actions.mediaSkipForward).toHaveBeenCalledWith();
    });

    it('switches the visible art and explicit flag as a single frame on each song change', () => {
        const { rerender, result } = renderHook(
            ({ explicit, id }) => useAlbumArtFrame(id, id + '.jpg', explicit),
            { initialProps: { explicit: false, id: 'a' } },
        );
        expect(result.current).toEqual({ explicit: false, key: 'top-a', url: 'a.jpg' });
        rerender({ explicit: true, id: 'b' });
        expect(result.current).toEqual({ explicit: true, key: 'bottom-b', url: 'b.jpg' });
        rerender({ explicit: false, id: 'a' });
        expect(result.current).toEqual({ explicit: false, key: 'top-a', url: 'a.jpg' });
    });

    it('previews mouse and touch position and commits once per completed drag', () => {
        const container = document.createElement('div');
        vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 100, 20));
        const wave = { getCurrentTime: () => 80, getDuration: vi.fn(() => 100), seekTo: vi.fn() };
        const handlers = { end: vi.fn(), preview: vi.fn(), start: vi.fn() };
        const unbind = bindWaveformDrag(container, wave, handlers);
        try {
            container.dispatchEvent(new MouseEvent('mousedown', { clientX: 0 }));
            document.dispatchEvent(new MouseEvent('mousemove', { clientX: 90 }));
            document.dispatchEvent(new MouseEvent('mouseup'));
            document.dispatchEvent(new MouseEvent('mouseup'));
            expect(wave.seekTo.mock.calls).toEqual([[0], [0.8]]);
            expect(handlers.end.mock.calls).toEqual([[80]]);
            const touch = (type: string, clientX: number) =>
                Object.assign(new Event(type, { cancelable: true }), { touches: [{ clientX }] });
            container.dispatchEvent(touch('touchstart', 60));
            const move = touch('touchmove', 130);
            container.dispatchEvent(move);
            expect(move.defaultPrevented).toBe(true);
            expect(handlers.preview).toHaveBeenLastCalledWith(100, 130, 20);
            container.dispatchEvent(new Event('touchend'));
            expect(handlers.end.mock.calls).toEqual([[80], [100]]);
            wave.getDuration.mockReturnValue(Infinity);
            container.dispatchEvent(new MouseEvent('mousedown'));
            expect(handlers.start).toHaveBeenCalledTimes(2);
        } finally {
            unbind();
        }
        wave.getDuration.mockReturnValue(100);
        container.dispatchEvent(new MouseEvent('mousedown'));
        expect(handlers.start).toHaveBeenCalledTimes(2);
    });
});

it('starts web waveforms immediately unless a delay was requested', () => {
    expect(waveformDelayMs()).toBe(0);
    expect(waveformDelayMs(0)).toBe(0);
    expect(waveformDelayMs(1.5)).toBe(1500);
});
