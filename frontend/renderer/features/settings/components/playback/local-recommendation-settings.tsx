import type {
    RecommendationModelControlParams,
    RecommendationModelDownloadStatus,
    RecommendationModelStatus,
} from '/@/shared/backend/recommendation';

import { memo, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    isCloudRecommendationServer,
    startRemoteLibraryAnalysis,
} from '/@/renderer/features/recommendation/remote-clap-analyzer';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { getDefaultRegionPresetForLanguage } from '/@/renderer/features/settings/utils/region-presets';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    useCurrentServer,
    useLocalRecommendationSettings,
    useRegionPreset,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Progress } from '/@/shared/components/progress/progress';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { type ServerListItem, ServerType } from '/@/shared/types/domain-types';

const POLL_INTERVAL_MS = 500;
const BYTES_PER_MB = 1024 * 1024;
const ESTIMATED_MODEL_BYTES = 34_301_667;
const ERROR_TEXT_STYLE = { color: 'var(--theme-colors-state-error)' } as const;

type Preset = 'china' | 'global';

const formatMb = (bytes: number): string => `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;
const computePercent = (current: number, total?: null | number): number => {
    if (!total || total <= 0) return 0;
    if (current >= total) return 100;
    return Math.min(99, Math.floor((current / total) * 100));
};
const getMirrorPlaceholder = (preset: Preset): string =>
    preset === 'china' ? 'https://hf-mirror.com' : 'https://huggingface.co';
const getBridge = () => getDesktopBridge()?.hostBridge?.recommendation;
const isAnalyzableServer = (server: null | ServerListItem | undefined): server is ServerListItem =>
    Boolean(
        server?.id && (server.type === ServerType.LOCAL || isCloudRecommendationServer(server)),
    );
const makeDownloadParams = (
    regionPreset: Preset,
    mirrorUrl: string,
    libraryId?: string,
): RecommendationModelControlParams => ({
    action: 'download',
    libraryId,
    mirrorBaseUrl: mirrorUrl.trim() || undefined,
    regionPreset,
});

const ActionButton = ({
    label,
    variant = 'default',
    ...props
}: {
    disabled?: boolean;
    label: string;
    onClick: () => void;
    variant?: 'default' | 'filled' | 'subtle';
}) => (
    <Button size="compact-sm" variant={variant} {...props}>
        {label}
    </Button>
);

const useRecommendationModelState = (libraryId?: string) => {
    const [status, setStatus] = useState<null | RecommendationModelStatus>(null);
    const [busy, setBusy] = useState(false);
    const fetchStatus = useCallback(async () => {
        const bridge = getBridge();
        if (!bridge) return;
        try {
            setStatus(await bridge.modelStatus(libraryId ? { libraryId } : undefined));
        } catch {
            // Keep previous status when backend is temporarily unavailable.
        }
    }, [libraryId]);

    useEffect(() => {
        let active = true;
        const bridge = getBridge();
        if (!bridge) return undefined;
        void bridge
            .modelStatus(libraryId ? { libraryId } : undefined)
            .then((next) => active && setStatus(next))
            .catch(() => {});
        return () => {
            active = false;
        };
    }, [libraryId]);

    const isPolling = status?.model?.state === 'downloading' || status?.clap?.state === 'running';
    useEffect(() => {
        if (!isPolling) return undefined;
        const timer = window.setInterval(() => void fetchStatus(), POLL_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [fetchStatus, isPolling]);

    const runControl = useCallback(
        async (params: RecommendationModelControlParams) => {
            const bridge = getBridge();
            if (!bridge) return;
            setBusy(true);
            try {
                if (params.action === 'download') {
                    setStatus((prev) => ({
                        clap: prev?.clap ?? { processed: 0, state: 'idle', total: 0 },
                        classificationCount: prev?.classificationCount ?? 0,
                        embeddingCount: prev?.embeddingCount ?? 0,
                        item2vecCount: prev?.item2vecCount ?? 0,
                        model: {
                            downloadedBytes: prev?.model?.downloadedBytes ?? 0,
                            lastError: null,
                            stage: 'model',
                            state: 'downloading',
                            totalBytes: prev?.model?.totalBytes ?? ESTIMATED_MODEL_BYTES,
                            version: prev?.model?.version ?? 'clap-htsat-v1',
                        },
                    }));
                }
                await bridge.modelControl(params);
                await fetchStatus();
            } catch (error) {
                await fetchStatus();
                toast.error({
                    message: error instanceof Error ? error.message : String(error),
                });
            } finally {
                setBusy(false);
            }
        },
        [fetchStatus],
    );

    const runRemoteAnalysis = useCallback(
        async (server: ServerListItem, clearFirst: boolean) => {
            setBusy(true);
            try {
                await startRemoteLibraryAnalysis(server, { clearFirst });
                await fetchStatus();
            } catch (error) {
                toast.error({
                    message: error instanceof Error ? error.message : String(error),
                });
            } finally {
                setBusy(false);
            }
        },
        [fetchStatus],
    );

    return { busy, runControl, runRemoteAnalysis, status };
};

interface ModelControlsProps {
    busy: boolean;
    hasBridge: boolean;
    libraryId?: string;
    mirrorUrl: string;
    model?: RecommendationModelDownloadStatus;
    onControl: (params: RecommendationModelControlParams) => Promise<void>;
    onDeleteModel: () => Promise<void>;
    regionPreset: Preset;
}

const DownloadProgressBlock = (
    props: ModelControlsProps & { model: RecommendationModelDownloadStatus },
) => {
    const { t } = useTranslation();
    const { busy, libraryId, mirrorUrl, model, onControl, regionPreset } = props;
    const { downloadedBytes, stage, state, totalBytes } = model;
    const percent = computePercent(downloadedBytes, totalBytes);
    const sizeText = totalBytes
        ? `${formatMb(downloadedBytes)} / ${formatMb(totalBytes)}`
        : formatMb(downloadedBytes);
    const label = t('setting.localRecommendation_downloadProgress');
    const isDownloading = state === 'downloading';
    const primaryParams: RecommendationModelControlParams = isDownloading
        ? { action: 'pauseDownload', libraryId }
        : makeDownloadParams(regionPreset, mirrorUrl, libraryId);

    const stageText = stage
        ? t(`setting.localRecommendation_stage_${stage}`, { defaultValue: stage })
        : '';
    return (
        <Stack gap="xs" miw={240} w="100%">
            <Group justify="space-between">
                <Text isMuted size="xs">
                    {stageText ? `${label} · ${stageText}` : label}
                </Text>
                <Text isMuted size="xs">
                    {totalBytes ? `${percent}% · ${sizeText}` : sizeText}
                </Text>
            </Group>
            <Progress animated={isDownloading} size="sm" value={percent} />
            <Group gap="xs" justify="flex-end" wrap="nowrap">
                <ActionButton
                    disabled={busy}
                    label={t(`setting.localRecommendation_${isDownloading ? 'pause' : 'resume'}`)}
                    onClick={() => void onControl(primaryParams)}
                    variant={isDownloading ? 'default' : 'filled'}
                />
                <ActionButton
                    disabled={busy}
                    label={t('setting.localRecommendation_cancel')}
                    onClick={() => void onControl({ action: 'cancelDownload', libraryId })}
                    variant="subtle"
                />
            </Group>
        </Stack>
    );
};

const DownloadActionBlock = (props: ModelControlsProps) => {
    const { t } = useTranslation();
    const { busy, hasBridge, libraryId, mirrorUrl, model, onControl, regionPreset } = props;
    const modelError = model?.state === 'error' ? model.lastError : null;
    const params = makeDownloadParams(regionPreset, mirrorUrl, libraryId);

    return (
        <Stack gap="xs" w="100%">
            {modelError && (
                <Text size="xs" style={ERROR_TEXT_STYLE}>
                    {t('setting.localRecommendation_downloadError', { error: modelError })}
                </Text>
            )}
            <Group gap="xs" justify="flex-end" wrap="nowrap">
                <ActionButton
                    disabled={busy || !hasBridge}
                    label={t('setting.localRecommendation_download')}
                    onClick={() => void onControl(params)}
                    variant="filled"
                />
            </Group>
        </Stack>
    );
};

const ModelStatusControl = (props: ModelControlsProps) => {
    const { t } = useTranslation();
    const state = props.model?.state ?? 'missing';
    if (props.model && (state === 'downloading' || state === 'paused')) {
        return <DownloadProgressBlock {...props} model={props.model} />;
    }
    if (props.model && state === 'ready') {
        return (
            <Group gap="xs" justify="flex-end" wrap="nowrap">
                <Badge size="sm" variant="light">
                    {t('setting.localRecommendation_modelReady')}
                </Badge>
                <ActionButton
                    disabled={props.busy}
                    label={t('setting.localRecommendation_deleteModel')}
                    onClick={() => void props.onDeleteModel()}
                    variant="subtle"
                />
            </Group>
        );
    }
    return <DownloadActionBlock {...props} />;
};

const LibraryAnalysisDescription = ({
    currentServer,
    status,
}: {
    currentServer: null | ServerListItem | undefined;
    status: null | RecommendationModelStatus;
}) => {
    const { t } = useTranslation();
    if (!isAnalyzableServer(currentServer)) {
        return (
            <Text isMuted size="xs">
                {t('setting.localRecommendation_noLibrary')}
            </Text>
        );
    }
    const clap = status?.clap;
    const isRunning = clap?.state === 'running';
    const isPaused = clap?.state === 'paused';
    const processed = clap?.processed ?? 0;
    const skipped = clap?.skipped ?? 0;
    const failed = clap?.failed ?? 0;
    const total = clap?.total ?? 0;
    const doneCount =
        total > 0 ? Math.min(total, processed + skipped + failed) : processed + skipped + failed;
    const analyzedCount =
        total > 0
            ? Math.min(total, Math.max(status?.embeddingCount ?? 0, processed + skipped))
            : Math.max(status?.embeddingCount ?? 0, processed + skipped);
    const progressCurrent = total > 0 ? Math.max(doneCount, analyzedCount) : analyzedCount;
    const percent = computePercent(progressCurrent, total);
    const showProgress = isRunning || isPaused || (total > 0 && progressCurrent > 0);
    const failedSuffix =
        failed > 0
            ? ` · ${t('setting.localRecommendation_failedCount', { count: failed, defaultValue: `${failed} failed` })}`
            : '';
    const summaryText = `${t('setting.localRecommendation_currentLibrary', { name: currentServer.name })} · ${t('setting.localRecommendation_analyzedCount', { count: analyzedCount })}${showProgress && total > 0 ? ` (${progressCurrent}/${total} · ${percent}%)` : ''}${failedSuffix}`;

    return (
        <Stack gap="xs" w="100%">
            <Text isMuted size="xs">
                {summaryText}
            </Text>
            {showProgress && <Progress animated={isRunning} size="sm" value={percent} />}
            {clap?.lastError && (failed > 0 || clap.state === 'error') && (
                <Text size="xs" style={ERROR_TEXT_STYLE}>
                    {clap.lastError}
                </Text>
            )}
        </Stack>
    );
};

export const LocalRecommendationSettings = memo(() => {
    const { i18n, t } = useTranslation();
    const settings = useLocalRecommendationSettings();
    const savedPreset = useRegionPreset();
    const currentServer = useCurrentServer();
    const { setSettings } = useSettingsStoreActions();
    const regionPreset = savedPreset ?? getDefaultRegionPresetForLanguage(i18n.language || 'en');
    const analyzable = isAnalyzableServer(currentServer);
    const libraryId = analyzable ? currentServer.id : undefined;
    const { busy, runControl, runRemoteAnalysis, status } = useRecommendationModelState(libraryId);
    const modelState = status?.model?.state ?? 'missing';
    const isModelReady = modelState === 'ready';
    const clapState = status?.clap?.state ?? 'idle';
    const isRunning = clapState === 'running';

    useEffect(() => {
        if (status?.model?.state === 'missing' && settings.enabled) {
            setSettings({ localRecommendation: { enabled: false } });
        }
    }, [setSettings, settings.enabled, status?.model?.state]);

    const startOrRebuild = (clearFirst: boolean) => {
        if (!analyzable) return;
        if (currentServer.type === ServerType.LOCAL) {
            void runControl({
                action: clearFirst ? 'rebuild' : 'start',
                libraryId: currentServer.id,
            });
        } else {
            void runRemoteAnalysis(currentServer, clearFirst);
        }
    };

    const handleToggle = (checked: boolean) => {
        setSettings({ localRecommendation: { enabled: checked } });
        if (!analyzable) return;
        if (checked) {
            startOrRebuild(false);
        } else {
            void runControl({ action: 'pause', libraryId: currentServer.id });
        }
    };

    const handleDeleteModel = async () => {
        setSettings({ localRecommendation: { enabled: false } });
        await runControl({ action: 'deleteModel', libraryId });
    };

    const analysisActionKey = isRunning ? 'pause' : clapState === 'paused' ? 'resume' : 'analyze';

    const options: SettingOption[] = [
        {
            control: (
                <Switch
                    aria-label={t('setting.localRecommendation_enabled')}
                    checked={isModelReady && analyzable && settings.enabled}
                    disabled={!isModelReady || !analyzable}
                    onChange={(event) => handleToggle(event.currentTarget.checked)}
                />
            ),
            description: t(
                !isModelReady
                    ? 'setting.localRecommendation_enabled_notReady'
                    : !analyzable
                      ? 'linkage.localRecNeedsServer'
                      : 'setting.localRecommendation_enabled_description',
            ),
            title: t('setting.localRecommendation_enabled'),
        },
        {
            control: (
                <ModelStatusControl
                    busy={busy}
                    hasBridge={Boolean(getBridge())}
                    libraryId={libraryId}
                    mirrorUrl={settings.mirrorUrl}
                    model={status?.model}
                    onControl={runControl}
                    onDeleteModel={handleDeleteModel}
                    regionPreset={regionPreset}
                />
            ),
            description: t('setting.localRecommendation_modelStatus_description'),
            title: t('setting.localRecommendation_modelStatus'),
        },
        {
            control: (
                <Group gap="xs" justify="flex-end" wrap="nowrap">
                    <ActionButton
                        disabled={busy || !analyzable}
                        label={t(`setting.localRecommendation_${analysisActionKey}`)}
                        onClick={() => {
                            if (isRunning && libraryId) {
                                void runControl({ action: 'pause', libraryId });
                            } else {
                                startOrRebuild(false);
                            }
                        }}
                    />
                    <ActionButton
                        disabled={busy || !analyzable}
                        label={t('setting.localRecommendation_reanalyze')}
                        onClick={() => startOrRebuild(true)}
                    />
                </Group>
            ),
            description: (
                <LibraryAnalysisDescription currentServer={currentServer} status={status} />
            ),
            isHidden: !isModelReady,
            title: t('setting.localRecommendation_libraryAnalysis'),
        },
        {
            control: (
                <TextInput
                    aria-label={t('setting.localRecommendation_mirrorUrl')}
                    onChange={(event) =>
                        setSettings({
                            localRecommendation: { mirrorUrl: event.currentTarget.value },
                        })
                    }
                    placeholder={getMirrorPlaceholder(regionPreset)}
                    size="sm"
                    value={settings.mirrorUrl}
                />
            ),
            description: t('setting.localRecommendation_mirrorUrl_description'),
            isHidden: modelState !== 'missing' && modelState !== 'error',
            title: t('setting.localRecommendation_mirrorUrl'),
        },
    ];

    return (
        <SettingsSection
            options={options}
            sectionId="playback-local-rec"
            title={t('setting.localRecommendation')}
        />
    );
});
