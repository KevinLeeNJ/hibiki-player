// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AmllBackground } from '/@/renderer/features/player/components/amll-background';

const captured = vi.hoisted(() => ({
    props: [] as Array<{
        flowSpeed?: number;
        fps?: number;
        playing?: boolean;
        renderScale?: number;
    }>,
}));

vi.mock('@applemusic-like-lyrics/react', () => ({
    BackgroundRender: (props: {
        flowSpeed?: number;
        fps?: number;
        playing?: boolean;
        renderScale?: number;
    }) => {
        captured.props.push(props);
        return null;
    },
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    useItemImageUrl: () => 'https://example.invalid/cover.jpg',
}));

vi.mock('/@/renderer/store', () => ({
    usePlayerSong: () => ({ imageId: 'img-1' }),
    usePlayerStoreBase: (selector: (s: { player: { status: string } }) => unknown) =>
        selector({ player: { status: 'playing' } }),
}));

beforeEach(() => {
    captured.props.length = 0;
});

afterEach(() => {
    cleanup();
});

describe('AmllBackground visibility pause', () => {
    it('pauses WebGL fluid rendering while the window is hidden and resumes when visible', () => {
        const hidden = vi.spyOn(document, 'hidden', 'get');
        hidden.mockReturnValue(false);
        try {
            render(<AmllBackground />);
            expect(captured.props.at(-1)).toMatchObject({
                flowSpeed: 2,
                fps: 30,
                playing: true,
                renderScale: 0.5,
            });

            hidden.mockReturnValue(true);
            act(() => {
                document.dispatchEvent(new Event('visibilitychange'));
            });
            expect(captured.props.at(-1)?.playing).toBe(false);

            hidden.mockReturnValue(false);
            act(() => {
                document.dispatchEvent(new Event('visibilitychange'));
            });
            expect(captured.props.at(-1)?.playing).toBe(true);
        } finally {
            hidden.mockRestore();
        }
    });
});
