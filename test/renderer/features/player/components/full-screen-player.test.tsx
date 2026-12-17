// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FullScreenPlayer } from '/@/renderer/features/player/components/full-screen-player';

const mocks = vi.hoisted(() => ({
    activeTab: 'lyrics',
    expanded: false,
    locationKey: 'initial-route',
    mountCount: 0,
    queueProps: [] as Array<{ isExpanded?: boolean; isVisible?: boolean }>,
    setFallbackImageId: vi.fn(),
    setStore: vi.fn(),
}));

vi.mock('react-router', () => ({
    useLocation: () => ({ key: mocks.locationKey }),
}));

vi.mock('/@/renderer/features/player/components/full-screen-player-image', async () => {
    const React = await import('react');
    return {
        FullScreenPlayerImage: () => {
            React.useEffect(() => {
                mocks.mountCount += 1;
            }, []);
            return <div data-testid="fsp-image" />;
        },
    };
});

vi.mock('/@/renderer/features/player/components/full-screen-player-queue', () => ({
    FullScreenPlayerControls: () => <div data-testid="fsp-controls" />,
    FullScreenPlayerQueue: (props: { isExpanded?: boolean; isVisible?: boolean }) => {
        mocks.queueProps.push(props);
        return (
            <div
                data-expanded={String(props.isExpanded)}
                data-testid="fsp-queue"
                data-visible={String(props.isVisible)}
            />
        );
    },
}));

vi.mock('/@/renderer/features/player/components/shared-full-screen-player-settings', () => ({
    SharedFullscreenPlayerSettings: () => <div data-testid="fsp-settings" />,
}));

vi.mock('/@/renderer/features/radio/hooks/use-radio-player', () => ({
    useIsRadioActive: () => false,
    useRadioPlayer: () => ({ currentStationArt: undefined }),
}));

vi.mock('/@/renderer/store', () => ({
    useFullScreenPlayerStore: () => ({ activeTab: mocks.activeTab }),
    useFullScreenPlayerStoreActions: () => ({ setStore: mocks.setStore }),
}));

vi.mock('/@/renderer/store/ambient-backdrop.store', () => ({
    useAmbientBackdropStore: Object.assign(
        (
            selector: (s: {
                fallbackImageId: null | string;
                setFallbackImageId: typeof mocks.setFallbackImageId;
            }) => unknown,
        ) =>
            selector({
                fallbackImageId: null,
                setFallbackImageId: mocks.setFallbackImageId,
            }),
        {
            getState: () => ({ fallbackImageId: null }),
        },
    ),
}));

vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

describe('FullScreenPlayer transition phase machine', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        mocks.activeTab = 'lyrics';
        mocks.expanded = false;
        mocks.locationKey = 'initial-route';
        mocks.mountCount = 0;
        mocks.queueProps.length = 0;
        mocks.setStore.mockReset();
        mocks.setFallbackImageId.mockReset();

        let nextRafId = 1;
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
            const id = nextRafId++;
            setTimeout(() => cb(performance.now()), 16);
            return id;
        });
        vi.stubGlobal('cancelAnimationFrame', (id: number) => {
            clearTimeout(id);
        });
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('transitions entering -> open -> exiting -> closed and keeps children warm across reopens', () => {
        const { container, rerender } = render(<FullScreenPlayer expanded />);
        const root = container.firstElementChild as HTMLElement;

        expect(root.getAttribute('data-state')).toBe('entering');
        expect(root.getAttribute('data-transitioning')).toBe('true');
        expect(root.getAttribute('aria-hidden')).toBe('false');
        expect(mocks.mountCount).toBe(1);

        // First open uses double-rAF so AMLL layout settles before transition clock starts.
        act(() => {
            vi.advanceTimersByTime(16);
        });
        expect(root.getAttribute('data-state')).toBe('entering');

        act(() => {
            vi.advanceTimersByTime(16);
        });
        expect(root.getAttribute('data-state')).toBe('open');
        expect(root.getAttribute('data-transitioning')).toBe('true');

        // Fallback settles transitioning flag after opacity transition completes.
        act(() => {
            vi.advanceTimersByTime(260);
        });
        expect(root.getAttribute('data-state')).toBe('open');
        expect(root.getAttribute('data-transitioning')).toBeNull();

        // Closing moves to exiting -> closed and propagates visibility to queue.
        rerender(<FullScreenPlayer expanded={false} />);
        expect(root.getAttribute('data-state')).toBe('exiting');
        expect(root.getAttribute('data-transitioning')).toBe('true');
        expect(screen.getByTestId('fsp-queue').getAttribute('data-expanded')).toBe('false');
        expect(screen.getByTestId('fsp-queue').getAttribute('data-visible')).toBe('true');

        act(() => {
            vi.advanceTimersByTime(200);
        });
        expect(root.getAttribute('data-state')).toBe('closed');
        expect(root.getAttribute('data-transitioning')).toBeNull();
        expect(root.getAttribute('aria-hidden')).toBe('true');
        expect(screen.getByTestId('fsp-queue').getAttribute('data-visible')).toBe('false');

        // Warm reopen uses single-rAF and does not remount children.
        rerender(<FullScreenPlayer expanded />);
        expect(root.getAttribute('data-state')).toBe('entering');
        act(() => {
            vi.advanceTimersByTime(16);
        });
        expect(root.getAttribute('data-state')).toBe('open');
        expect(mocks.mountCount).toBe(1);

        // Native transitionEnd clears transitioning immediately when target is container and property is opacity.
        const opacityEvent = new Event('transitionend', { bubbles: true }) as Event & {
            propertyName: string;
        };
        Object.defineProperty(opacityEvent, 'propertyName', { value: 'opacity' });
        act(() => {
            fireEvent(root, opacityEvent);
        });
        expect(root.getAttribute('data-transitioning')).toBeNull();
    });

    it('closes fullscreen on route change only when expanded', () => {
        const { rerender } = render(<FullScreenPlayer expanded={false} />);
        expect(mocks.setStore).not.toHaveBeenCalled();

        mocks.locationKey = 'route-2';
        rerender(<FullScreenPlayer expanded={false} />);
        expect(mocks.setStore).not.toHaveBeenCalled();

        rerender(<FullScreenPlayer expanded />);
        expect(mocks.setStore).not.toHaveBeenCalled();

        mocks.locationKey = 'route-3';
        rerender(<FullScreenPlayer expanded />);
        expect(mocks.setStore).toHaveBeenCalledWith({ expanded: false });
    });
});
