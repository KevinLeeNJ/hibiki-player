// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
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
vi.mock('@mantine/core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@mantine/core')>()),
    Portal: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { SpotlightTour } from '/@/renderer/features/onboarding/spotlight-tour';

const LocationProbe = () => {
    const location = useLocation();
    return <span data-testid="current-path">{location.pathname}</span>;
};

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

const buildTour = (initialEntries = ['/']) => (
    <MemoryRouter initialEntries={initialEntries}>
        <LocationProbe />
        <SpotlightTour />
    </MemoryRouter>
);

const renderTour = (initialEntries = ['/']) => render(buildTour(initialEntries));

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
        rerender(buildTour());
        expect(state.setFullScreenPlayerStore).toHaveBeenCalledWith({ expanded: false });

        state.setFullScreenPlayerStore.mockReset();
        state.fullscreenExpanded = false;
        state.onboarding.tourStep = 4;
        rerender(buildTour());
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
        rerender(buildTour());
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
        expect(screen.queryByTestId('spotlight-tour')).toBeNull();
        expect(container.querySelector('[data-testid="spotlight-tour"]')).toBeNull();
    });

    it('honors fullscreen collapse on step 6 and advances instead of reopening fullscreen', () => {
        state.onboarding.tourStep = 5;
        state.fullscreenExpanded = true;
        const { rerender } = renderTour();

        expect(screen.getByText('onboarding.tour.fullscreenSettingsTitle')).toBeTruthy();

        // Pressing Esc on step 6 must not terminate the tour while fullscreen is open
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(state.setOnboarding).not.toHaveBeenCalled();

        // User clicks top-left collapse arrow -> fullscreenExpanded flips to false
        state.fullscreenExpanded = false;
        rerender(buildTour());

        expect(state.setFullScreenPlayerStore).not.toHaveBeenCalledWith({ expanded: true });
        expect(state.setOnboarding).toHaveBeenCalledWith({ tourStep: 6 });
    });

    it('allows going back from step 5 to step 4 without bouncing forward', () => {
        state.onboarding.tourStep = 4;
        state.fullscreenExpanded = true;
        const { rerender } = renderTour();

        fireEvent.click(screen.getByText('onboarding.back'));
        expect(state.setFullScreenPlayerStore).toHaveBeenCalledWith({ expanded: false });
        expect(state.setOnboarding).toHaveBeenCalledWith({ tourStep: 3 });

        // Even if fullscreenExpanded has not flipped yet on the next render, step 4 must not bounce back to step 5
        state.setOnboarding.mockReset();
        state.onboarding.tourStep = 3;
        rerender(buildTour());
        expect(state.setOnboarding).not.toHaveBeenCalled();
    });

    it('temporarily navigates to albums for list-config on Home and restores route afterwards', () => {
        state.onboarding.tourStep = 6;
        const { rerender } = renderTour(['/']);

        expect(screen.getByTestId('current-path').textContent).toBe('/library/albums');

        state.onboarding.tourStep = 7;
        rerender(buildTour(['/library/albums']));
        expect(screen.getByTestId('current-path').textContent).toBe('/');
    });

    it('does not finish tour on Escape when an external modal dialog is open', () => {
        state.onboarding.tourStep = 1;
        renderTour();

        const externalDialog = document.createElement('div');
        externalDialog.setAttribute('role', 'dialog');
        document.body.appendChild(externalDialog);

        fireEvent.keyDown(window, { key: 'Escape' });
        expect(state.setOnboarding).not.toHaveBeenCalled();

        externalDialog.remove();
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(state.setOnboarding).toHaveBeenCalledWith({
            tourActive: false,
            tourCompleted: true,
            tourStep: 0,
        });
    });
});
