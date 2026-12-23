// @vitest-environment jsdom
import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { CenterControls } from '/@/renderer/features/player/components/center-controls';
import { MobileFullscreenPlayerControls } from '/@/renderer/features/player/components/mobile-fullscreen-player-controls';

const player = vi.hoisted(() => ({
    mediaNext: vi.fn(),
    mediaPrevious: vi.fn(),
    mediaSkipBackward: vi.fn(),
    mediaSkipForward: vi.fn(),
    mediaTogglePlayPause: vi.fn(),
}));
vi.mock('/@/renderer/features/player/context/player-context', () => ({ usePlayer: () => player }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: String }) }));
vi.mock('/@/renderer/store', () => ({
    useButtonSize: () => 20,
    usePlayerRepeat: () => 0,
    usePlayerShuffle: () => 0,
    usePlayerSongProperties: () => ({ id: 'song' }),
    usePlayerStatus: () => 0,
    useSkipButtons: () => ({ enabled: false }),
}));
vi.mock('/@/renderer/features/player/components/player-button', () => ({
    MainPlayButton: ({ disabled, onClick, style }: ButtonHTMLAttributes<HTMLButtonElement>) => (
        <button disabled={disabled} onClick={onClick} style={style}>
            play
        </button>
    ),
    PlayerButton: ({
        icon,
        onClick,
    }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: ReactNode }) => (
        <button onClick={onClick}>{icon}</button>
    ),
}));
vi.mock('/@/shared/components/icon/icon', () => ({ Icon: ({ icon }: { icon: string }) => icon }));
vi.mock('/@/shared/components/stack/stack', () => ({ Stack: () => null }));
vi.mock('/@/shared/components/text/text', () => ({ Text: () => null }));
vi.mock('/@/renderer/features/player/components/playerbar-slider', () => ({
    PlayerbarSlider: () => null,
}));
vi.mock('/@/renderer/features/player/components/shuffle-all-modal', () => ({
    openShuffleAllModal: vi.fn(),
}));

afterEach(cleanup);
const buttons = () => screen.getAllByRole('button').map((button) => button.textContent);
it('respects the desktop skip setting and forwards album navigation modifiers', () => {
    render(<CenterControls />);
    expect(buttons()).toEqual([
        'mediaStop',
        'mediaShuffle',
        'mediaPrevious',
        'play',
        'mediaNext',
        'mediaRepeat',
        'mediaRandom',
    ]);
    fireEvent.click(screen.getByText('mediaPrevious'), { altKey: true });
    fireEvent.click(screen.getByText('mediaNext'));
    fireEvent.click(screen.getByText('play'));
    expect(player.mediaPrevious).toHaveBeenCalledWith(true);
    expect(player.mediaNext).toHaveBeenCalledWith(false);
    expect(player.mediaTogglePlayPause).toHaveBeenCalledOnce();
});
it('always offers mobile skips and disables play without a song', () => {
    render(<MobileFullscreenPlayerControls />);
    expect(buttons()).toEqual([
        'mediaPrevious',
        'mediaStepBackward',
        'play',
        'mediaStepForward',
        'mediaNext',
    ]);
    expect(screen.getByText('play').hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('play').style.width).toBe('50px');
    fireEvent.click(screen.getByText('mediaStepForward'));
    expect(player.mediaSkipForward).toHaveBeenCalledOnce();
});
