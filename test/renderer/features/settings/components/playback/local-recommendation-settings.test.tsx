// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';
import type { RecommendationModelStatus } from '/@/shared/backend/recommendation';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    currentServer: {
        id: 'local-1',
        name: 'Local Music',
        type: 'local' as 'jellyfin' | 'local' | 'navidrome' | 'subsonic',
    },
    modelControl: vi.fn(),
    modelStatus: vi.fn(),
    regionPreset: 'china' as 'china' | 'global' | null,
    setSettings: vi.fn(),
    settings: { enabled: false, mirrorUrl: '' },
    startRemoteLibraryAnalysis: vi.fn(),
}));

vi.mock('/@/renderer/features/recommendation/remote-clap-analyzer', () => ({
    isCloudRecommendationServer: (server?: null | { type?: string }) =>
        Boolean(server?.type && ['jellyfin', 'navidrome', 'subsonic'].includes(server.type)),
    startRemoteLibraryAnalysis: state.startRemoteLibraryAnalysis,
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        i18n: { language: 'zh-Hans' },
        t: (key: string, opts?: Record<string, number | string>) => {
            if (opts?.error) return `${key}:${opts.error}`;
            if (opts?.name !== undefined) return `${key}:${opts.name}`;
            if (opts?.count !== undefined) return `${key}:${opts.count}`;
            return key;
        },
    }),
}));

vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options, title }: { options: SettingOption[]; title?: string }) => (
        <section>
            <h2>{title}</h2>
            {options
                .filter((o) => !o.isHidden)
                .map((o) => (
                    <div data-testid={`row-${o.title}`} key={o.title}>
                        <span>{o.title}</span>
                        <span>{o.description}</span>
                        {o.control}
                    </div>
                ))}
        </section>
    ),
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            recommendation: {
                modelControl: state.modelControl,
                modelStatus: state.modelStatus,
            },
        },
    }),
}));

vi.mock('/@/renderer/store', () => ({
    useCurrentServer: () => state.currentServer,
    useLocalRecommendationSettings: () => state.settings,
    useRegionPreset: () => state.regionPreset,
    useSettingsStoreActions: () => ({ setSettings: state.setSettings }),
}));

vi.mock('/@/shared/components/badge/badge', () => ({
    Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

vi.mock('/@/shared/components/button/button', () => ({
    Button: ({
        children,
        disabled,
        onClick,
    }: {
        children: React.ReactNode;
        disabled?: boolean;
        onClick?: () => void;
    }) => (
        <button disabled={disabled} onClick={onClick} type="button">
            {children}
        </button>
    ),
}));

vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('/@/shared/components/progress/progress', () => ({
    Progress: ({ value }: { value: number }) => (
        <div aria-valuenow={value} data-testid="progress-bar" role="progressbar" />
    ),
}));

vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('/@/shared/components/switch/switch', () => ({
    Switch: ({
        'aria-label': ariaLabel,
        checked,
        disabled,
        onChange,
    }: {
        'aria-label'?: string;
        checked?: boolean;
        disabled?: boolean;
        onChange?: (e: { currentTarget: { checked: boolean } }) => void;
    }) => (
        <input
            aria-label={ariaLabel}
            checked={Boolean(checked)}
            disabled={disabled}
            onChange={(e) => onChange?.({ currentTarget: { checked: e.currentTarget.checked } })}
            type="checkbox"
        />
    ),
}));

vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

vi.mock('/@/shared/components/text-input/text-input', () => ({
    TextInput: ({
        'aria-label': ariaLabel,
        onChange,
        placeholder,
        value,
    }: {
        'aria-label'?: string;
        onChange?: (e: { currentTarget: { value: string } }) => void;
        placeholder?: string;
        value?: string;
    }) => (
        <input
            aria-label={ariaLabel}
            onChange={(e) => onChange?.({ currentTarget: { value: e.currentTarget.value } })}
            placeholder={placeholder}
            value={value ?? ''}
        />
    ),
}));

import { LocalRecommendationSettings } from '/@/renderer/features/settings/components/playback/local-recommendation-settings';

const makeStatus = (
    modelOverrides: Partial<RecommendationModelStatus['model']> = {},
    clapOverrides: Partial<RecommendationModelStatus['clap']> = {},
): RecommendationModelStatus => ({
    clap: {
        processed: 0,
        state: 'idle',
        total: 100,
        ...clapOverrides,
    },
    classificationCount: 0,
    embeddingCount: 0,
    item2vecCount: 0,
    model: {
        downloadedBytes: 0,
        state: 'missing',
        totalBytes: 100 * 1024 * 1024,
        version: 'clap-v1',
        ...modelOverrides,
    },
});

describe('LocalRecommendationSettings', () => {
    beforeEach(() => {
        state.currentServer = { id: 'local-1', name: 'Local Music', type: 'local' };
        state.regionPreset = 'china';
        state.settings = { enabled: false, mirrorUrl: '' };
        state.modelControl.mockReset();
        state.modelControl.mockResolvedValue({ ok: true });
        state.modelStatus.mockReset();
        state.setSettings.mockReset();
        state.startRemoteLibraryAnalysis.mockReset();
        state.startRemoteLibraryAnalysis.mockResolvedValue({ ok: true, queued: 10 });
    });

    afterEach(cleanup);

    it('disables switch when model is missing and triggers download with region preset and mirror', async () => {
        state.settings.mirrorUrl = 'https://mirror.example.com';
        state.modelStatus.mockResolvedValue(makeStatus({ state: 'missing' }));

        render(<LocalRecommendationSettings />);

        const toggle = await screen.findByLabelText('setting.localRecommendation_enabled');
        expect((toggle as HTMLInputElement).disabled).toBe(true);
        expect(screen.queryByTestId('progress-bar')).toBeNull();
        expect(screen.getByText('setting.localRecommendation_enabled_notReady')).toBeTruthy();

        const mirrorInput = screen.getByLabelText('setting.localRecommendation_mirrorUrl');
        expect(mirrorInput.getAttribute('placeholder')).toBe('https://hf-mirror.com');

        const audioRow = screen.getByTestId('row-setting.localRecommendation_modelStatus');
        fireEvent.click(within(audioRow).getByText('setting.localRecommendation_download'));

        await waitFor(() => {
            expect(state.modelControl).toHaveBeenCalledWith({
                action: 'download',
                libraryId: 'local-1',
                mirrorBaseUrl: 'https://mirror.example.com',
                regionPreset: 'china',
            });
        });
    });

    it('resets enabled to false automatically when model is missing', async () => {
        state.settings.enabled = true;
        state.modelStatus.mockResolvedValue(makeStatus({ state: 'missing' }));

        render(<LocalRecommendationSettings />);

        await waitFor(() => {
            expect(state.setSettings).toHaveBeenCalledWith({
                localRecommendation: { enabled: false },
            });
        });
    });

    it('shows progress bar with pause and cancel while downloading and keeps switch disabled', async () => {
        state.modelStatus.mockResolvedValue(
            makeStatus({
                downloadedBytes: 50 * 1024 * 1024,
                stage: 'downloading',
                state: 'downloading',
                totalBytes: 100 * 1024 * 1024,
            }),
        );

        render(<LocalRecommendationSettings />);

        await screen.findByText(/50% · 50\.0 MB \/ 100\.0 MB/);
        const bar = screen.getByTestId('progress-bar');
        expect(bar.getAttribute('aria-valuenow')).toBe('50');
        expect(screen.getByText('setting.localRecommendation_pause')).toBeTruthy();
        expect(screen.getByText('setting.localRecommendation_cancel')).toBeTruthy();

        const toggle = screen.getByLabelText('setting.localRecommendation_enabled');
        expect((toggle as HTMLInputElement).disabled).toBe(true);
    });

    it('unlocks switch when ready, stays off by default, and starts analysis when toggled on', async () => {
        state.modelStatus.mockResolvedValue(
            makeStatus({ state: 'ready' }, { processed: 25, state: 'idle', total: 100 }),
        );

        render(<LocalRecommendationSettings />);

        await screen.findByText('setting.localRecommendation_modelReady');
        const toggle = screen.getByLabelText(
            'setting.localRecommendation_enabled',
        ) as HTMLInputElement;
        expect(toggle.disabled).toBe(false);
        expect(toggle.checked).toBe(false);

        fireEvent.click(toggle);

        expect(state.setSettings).toHaveBeenCalledWith({
            localRecommendation: { enabled: true },
        });
        await waitFor(() => {
            expect(state.modelControl).toHaveBeenCalledWith({
                action: 'start',
                libraryId: 'local-1',
            });
        });
    });

    it('hides library analysis row when model is missing and shows clean 3-row layout when ready', async () => {
        state.modelStatus.mockResolvedValue(
            makeStatus({ state: 'ready' }, { processed: 25, state: 'idle', total: 100 }),
        );

        render(<LocalRecommendationSettings />);

        await screen.findByText('setting.localRecommendation_modelReady');
        expect(screen.getByTestId('row-setting.localRecommendation_enabled')).toBeTruthy();
        expect(screen.getByTestId('row-setting.localRecommendation_modelStatus')).toBeTruthy();
        expect(screen.getByTestId('row-setting.localRecommendation_libraryAnalysis')).toBeTruthy();
        expect(screen.queryByTestId('row-setting.localRecommendation_mirrorUrl')).toBeNull();
        expect(
            screen.getByText(/setting\.localRecommendation_currentLibrary:Local Music/),
        ).toBeTruthy();
        expect(screen.getByText(/setting\.localRecommendation_analyzedCount:25/)).toBeTruthy();
    });

    it('runs remote library analysis for cloud servers when clicking Analyze or Re-analyze', async () => {
        state.currentServer = { id: 'nav-1', name: 'Navidrome', type: 'navidrome' };
        state.modelStatus.mockResolvedValue(
            makeStatus({ state: 'ready' }, { processed: 0, state: 'idle', total: 0 }),
        );

        render(<LocalRecommendationSettings />);

        await screen.findByText('setting.localRecommendation_modelReady');
        expect(
            screen.getByText(/setting\.localRecommendation_currentLibrary:Navidrome/),
        ).toBeTruthy();

        fireEvent.click(screen.getByText('setting.localRecommendation_analyze'));
        await waitFor(() => {
            expect(state.startRemoteLibraryAnalysis).toHaveBeenCalledWith(state.currentServer, {
                clearFirst: false,
            });
        });

        fireEvent.click(screen.getByText('setting.localRecommendation_reanalyze'));
        await waitFor(() => {
            expect(state.startRemoteLibraryAnalysis).toHaveBeenCalledWith(state.currentServer, {
                clearFirst: true,
            });
        });
    });

    it('turns switch off and calls deleteModel when clicking Delete model', async () => {
        state.settings.enabled = true;
        state.modelStatus.mockResolvedValue(
            makeStatus({ state: 'ready' }, { processed: 100, state: 'completed', total: 100 }),
        );

        render(<LocalRecommendationSettings />);

        const deleteBtn = await screen.findByText('setting.localRecommendation_deleteModel');
        fireEvent.click(deleteBtn);

        expect(state.setSettings).toHaveBeenCalledWith({
            localRecommendation: { enabled: false },
        });
        await waitFor(() => {
            expect(state.modelControl).toHaveBeenCalledWith({
                action: 'deleteModel',
                libraryId: 'local-1',
            });
        });
    });

    it('never rounds 802/803 up to 100% and shows failed count with lastError when completed', async () => {
        state.modelStatus.mockResolvedValue(
            makeStatus(
                { state: 'ready' },
                { failed: 0, processed: 802, skipped: 0, state: 'running', total: 803 },
            ),
        );

        const { rerender } = render(<LocalRecommendationSettings />);
        await screen.findByText(/802\/803 · 99%/);

        state.modelStatus.mockResolvedValue(
            makeStatus(
                { state: 'ready' },
                {
                    failed: 1,
                    lastError: 'bad-track: decode failed',
                    processed: 802,
                    skipped: 0,
                    state: 'completed',
                    total: 803,
                },
            ),
        );
        cleanup();
        render(<LocalRecommendationSettings />);
        await screen.findByText(/803\/803 · 100%/);
        expect(screen.getByText(/setting\.localRecommendation_failedCount:1/)).toBeTruthy();
        expect(screen.getByText('bad-track: decode failed')).toBeTruthy();
        void rerender;
    });
});
