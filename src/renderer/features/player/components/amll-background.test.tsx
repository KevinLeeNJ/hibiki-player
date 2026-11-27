// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AmllBackground } from './amll-background';

const captured = vi.hoisted(() => ({ props: [] as Array<{ playing?: boolean }> }));

vi.mock('@applemusic-like-lyrics/react', () => ({
    BackgroundRender: (props: { playing?: boolean }) => {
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
            expect(captured.props.at(-1)?.playing).toBe(true);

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
