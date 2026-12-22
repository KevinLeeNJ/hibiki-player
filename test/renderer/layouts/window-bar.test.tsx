// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { WindowBar } from '/@/renderer/layouts/window-bar';
import { Platform, PlayerStatus } from '/@/shared/types/types';

const fixture = vi.hoisted(() => {
    const state = {
        windowBarStyle: 'macos' as Platform,
    };
    vi.stubGlobal('api', {
        browser: {
            exit: vi.fn(),
            maximize: vi.fn(),
            minimize: vi.fn(),
            unmaximize: vi.fn(),
        },
        localSettings: {
            env: { START_MAXIMIZED: false },
            get: vi.fn().mockResolvedValue(false),
        },
        utils: {
            isLinux: () => state.windowBarStyle === Platform.LINUX,
            isMacOS: () => state.windowBarStyle === Platform.MACOS,
            isWindows: () => state.windowBarStyle === Platform.WINDOWS,
        },
    });
    return state;
});

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('/@/renderer/store', () => ({
    useAppStore: (selector: (state: { privateMode: boolean }) => boolean) =>
        selector({ privateMode: false }),
    usePlayerData: () => ({
        currentSong: { artistName: 'Artist', name: 'Track' },
        index: 0,
        queueLength: 1,
    }),
    usePlayerStatus: () => PlayerStatus.PLAYING,
    useWindowBarStyle: () => fixture.windowBarStyle,
    useWindowBarTrackinfo: () => true,
}));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children, className }: { children: React.ReactNode; className?: string }) => (
        <span className={className}>{children}</span>
    ),
}));

beforeEach(() => {
    fixture.windowBarStyle = Platform.MACOS;
    vi.stubGlobal('api', {
        browser: {
            exit: vi.fn(),
            maximize: vi.fn(),
            minimize: vi.fn(),
            unmaximize: vi.fn(),
        },
        localSettings: {
            env: { START_MAXIMIZED: false },
            get: vi.fn().mockResolvedValue(false),
        },
        utils: {
            isLinux: () => fixture.windowBarStyle === Platform.LINUX,
            isMacOS: () => fixture.windowBarStyle === Platform.MACOS,
            isWindows: () => fixture.windowBarStyle === Platform.WINDOWS,
        },
    });
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

it('renders macOS overlay titlebar without custom PNG traffic light buttons', () => {
    const { container, getByText } = render(<WindowBar />);
    expect(getByText(/Track — Artist — Hibiki/)).toBeTruthy();
    expect(container.querySelector('#close-button')).toBeNull();
    expect(container.querySelector('#min-button')).toBeNull();
    expect(container.querySelector('#max-button')).toBeNull();
});

it('renders Windows custom controls on Windows platform', () => {
    fixture.windowBarStyle = Platform.WINDOWS;
    const { container, getByText } = render(<WindowBar />);
    expect(getByText(/Track — Artist — Hibiki/)).toBeTruthy();
    expect(container.querySelectorAll('[role="button"]').length).toBe(3);
});

it('omits custom window bar on Linux native frame and Web', () => {
    fixture.windowBarStyle = Platform.LINUX;
    const linuxRender = render(<WindowBar />);
    expect(linuxRender.container.firstChild).toBeNull();

    cleanup();
    fixture.windowBarStyle = Platform.WEB;
    const webRender = render(<WindowBar />);
    expect(webRender.container.firstChild).toBeNull();
});

it('enforces Liquid Glass transparency, hover/focus tokens, and hairline borders in shell CSS', () => {
    const rendererDir = resolve(process.cwd(), 'frontend/renderer');
    const windowBarCss = readFileSync(
        resolve(rendererDir, 'layouts/window-bar.module.css'),
        'utf8',
    );
    const windowControlsCss = readFileSync(
        resolve(rendererDir, 'features/window-controls/components/window-controls.module.css'),
        'utf8',
    );
    const sideDrawerQueueCss = readFileSync(
        resolve(rendererDir, 'layouts/default-layout/side-drawer-queue.module.css'),
        'utf8',
    );

    expect(windowBarCss).toContain('var(--lg-surface-hover');
    expect(windowBarCss).toContain('var(--lg-ease-fluid');
    expect(windowBarCss).toContain('outline: 2px solid var(--lg-ink');
    expect(windowBarCss).not.toContain('rgb(125 125 125 / 30%)');

    expect(windowControlsCss).toContain('background-color: transparent;');
    expect(windowControlsCss).toContain('var(--lg-surface-hover');
    expect(windowControlsCss).toContain('outline: 2px solid var(--lg-ink');
    expect(windowControlsCss).not.toContain('rgb(125 125 125 / 30%)');

    expect(sideDrawerQueueCss).not.toContain('--theme-generic-border-color');
    expect(sideDrawerQueueCss).not.toContain('3px solid');
});
