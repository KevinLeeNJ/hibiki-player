// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('motion/react', () => ({
    AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('react-router', () => ({
    Outlet: () => <div data-testid="mobile-outlet" />,
}));
vi.mock('/@/renderer/features/context-menu/context-menu-controller', () => ({
    ContextMenuController: { Root: () => null },
}));
vi.mock('/@/renderer/features/player/components/full-screen-visualizer', () => ({
    FullScreenVisualizer: () => null,
}));
vi.mock('/@/renderer/features/player/components/full-screen-player', () => ({
    FullScreenPlayer: () => null,
}));
vi.mock('/@/renderer/features/sidebar/components/mobile-sidebar', () => ({
    MobileSidebar: () => null,
}));
vi.mock('/@/renderer/layouts/default-layout/player-bar', () => ({
    PlayerBar: () => <div data-testid="player-bar" />,
}));
vi.mock('/@/renderer/layouts/window-bar', () => ({
    WindowBar: () => <div data-testid="window-bar" />,
}));
vi.mock('/@/renderer/store', () => ({
    useFullScreenPlayerOverlayState: () => ({
        expanded: false,
        visualizerExpanded: false,
    }),
    useWindowBarStyle: () => 'windows',
}));
vi.mock('/@/shared/components/action-icon/action-icon', () => ({
    ActionIcon: () => <button type="button">menu</button>,
}));
vi.mock('/@/shared/components/drawer/drawer', () => ({
    Drawer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/spinner/spinner', () => ({
    Spinner: () => null,
}));
vi.mock('/@/shared/hooks/use-disclosure', () => ({
    useDisclosure: () => [false, { close: vi.fn(), open: vi.fn() }],
}));

import { MobileLayout } from '/@/renderer/layouts/mobile-layout/mobile-layout';

const readWorkspaceFile = (relativePath: string) =>
    readFileSync(resolve(process.cwd(), relativePath), 'utf-8');

describe('MobileLayout and responsive Liquid Glass contracts', () => {
    afterEach(cleanup);

    it('renders mobile shell content without duplicating LiquidGlassBackdrop', () => {
        render(<MobileLayout />);

        expect(screen.queryByTestId('liquid-glass-backdrop')).toBeNull();
        expect(screen.getByTestId('mobile-outlet')).toBeTruthy();
        expect(screen.getByTestId('player-bar')).toBeTruthy();
    });

    it('keeps narrow layout surfaces transparent and glass-styled inside @layer components', () => {
        const mobileLayoutCss = readWorkspaceFile(
            'frontend/renderer/layouts/mobile-layout/mobile-layout.module.css',
        );
        const mobilePlayerbarCss = readWorkspaceFile(
            'frontend/renderer/features/player/components/mobile-playerbar.module.css',
        );
        const mobileSidebarCss = readWorkspaceFile(
            'frontend/renderer/features/sidebar/components/mobile-sidebar.module.css',
        );
        const tokensCss = readWorkspaceFile('frontend/shared/styles/tokens.css');

        expect(tokensCss).toContain('--surface-canvas: transparent;');
        expect(mobileLayoutCss).toContain('@layer components');
        expect(mobileLayoutCss).toContain('background: var(--surface-canvas);');
        expect(mobileLayoutCss).not.toContain('data-liquid-glass');
        expect(mobileLayoutCss).toContain('.drawer-button');
        expect(mobileLayoutCss).toContain('z-index: 1;');
        expect(mobileSidebarCss).toContain('@layer components');
        expect(mobileSidebarCss).toContain('background: transparent;');
        expect(mobileSidebarCss).not.toContain('data-liquid-glass');
        expect(mobilePlayerbarCss).toContain('@layer components');
        expect(mobilePlayerbarCss).toContain('background: transparent;');
        expect(mobilePlayerbarCss).not.toContain('data-liquid-glass');
        expect(mobilePlayerbarCss).not.toContain('max-width: 50%;');
    });

    it('defines non-overlapping medium-width grid tracks and dynamic right-controls dividers', () => {
        const playerbarCss = readWorkspaceFile(
            'frontend/renderer/features/player/components/playerbar.module.css',
        );

        expect(playerbarCss).toContain('minmax(140px, 0.85fr) minmax(240px, 1.15fr) auto');
        expect(playerbarCss).toContain('minmax(120px, 0.75fr) minmax(210px, 1.25fr) auto');
        expect(playerbarCss).toContain('var(--right-controls-gap, 10px)');
    });
});
