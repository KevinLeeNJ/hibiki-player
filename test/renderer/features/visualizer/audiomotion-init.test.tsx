// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const callOrder: string[] = [];
let playbackType = 'local';

vi.mock('/@/shared/components/action-icon/action-icon', () => ({ ActionIcon: () => null }));
vi.mock('/@/shared/components/group/group', () => ({ Group: () => null }));

vi.mock('audiomotion-analyzer', () => ({
    default: class MockAudioMotionAnalyzer {
        constructor(_container: HTMLElement, options: Record<string, unknown>) {
            // Mirror real AudioMotionAnalyzer guard: gradient must not be passed before registerGradient
            if ('gradient' in options) {
                throw new Error('ERR_UNKNOWN_GRADIENT');
            }
            callOrder.push('construct');
        }
        connectInput() {
            callOrder.push('connectInput');
        }
        destroy() {
            callOrder.push('destroy');
        }
        disconnectInput() {
            callOrder.push('disconnectInput');
        }
        registerGradient(name: string) {
            callOrder.push(`registerGradient:${name}`);
        }
        setOptions(options: Record<string, unknown>) {
            callOrder.push(`setOptions:${String(options.gradient ?? options.gradientLeft ?? '')}`);
        }
        start() {
            callOrder.push('start');
        }
        stop() {
            callOrder.push('stop');
        }
    },
}));

vi.mock('/@/renderer/features/player/hooks/use-webaudio', () => ({
    useWebAudio: () => ({
        webAudio: {
            context: {} as AudioContext,
            visualizerInputs: [{} as AudioNode],
        },
    }),
}));

vi.mock('/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked', () => ({
    useVisualizerExclusiveMode: () => false,
}));

vi.mock('/@/renderer/features/player/utils/open-visualizer-settings-modal', () => ({
    openVisualizerSettingsModal: () => {},
}));

vi.mock('/@/renderer/features/shared/components/component-error-boundary', () => ({
    ComponentErrorBoundary: ({ children }: { children: unknown }) => children,
}));

vi.mock('/@/renderer/hooks/use-document-visible', () => ({
    useDocumentVisible: () => true,
}));

vi.mock(
    '/@/renderer/features/visualizer/components/audiomotionanalyzer/use-visualizer-cover-gradient',
    () => ({
        COVER_GRADIENT_NAME: 'hibiki-cover',
        useVisualizerCoverGradient: () => ({
            bgColor: 'transparent',
            colorStops: [{ color: '#60a5fa', pos: 0 }],
        }),
    }),
);

vi.mock('/@/renderer/store', () => ({
    useAudioMotionSettings: () => ({
        barSpace: 0.25,
        channelLayout: 'single',
        colorMode: 'cover',
        fadePeaks: false,
        fftSize: 8192,
        fillAlpha: 1,
        gradient: 'prism',
        gravity: 3.8,
        ledBars: false,
        linearBoost: 1,
        lineWidth: 0,
        lumiBars: false,
        maxFreq: 20000,
        minFreq: 20,
        mirror: 0,
        mode: 4,
        opacity: 0.9,
        peakFadeTime: 750,
        peakHoldTime: 500,
        peakLine: false,
        presetId: 'cover-bars',
        radial: false,
        radius: 0.7,
        reflexAlpha: 0.35,
        reflexFit: false,
        reflexRatio: 0.4,
        showPeaks: true,
        smoothing: 0.65,
        weightingFilter: '',
    }),
    usePlaybackType: () => playbackType,
}));

vi.mock('/@/renderer/store/full-screen-player.store', () => ({
    useFullScreenPlayerStore: () => ({ expanded: true, visualizerExpanded: false }),
    useFullScreenPlayerStoreActions: () => ({ setStore: () => {} }),
}));

vi.mock('/@/renderer/store/player.store', () => ({
    usePlayerStatus: () => 'playing',
}));

import { Visualizer } from '/@/renderer/features/visualizer/components/audiomotionanalyzer/visualizer';

describe('visualizer regressions', () => {
    beforeEach(() => {
        callOrder.length = 0;
        playbackType = 'local';
    });

    it('registers the cover gradient before calling setOptions on AudioMotionAnalyzer', async () => {
        render(<Visualizer />);
        await vi.waitFor(() => {
            expect(callOrder).toContain('start');
        });
        expect(callOrder[0]).toBe('construct');
        expect(callOrder.indexOf('registerGradient:hibiki-cover')).toBeGreaterThan(0);
        expect(callOrder.indexOf('setOptions:hibiki-cover')).toBeGreaterThan(
            callOrder.indexOf('registerGradient:hibiki-cover'),
        );
        expect(callOrder).toContain('connectInput');
    });

    it('detaches the native input during casting and reconnects on local playback', async () => {
        const { rerender } = render(<Visualizer />);
        await vi.waitFor(() => expect(callOrder).toContain('connectInput'));

        playbackType = 'dlna';
        rerender(<Visualizer />);
        expect(callOrder.slice(-2)).toEqual(['disconnectInput', 'destroy']);
        expect(callOrder.filter((action) => action === 'connectInput')).toHaveLength(1);

        playbackType = 'local';
        rerender(<Visualizer />);
        expect(callOrder.filter((action) => action === 'connectInput')).toHaveLength(2);
    });

    it('keeps FullScreenVisualizer free of duplicate LiquidGlassBackdrop mounts', () => {
        const source = readFileSync(
            resolve('frontend/renderer/features/player/components/full-screen-visualizer.tsx'),
            'utf8',
        );
        expect(source).not.toContain('<LiquidGlassBackdrop');
    });
});
