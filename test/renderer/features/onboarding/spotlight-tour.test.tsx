// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    fullscreenExpanded: false,
    onboarding: {
        completed: true,
        tourActive: true,
        tourCompleted: false,
        tourStep: 0,
    },
    onlineEnabled: true,
    setFullScreenPlayerStore: vi.fn(),
    setOnboarding: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (k: string) => k }),
}));
vi.mock('/@/renderer/store', () => ({
    useFullScreenPlayerStore: (selector?: (s: { expanded: boolean }) => unknown) =>
        selector
            ? selector({ expanded: state.fullscreenExpanded })
            : { expanded: state.fullscreenExpanded },
    useOnboardingSettings: () => state.onboarding,
    useOnlineSearchSettings: () => ({ enabled: state.onlineEnabled, platforms: ['wy'] }),
    useSetFullScreenPlayerStore: () => state.setFullScreenPlayerStore,
    useSettingsStoreActions: () => ({ setOnboarding: state.setOnboarding }),
}));
vi.mock('/@/shared/components/badge/badge', () => ({
    Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock('/@/shared/components/button/button', () => ({
    Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
        <button onClick={onClick} type="button">
            {children}
        </button>
    ),
}));
vi.mock('/@/shared/components/portal/portal', () => ({
    Portal: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { SpotlightTour } from '/@/renderer/features/onboarding/spotlight-tour';

const mockRect = (el: Element, rect: Partial<DOMRect>) => {
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
        bottom: (rect.top ?? 0) + (rect.height ?? 0),
        height: rect.height ?? 0,
        left: rect.left ?? 0,
        right: (rect.left ?? 0) + (rect.width ?? 0),
        toJSON: () => ({}),
        top: rect.top ?? 0,
        width: rect.width ?? 0,
        x: rect.left ?? 0,
        y: rect.top ?? 0,
    });
};

const flushAnimationFrame = () =>
    new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
    });

const renderTour = () =>
    render(
        <MemoryRouter>
            <SpotlightTour />
        </MemoryRouter>,
    );

describe('SpotlightTour', () => {
    beforeEach(() => {
        state.fullscreenExpanded = false;
        state.onboarding = {
            completed: true,
            tourActive: true,
            tourCompleted: false,
            tourStep: 0,
        };
        state.onlineEnabled = true;
        state.setFullScreenPlayerStore.mockReset();
        state.setOnboarding.mockReset();
    });

    afterEach(() => {
        cleanup();
        document.body.innerHTML = '';
        vi.restoreAllMocks();
    });

    it('renders active step, advances on next, and completes on skip or escape', () => {
        renderTour();

        expect(screen.getByTestId('spotlight-tour')).toBeTruthy();
        expect(screen.getByText('onboarding.tour.searchTitle')).toBeTruthy();
        expect(screen.getByText('onboarding.tour.searchOnlineDescription')).toBeTruthy();

        fireEvent.click(screen.getByText('onboarding.tour.next'));
        expect(state.setOnboarding).toHaveBeenCalledWith({ tourStep: 1 });

        fireEvent.click(screen.getByText('onboarding.tour.skip'));
        expect(state.setOnboarding).toHaveBeenCalledWith({
            tourActive: false,
            tourCompleted: true,
            tourStep: 0,
        });

        state.setOnboarding.mockReset();
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(state.setOnboarding).toHaveBeenCalledWith({
            tourActive: false,
            tourCompleted: true,
            tourStep: 0,
        });
    });

    it('auto-opens fullscreen on fullscreen steps and closes it when leaving or skipping', () => {
        state.onboarding.tourStep = 4;
        const { rerender } = renderTour();

        expect(screen.getByText('onboarding.tour.fullscreenTabsTitle')).toBeTruthy();
        expect(state.setFullScreenPlayerStore).toHaveBeenCalledWith({ expanded: true });

        state.setFullScreenPlayerStore.mockReset();
        state.fullscreenExpanded = true;
        state.onboarding.tourStep = 6;
        rerender(
            <MemoryRouter>
                <SpotlightTour />
            </MemoryRouter>,
        );
        expect(state.setFullScreenPlayerStore).toHaveBeenCalledWith({ expanded: false });

        state.setFullScreenPlayerStore.mockReset();
        state.fullscreenExpanded = false;
        state.onboarding.tourStep = 4;
        rerender(
            <MemoryRouter>
                <SpotlightTour />
            </MemoryRouter>,
        );
        expect(state.setFullScreenPlayerStore).toHaveBeenCalledWith({ expanded: true });

        state.setFullScreenPlayerStore.mockReset();
        fireEvent.click(screen.getByText('onboarding.tour.skip'));
        expect(state.setFullScreenPlayerStore).toHaveBeenCalledWith({ expanded: false });
    });

    it('auto-advances from fullscreen entry step when user opens fullscreen player', () => {
        state.onboarding.tourStep = 3;
        const { rerender } = renderTour();

        expect(screen.getByText('onboarding.tour.fullscreenEntryTitle')).toBeTruthy();
        expect(state.setOnboarding).not.toHaveBeenCalled();

        state.fullscreenExpanded = true;
        rerender(
            <MemoryRouter>
                <SpotlightTour />
            </MemoryRouter>,
        );
        expect(state.setOnboarding).toHaveBeenCalledWith({ tourStep: 4 });
    });

    it('tracks lazily mounted targets and highlights them with data-tour-active', async () => {
        state.onboarding.tourStep = 4;
        state.fullscreenExpanded = true;
        const { unmount } = renderTour();

        const lateContainer = document.createElement('div');
        lateContainer.setAttribute('data-state', 'closed');
        const target = document.createElement('div');
        target.setAttribute('data-tour', 'fullscreen-tabs');
        mockRect(target, { height: 40, left: 200, top: 300, width: 120 });
        lateContainer.appendChild(target);

        await act(async () => {
            document.body.appendChild(lateContainer);
            await flushAnimationFrame();
        });

        // Closed ancestor must be ignored.
        expect(target.getAttribute('data-tour-active')).toBeNull();

        await act(async () => {
            lateContainer.setAttribute('data-state', 'open');
            await flushAnimationFrame();
        });

        // Once opened, target is tracked and marked active.
        expect(target.getAttribute('data-tour-active')).toBe('true');

        unmount();
        expect(target.getAttribute('data-tour-active')).toBeNull();
    });

    it('ignores occluded targets until occlusion clears', async () => {
        state.onboarding.tourStep = 0;
        const shell = document.createElement('div');
        shell.setAttribute('data-occluded', 'true');
        const target = document.createElement('div');
        target.setAttribute('data-tour', 'sidebar-search');
        mockRect(target, { height: 32, left: 20, top: 60, width: 180 });
        shell.appendChild(target);
        document.body.appendChild(shell);

        renderTour();
        expect(target.getAttribute('data-tour-active')).toBeNull();

        await act(async () => {
            shell.removeAttribute('data-occluded');
            await flushAnimationFrame();
        });

        expect(target.getAttribute('data-tour-active')).toBe('true');
    });

    it('renders local AI recommendation step as the final tour step', () => {
        state.onboarding.tourStep = 8;
        renderTour();

        expect(screen.getByText('onboarding.tour.localAiTitle')).toBeTruthy();
        expect(screen.getByText('onboarding.tour.localAiDescription')).toBeTruthy();
        expect(screen.getByText('onboarding.tour.finish')).toBeTruthy();

        fireEvent.click(screen.getByText('onboarding.tour.finish'));
        expect(state.setOnboarding).toHaveBeenCalledWith({
            tourActive: false,
            tourCompleted: true,
            tourStep: 0,
        });
    });

    it('renders nothing when tour is inactive or completed', () => {
        state.onboarding.tourActive = false;
        const { container } = renderTour();
        expect(container.firstChild).toBeNull();
    });
});
