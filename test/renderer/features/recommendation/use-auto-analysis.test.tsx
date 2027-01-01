// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAutoAudioAnalysis } from '/@/renderer/features/recommendation/use-auto-analysis';
import { ServerType } from '/@/shared/types/domain-types';

const modelStatus = vi.hoisted(() => vi.fn());
const modelControl = vi.hoisted(() => vi.fn());
const getClassifications = vi.hoisted(() => vi.fn());

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            recommendation: {
                getClassifications,
                modelControl,
                modelStatus,
            },
        },
    }),
    isDesktop: () => true,
}));

vi.mock('/@/renderer/store', () => ({
    useCurrentServer: () => ({
        id: 'local-1',
        name: 'Local',
        type: ServerType.LOCAL,
    }),
    useLocalRecommendationSettings: () => ({ enabled: true }),
}));

function Harness() {
    useAutoAudioAnalysis();
    return null;
}

describe('useAutoAudioAnalysis', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        modelStatus.mockReset();
        modelControl.mockReset();
        getClassifications.mockReset().mockResolvedValue({ items: [] });
    });

    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    it('defers startup CLAP launch past cover burst and stops polling after completed', async () => {
        modelStatus.mockResolvedValue({
            clap: { processed: 10, skipped: 0, state: 'completed', total: 10 },
            embeddingCount: 10,
            model: { downloadedBytes: 1, state: 'ready', version: '1' },
        });
        modelControl.mockResolvedValue({ ok: true });

        const client = new QueryClient();
        render(createElement(QueryClientProvider, { client }, createElement(Harness)));

        // Must stay idle during the initial cover-burst window.
        await vi.advanceTimersByTimeAsync(1000);
        expect(modelStatus.mock.calls.length).toBe(0);

        // Triggers after 12s deferral.
        await vi.advanceTimersByTimeAsync(11_100);
        expect(modelStatus.mock.calls.length).toBe(1);

        // First status poll observes completed and clears the interval.
        await vi.advanceTimersByTimeAsync(2500);
        expect(modelStatus.mock.calls.length).toBe(2);

        // Subsequent intervals must not poll again.
        await vi.advanceTimersByTimeAsync(10_000);
        expect(modelStatus.mock.calls.length).toBe(2);
    });
});
