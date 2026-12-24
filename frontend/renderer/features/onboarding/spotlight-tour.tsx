import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';

import styles from './spotlight-tour.module.css';
import { type TourRect, type TourViewport, useTourTargetRect } from './use-tour-target-rect';

import {
    useFullScreenPlayerStore,
    useOnboardingSettings,
    useOnlineSearchSettings,
    useSetFullScreenPlayerStore,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Portal } from '/@/shared/components/portal/portal';

interface TourStepDef {
    advanceOnFullscreenOpen?: boolean;
    description: string;
    fallbackSelector?: string;
    requireFullscreen?: boolean;
    selector: string;
    title: string;
}

const POPOVER_WIDTH = 340;
const POPOVER_EST_HEIGHT = 190;

const computePopoverStyle = (
    rect: null | TourRect,
    viewport: TourViewport,
): React.CSSProperties => {
    const { height: vh, width: vw } = viewport;
    if (!rect) {
        return {
            left: Math.max(16, (vw - POPOVER_WIDTH) / 2),
            top: Math.max(16, (vh - POPOVER_EST_HEIGHT) / 2),
        };
    }

    const spaceBelow = vh - (rect.top + rect.height);
    const spaceAbove = rect.top;
    const top =
        spaceBelow >= POPOVER_EST_HEIGHT + 16
            ? rect.top + rect.height + 12
            : spaceAbove >= POPOVER_EST_HEIGHT + 16
              ? Math.max(16, rect.top - POPOVER_EST_HEIGHT - 12)
              : Math.min(Math.max(16, rect.top), Math.max(16, vh - POPOVER_EST_HEIGHT - 16));

    const left = Math.min(
        Math.max(16, rect.left + rect.width / 2 - POPOVER_WIDTH / 2),
        Math.max(16, vw - POPOVER_WIDTH - 16),
    );

    return { left, top };
};

export const SpotlightTour = () => {
    const { t } = useTranslation();
    const location = useLocation();
    const onboarding = useOnboardingSettings();
    const onlineSearch = useOnlineSearchSettings();
    const { setOnboarding } = useSettingsStoreActions();
    const fullscreenExpanded = useFullScreenPlayerStore((state) => state.expanded);
    const setFullScreenPlayerStore = useSetFullScreenPlayerStore();
    const tourOpenedFullscreenRef = useRef(false);

    const steps: TourStepDef[] = useMemo(
        () => [
            {
                description: onlineSearch.enabled
                    ? t('onboarding.tour.searchOnlineDescription')
                    : t('onboarding.tour.searchLibraryDescription'),
                selector: '[data-tour="sidebar-search"]',
                title: t('onboarding.tour.searchTitle'),
            },
            {
                description: t('onboarding.tour.playerConfigDescription'),
                selector: '[data-tour="playerbar-config"]',
                title: t('onboarding.tour.playerConfigTitle'),
            },
            {
                description: t('onboarding.tour.lyricsDescription'),
                selector: '[data-tour="playerbar-lyrics"]',
                title: t('onboarding.tour.lyricsTitle'),
            },
            {
                advanceOnFullscreenOpen: true,
                description: t('onboarding.tour.fullscreenEntryDescription'),
                fallbackSelector: '[data-tour="sidebar-fullscreen"]',
                selector: '[data-tour="playerbar-fullscreen"]',
                title: t('onboarding.tour.fullscreenEntryTitle'),
            },
            {
                description: t('onboarding.tour.fullscreenTabsDescription'),
                requireFullscreen: true,
                selector: '[data-tour="fullscreen-tabs"]',
                title: t('onboarding.tour.fullscreenTabsTitle'),
            },
            {
                description: t('onboarding.tour.fullscreenSettingsDescription'),
                requireFullscreen: true,
                selector: '[data-tour="fullscreen-settings"]',
                title: t('onboarding.tour.fullscreenSettingsTitle'),
            },
            {
                description: t('onboarding.tour.listConfigDescription'),
                fallbackSelector: '[data-tour="settings-entry"]',
                selector: '[data-tour="list-config"]',
                title: t('onboarding.tour.listConfigTitle'),
            },
            {
                description: t('onboarding.tour.settingsDescription'),
                selector: '[data-tour="settings-entry"]',
                title: t('onboarding.tour.settingsTitle'),
            },
            {
                description: t('onboarding.tour.localAiDescription'),
                selector: '[data-tour="settings-entry"]',
                title: t('onboarding.tour.localAiTitle'),
            },
        ],
        [onlineSearch.enabled, t],
    );

    const isActive = onboarding.tourActive && !onboarding.tourCompleted;
    const stepIndex = Math.min(Math.max(0, onboarding.tourStep), steps.length - 1);
    const currentStep = steps[stepIndex];

    const closeTourFullscreenIfOwned = useCallback(() => {
        if (tourOpenedFullscreenRef.current) {
            tourOpenedFullscreenRef.current = false;
            setFullScreenPlayerStore({ expanded: false });
        }
    }, [setFullScreenPlayerStore]);

    const finishTour = useCallback(() => {
        closeTourFullscreenIfOwned();
        setOnboarding({ tourActive: false, tourCompleted: true, tourStep: 0 });
    }, [closeTourFullscreenIfOwned, setOnboarding]);

    const goToStep = useCallback(
        (next: number) => {
            if (next >= steps.length) {
                finishTour();
                return;
            }
            setOnboarding({ tourStep: Math.max(0, next) });
        },
        [finishTour, setOnboarding, steps.length],
    );

    // Sync fullscreen player preview with fullscreen tour steps.
    useEffect(() => {
        if (!isActive) return;

        if (currentStep.requireFullscreen) {
            if (!fullscreenExpanded) {
                tourOpenedFullscreenRef.current = true;
                setFullScreenPlayerStore({ expanded: true });
            }
            return;
        }

        if (currentStep.advanceOnFullscreenOpen && fullscreenExpanded) {
            tourOpenedFullscreenRef.current = true;
            goToStep(stepIndex + 1);
            return;
        }

        if (!currentStep.advanceOnFullscreenOpen) {
            closeTourFullscreenIfOwned();
        }
    }, [
        closeTourFullscreenIfOwned,
        currentStep,
        fullscreenExpanded,
        goToStep,
        isActive,
        setFullScreenPlayerStore,
        stepIndex,
    ]);

    const { targetRect, viewport } = useTourTargetRect({
        isActive,
        resetKey: `${stepIndex}:${fullscreenExpanded ? 'fs' : 'main'}:${location.key}`,
        target: currentStep,
    });

    useEffect(() => {
        if (!isActive) return undefined;

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                finishTour();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [finishTour, isActive]);

    if (!isActive) {
        return null;
    }

    const { height: vh, width: vw } = viewport;
    const isLast = stepIndex === steps.length - 1;

    return (
        <Portal>
            <div className={styles.overlayRoot} data-testid="spotlight-tour">
                {targetRect ? (
                    <>
                        {/* Four-quadrant non-blocking scrim so clicks pass through to target */}
                        <div
                            className={styles.scrimPiece}
                            style={{ height: targetRect.top, left: 0, top: 0, width: vw }}
                        />
                        <div
                            className={styles.scrimPiece}
                            style={{
                                height: targetRect.height,
                                left: 0,
                                top: targetRect.top,
                                width: targetRect.left,
                            }}
                        />
                        <div
                            className={styles.scrimPiece}
                            style={{
                                height: targetRect.height,
                                left: targetRect.left + targetRect.width,
                                top: targetRect.top,
                                width: Math.max(0, vw - targetRect.left - targetRect.width),
                            }}
                        />
                        <div
                            className={styles.scrimPiece}
                            style={{
                                height: Math.max(0, vh - targetRect.top - targetRect.height),
                                left: 0,
                                top: targetRect.top + targetRect.height,
                                width: vw,
                            }}
                        />
                        <div
                            className={styles.highlightRing}
                            style={{
                                height: targetRect.height,
                                left: targetRect.left,
                                top: targetRect.top,
                                width: targetRect.width,
                            }}
                        />
                    </>
                ) : (
                    <div
                        className={styles.scrimPiece}
                        style={{ height: vh, left: 0, top: 0, width: vw }}
                    />
                )}

                <div
                    aria-live="polite"
                    className={styles.popover}
                    role="dialog"
                    style={computePopoverStyle(targetRect, viewport)}
                >
                    <div className={styles.header}>
                        <Badge size="xs" variant="light">
                            {stepIndex + 1} / {steps.length}
                        </Badge>
                        <Button onClick={finishTour} size="compact-xs" variant="subtle">
                            {t('onboarding.tour.skip')}
                        </Button>
                    </div>
                    <h2 className={styles.title}>{currentStep.title}</h2>
                    <p className={styles.body}>{currentStep.description}</p>
                    <div className={styles.footer}>
                        <span />
                        <div className={styles.navActions}>
                            {stepIndex > 0 && (
                                <Button
                                    onClick={() => goToStep(stepIndex - 1)}
                                    size="compact-sm"
                                    variant="default"
                                >
                                    {t('onboarding.back')}
                                </Button>
                            )}
                            <Button
                                onClick={() => goToStep(stepIndex + 1)}
                                size="compact-sm"
                                variant="filled"
                            >
                                {isLast ? t('onboarding.tour.finish') : t('onboarding.tour.next')}
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        </Portal>
    );
};
