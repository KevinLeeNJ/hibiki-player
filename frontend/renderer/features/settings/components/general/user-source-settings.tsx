import type { UserSourceBridge, UserSourceStatus } from '/@/shared/backend/streaming';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import { SettingsSection } from '/@/renderer/features/settings/components/settings-section';
import { ALL_STREAMING_PLATFORMS } from '/@/renderer/features/settings/utils/region-presets';
import { Button } from '/@/shared/components/button/button';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Text } from '/@/shared/components/text/text';

const key = 'setting.onlineSearch.userSources' as const;

const ERROR_BANNER_STYLE = {
    background: 'color-mix(in srgb, var(--theme-colors-state-error) 12%, transparent)',
    border: '1px solid color-mix(in srgb, var(--theme-colors-state-error) 35%, transparent)',
    borderRadius: 'var(--lg-radius-sm, 8px)',
    color: 'var(--theme-colors-state-error)',
    fontSize: '0.8125rem',
    padding: '0.5rem 0.75rem',
} as const;

export function UserSourceSettings({ api }: { api: UserSourceBridge }) {
    const { t } = useTranslation();
    const { busy, error, isLoading, records, run, status } = useSources(api);
    const control = <ImportSource api={api} busy={busy} run={run} />;
    const extra = (
        <>
            {error && (
                <div role="alert" style={ERROR_BANNER_STYLE}>
                    {error}
                </div>
            )}
            {isLoading && records.length === 0 && (
                <div style={{ display: 'flex', justifyContent: 'center', padding: '0.75rem 0' }}>
                    <Spinner />
                </div>
            )}
            {!isLoading && records.length === 0 && !error && (
                <Text isMuted size="sm">
                    {t('common.noResultsFromQuery')}
                </Text>
            )}
            {records.map(({ active, author, id, name, version }) => (
                <SettingRow
                    compact
                    control={
                        <SourceActions
                            active={active}
                            busy={busy}
                            onDelete={() =>
                                run(async () => {
                                    if (!(await api.delete(id))) {
                                        throw new Error(t(`${key}.deleteFailed`));
                                    }
                                })
                            }
                            onToggle={() => run(() => api.activate(active ? null : id))}
                        />
                    }
                    description={
                        active && status?.initialized && status.activeId === id ? (
                            <SupportedPlatforms status={status} />
                        ) : (
                            author
                        )
                    }
                    key={id}
                    title={[name, version].filter(Boolean).join(' ')}
                />
            ))}
        </>
    );
    return (
        <SettingsSection
            extra={extra}
            options={[{ control, description: t(`${key}.warning`), title: t(`${key}.script`) }]}
            sectionId="online-user-sources"
            title={t(`${key}.title`)}
        />
    );
}

function ImportSource({
    api,
    busy,
    run,
}: {
    api: UserSourceBridge;
    busy: boolean;
    run: ReturnType<typeof useSources>['run'];
}) {
    const { t } = useTranslation();
    const input = useRef<HTMLInputElement>(null);
    const importFile = async (file: File) => {
        if (!/\.js$/i.test(file.name) || file.size > 2 * 1024 * 1024) {
            throw new Error(t(`${key}.invalidFile`));
        }
        await api.importScript(await file.text(), true);
    };
    return (
        <>
            <input
                accept=".js"
                hidden
                onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (file) run(() => importFile(file));
                }}
                ref={input}
                type="file"
            />
            <Button disabled={busy} onClick={() => input.current?.click()}>
                {t(`${key}.import`)}
            </Button>
        </>
    );
}

function SourceActions({
    active,
    busy,
    onDelete,
    onToggle,
}: {
    active: boolean;
    busy: boolean;
    onDelete: () => void;
    onToggle: () => void;
}) {
    const { t } = useTranslation();
    const [confirm, setConfirm] = useState(false);
    return (
        <>
            <Button
                disabled={busy}
                onClick={confirm ? () => setConfirm(false) : onToggle}
                variant={confirm ? 'default' : 'default'}
            >
                {confirm ? t('common.cancel') : active ? t(`${key}.disable`) : t(`${key}.activate`)}
            </Button>
            <Button
                disabled={busy}
                onClick={confirm ? onDelete : () => setConfirm(true)}
                variant={confirm ? 'state-error' : 'subtle'}
            >
                {confirm ? t(`${key}.confirmDelete`) : t('common.delete')}
            </Button>
        </>
    );
}

function SupportedPlatforms({ status }: { status: UserSourceStatus }) {
    const { t } = useTranslation();
    const platforms = ALL_STREAMING_PLATFORMS.filter(
        (code) => code !== 'bili' && status.sources[code]?.length,
    ).map((code) => t(`setting.onlineSearch.platforms.${code}`));
    return (
        <span>
            {platforms.length
                ? t(`${key}.supported`, { platforms: platforms.join(', ') })
                : t(`${key}.unsupported`)}
        </span>
    );
}

function useSources(api: UserSourceBridge) {
    const client = useQueryClient();
    const list = useQuery({ queryFn: () => api.list(), queryKey: ['userSources', 'list'] });
    const status = useQuery({ queryFn: () => api.status(), queryKey: ['userSources', 'status'] });
    const mutation = useMutation({
        mutationFn: (action: () => Promise<unknown>) => action(),
        onSettled: () => client.invalidateQueries({ queryKey: ['userSources'] }),
    });

    const error = mutation.error ?? list.error ?? status.error ?? status.data?.error;
    return {
        busy: mutation.isPending,
        error: error instanceof Error ? error.message : error,
        isLoading: list.isLoading,
        records: list.data ?? [],
        run: mutation.mutate,
        status: status.data,
    };
}
