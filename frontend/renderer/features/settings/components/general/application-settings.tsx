import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { settingOptions } from '../setting-option';

import { languages } from '/@/i18n/i18n';
import { SettingsSection } from '/@/renderer/features/settings/components/settings-section';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useCurrentServer } from '/@/renderer/store';
import {
    SideQueueType,
    useFontSettings,
    useGeneralSettings,
    useSettingsStore,
    useSettingsStoreActions,
    useWindowSettings,
} from '/@/renderer/store/settings.store';
import { type Font, FONT_OPTIONS } from '/@/renderer/types/fonts';
import { FileInput } from '/@/shared/components/file-input/file-input';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { toast } from '/@/shared/components/toast/toast';
import { ServerType } from '/@/shared/types/domain-types';
import { FontType } from '/@/shared/types/types';

const desktop = isDesktop() ? getDesktopBridge() : null;
const localSettings = desktop?.localSettings;
const getPathForFile = desktop?.fileDrop?.getPathForFile ?? desktop?.getPathForFile;

export const ApplicationSettings = memo(() => {
    const { t } = useTranslation();
    const currentServer = useCurrentServer();
    const isJellyfin = currentServer?.type === ServerType.JELLYFIN;
    const settings = useGeneralSettings();
    const windowSettings = useWindowSettings();
    const notifyEnabled = useSettingsStore((state) => state.playback.scrobble.notify);
    const fontSettings = useFontSettings();
    const { setSettings } = useSettingsStoreActions();
    const [localFonts, setLocalFonts] = useState<Font[]>([]);

    const sideQueueOptions = useMemo(
        () => [
            {
                label: t('setting.sidePlayQueueStyle', {
                    context: 'optionAttached',
                }),
                value: 'sideQueue',
            },
            {
                label: t('setting.sidePlayQueueStyle', {
                    context: 'optionDetached',
                }),
                value: 'sideDrawerQueue',
            },
        ],
        [t],
    );

    const fontTypes = useMemo<Font[]>(() => {
        const types: Font[] = [
            {
                label: t('setting.fontType', {
                    context: 'optionBuiltIn',
                }),
                value: FontType.BUILT_IN,
            },
        ];

        if (window.queryLocalFonts) {
            types.push({
                label: t('setting.fontType', { context: 'optionSystem' }),
                value: FontType.SYSTEM,
            });
        }

        if (isDesktop()) {
            types.push({
                label: t('setting.fontType', { context: 'optionCustom' }),
                value: FontType.CUSTOM,
            });
        }

        return types;
    }, [t]);

    const onFontError = useCallback(
        (file: string) => {
            toast.error({
                message: `${file} is not a valid font file`,
            });

            setSettings({
                font: {
                    ...fontSettings,
                    custom: null,
                },
            });
        },
        [fontSettings, setSettings],
    );

    useEffect(() => {
        if (localSettings) {
            localSettings.fontError(onFontError);

            return () => {
                desktop?.ipc?.removeAllListeners('custom-font-error');
            };
        }

        return () => {};
    }, [onFontError]);

    useEffect(() => {
        const getFonts = async () => {
            if (
                fontSettings.type === FontType.SYSTEM &&
                localFonts.length === 0 &&
                window.queryLocalFonts
            ) {
                try {
                    const status = await navigator.permissions.query({
                        name: 'local-fonts' as any,
                    });

                    if (status.state === 'denied') {
                        throw new Error(t('error.localFontAccessDenied'));
                    }

                    const data = await window.queryLocalFonts();
                    setLocalFonts(
                        data.map((font) => ({
                            label: font.fullName,
                            value: font.postscriptName,
                        })),
                    );
                } catch (error) {
                    console.error('Failed to get local fonts', error);
                    toast.error({
                        message: t('error.systemFontError'),
                    });

                    setSettings({
                        font: {
                            ...fontSettings,
                            type: FontType.BUILT_IN,
                        },
                    });
                }
            }
        };
        getFonts();
    }, [fontSettings, localFonts, setSettings, t]);

    const option = settingOptions(t);
    const general = (patch: Partial<typeof settings>) =>
        setSettings({ general: { ...settings, ...patch } });
    const font = (patch: Partial<typeof fontSettings>) =>
        setSettings({ font: { ...fontSettings, ...patch } });
    const autoSave = (patch: Partial<typeof settings.autoSave>) =>
        general({ autoSave: { ...settings.autoSave, ...patch } });

    type Flag = {
        [K in keyof typeof settings]-?: (typeof settings)[K] extends boolean ? K : never;
    }[keyof typeof settings];
    const toggle = (key: Flag, label = t('setting.' + key), title = 'setting.' + key) =>
        option(
            title,
            <Switch
                aria-label={label}
                defaultChecked={settings[key]}
                onChange={(event) => general({ [key]: event.currentTarget.checked })}
            />,
        );

    const notify = async (checked: boolean) => {
        if (
            Notification.permission === 'denied' ||
            (Notification.permission !== 'granted' &&
                (await Notification.requestPermission()) !== 'granted')
        ) {
            toast.error({ message: t('error.notificationDenied') });
            return;
        }
        setSettings({ playback: { scrobble: { notify: checked } } });
    };

    const options = [
        option(
            'setting.language',
            <Select
                data={languages.map(({ label, value }) => ({
                    label: `${label} (${value})`,
                    value,
                }))}
                onChange={(language) => {
                    if (language) general({ language });
                }}
                value={settings.language}
            />,
        ),
        option(
            'setting.fontType',
            <Select
                data={fontTypes}
                onChange={(type) => {
                    if (type) font({ type: type as FontType });
                }}
                value={fontSettings.type}
            />,
            { isHidden: fontTypes.length === 1 },
        ),
        option(
            'setting.font',
            <Select
                data={FONT_OPTIONS}
                onChange={(builtIn) => {
                    if (builtIn) font({ builtIn });
                }}
                searchable
                value={fontSettings.builtIn}
            />,
            { isHidden: fontSettings.type !== FontType.BUILT_IN },
        ),
        option(
            'setting.font',
            <Select
                data={localFonts}
                onChange={(system) => {
                    if (system) font({ system });
                }}
                searchable
                value={fontSettings.system}
            />,
            { isHidden: fontSettings.type !== FontType.SYSTEM },
        ),
        option(
            'setting.customFontPath',
            <FileInput
                accept=".ttc,.ttf,.otf,.woff,.woff2"
                clearable
                defaultValue={
                    fontSettings.custom
                        ? new File(
                              [],
                              fontSettings.custom.split(desktop?.utils?.separator || '').pop()!,
                          )
                        : null
                }
                onChange={async (file) => {
                    const custom = file ? getPathForFile?.(file) || null : null;
                    await localSettings?.setSync('local_font_path', custom);
                    font({ custom });
                }}
            />,
            { isHidden: !isDesktop() || fontSettings.type !== FontType.CUSTOM },
        ),
        option(
            'setting.zoom',
            <NumberInput
                max={300}
                min={50}
                onBlur={(event) => {
                    if (!event) return;
                    const value = event.currentTarget.value;
                    const zoomFactor = value
                        ? Math.min(Math.max(Number(value), 50), 300)
                        : settings.zoomFactor;
                    general({ zoomFactor });
                    localSettings!.setZoomFactor(zoomFactor);
                }}
                value={settings.zoomFactor}
            />,
            { isHidden: !isDesktop() },
        ),
        option(
            'setting.savePlayQueue',
            <Switch
                checked={settings.resume}
                onChange={(event) => general({ resume: event.currentTarget.checked })}
            />,
        ),
        option(
            'setting.windowBarTrackinfo',
            <Switch
                aria-label={t('setting.windowBarTrackinfo')}
                checked={windowSettings.windowBarTrackinfo}
                onChange={(event) =>
                    setSettings({ window: { windowBarTrackinfo: event.currentTarget.checked } })
                }
            />,
            { isHidden: isDesktop() },
        ),
        option(
            'setting.confirmQueueChanges',
            <Switch
                aria-label={t('setting.confirmQueueChanges')}
                checked={settings.confirmQueueChanges}
                onChange={(event) => general({ confirmQueueChanges: event.currentTarget.checked })}
            />,
        ),
        toggle('homeFeature'),
        toggle('albumBackground'),
        toggle('artistBackground'),
        toggle('nativeAspectRatio', 'Toggle using native aspect ratio', 'setting.imageAspectRatio'),
        option(
            'setting.sidePlayQueueStyle',
            <Select
                data={sideQueueOptions}
                defaultValue={settings.sideQueueType}
                onChange={(value) => general({ sideQueueType: value as SideQueueType })}
            />,
        ),
        toggle('showFavorites'),
        {
            control: (
                <Switch
                    aria-label={t('setting.showRatings')}
                    checked={settings.showRatings}
                    disabled={isJellyfin}
                    onChange={(event) => general({ showRatings: event.currentTarget.checked })}
                />
            ),
            description: isJellyfin
                ? t('linkage.jellyfinRatingsUnsupported')
                : t('setting.showRatings', { context: 'description' }),
            title: t('setting.showRatings'),
        },
        toggle('blurExplicitImages'),
        toggle('enableGridMultiSelect'),
        toggle('playerbarOpenDrawer'),
        option(
            'setting.autosave',
            <Switch
                aria-label={t('setting.autosave')}
                defaultChecked={settings.autoSave.enabled}
                onChange={(event) => autoSave({ enabled: event.currentTarget.checked })}
            />,
        ),
        option(
            'setting.autosaveCount',
            <NumberInput
                min={1}
                onBlur={(event) => {
                    if (!event) return;
                    const value = event.currentTarget.value;
                    autoSave({
                        count: value ? Math.max(Number(value), 1) : settings.autoSave.count,
                    });
                }}
                value={settings.autoSave.count}
            />,
            { isHidden: !settings.autoSave.enabled },
        ),
        option(
            'setting.notify',
            <Switch
                aria-label="Toggle notify"
                defaultChecked={notifyEnabled}
                onChange={(event) => notify(event.currentTarget.checked)}
            />,
            { isHidden: !('Notification' in window) },
        ),
    ];
    return (
        <SettingsSection
            options={options}
            sectionId="appearance-application"
            title={t('page.setting.application')}
        />
    );
});
