// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useAlbumArtFrame } from '/@/renderer/features/player/components/use-album-art-frame';
import { createPlayerControls } from '/@/renderer/features/player/context/player-controls';
import { usePlayerActions } from '/@/renderer/store/player.store';

vi.mock('/@/renderer/utils/logger', () => ({ logger: { debug: vi.fn() } }));
vi.mock('idb-keyval', () => ({
    delMany: vi.fn(),
    getMany: vi.fn(async () => []),
    setMany: vi.fn(),
}));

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
});
