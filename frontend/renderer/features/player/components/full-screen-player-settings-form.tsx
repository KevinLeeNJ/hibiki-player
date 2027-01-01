import { useTranslation } from 'react-i18next';
import { shallow } from 'zustand/shallow';

import { FullscreenPlayerSettings } from '/@/renderer/features/settings/components/general/fullscreen-player-settings';
import { QuickSettingsShell } from '/@/renderer/features/settings/components/primitives/quick-settings-shell';
import { SettingCard } from '/@/renderer/features/settings/components/primitives/setting-card';
import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import {
    PlayerItem,
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
    useGeneralSettings,
} from '/@/renderer/store';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Switch } from '/@/shared/components/switch/switch';

export const FullScreenPlayerSettingsForm = () => {
    const { t } = useTranslation();
    const {
        coverArtSize,
        playerItemAlignment,
        titleDisplayType,
        titleLineCount,
        useImageAspectRatio,
    } = useFullScreenPlayerStore(
        (state) => ({
            coverArtSize: state.coverArtSize,
            playerItemAlignment: state.playerItemAlignment,
            titleDisplayType: state.titleDisplayType,
            titleLineCount: state.titleLineCount,
            useImageAspectRatio: state.useImageAspectRatio,
        }),
        shallow,
    );
    const { setStore } = useFullScreenPlayerStoreActions();
    const { playerItems } = useGeneralSettings();

    const isTitleEnabled = !playerItems.find((item) => item.id === PlayerItem.TITLE)?.disabled;

    return (
        <QuickSettingsShell title={t('page.setting.fullscreenPlayer')}>
            <SettingCard>
                <SettingRow
                    control={
                        <Switch
                            aria-label={t('page.fullscreenPlayer.config.useImageAspectRatio')}
                            checked={useImageAspectRatio}
                            onChange={(e) =>
                                setStore({ useImageAspectRatio: e.currentTarget.checked })
                            }
                        />
                    }
                    description={t('page.fullscreenPlayer.config.useImageAspectRatio', {
                        context: 'description',
                    })}
                    title={t('page.fullscreenPlayer.config.useImageAspectRatio')}
                />
                <SettingRow
                    control={
                        <Slider
                            defaultValue={coverArtSize}
                            label={(value) => `${value}%`}
                            marks={[
                                { label: '60%', value: 60 },
                                { label: '80%', value: 80 },
                                { label: '100%', value: 100 },
                            ]}
                            max={100}
                            min={55}
                            onChangeEnd={(value) => setStore({ coverArtSize: Number(value) })}
                        />
                    }
                    description={t('page.fullscreenPlayer.config.coverArtSize', {
                        context: 'description',
                    })}
                    title={t('page.fullscreenPlayer.config.coverArtSize')}
                />
                <SettingRow
                    control={
                        <SegmentedControl
                            data={[
                                { label: t('common.left'), value: 'left' },
                                { label: t('common.center'), value: 'center' },
                                { label: t('common.right'), value: 'right' },
                            ]}
                            onChange={(value) =>
                                setStore({
                                    playerItemAlignment: value as 'center' | 'left' | 'right',
                                })
                            }
                            value={playerItemAlignment}
                        />
                    }
                    description={t('page.fullscreenPlayer.config.playerItemAlignment', {
                        context: 'description',
                    })}
                    title={t('page.fullscreenPlayer.config.playerItemAlignment')}
                />
                {isTitleEnabled && (
                    <SettingRow
                        control={
                            <Select
                                data={[
                                    {
                                        label: t('page.fullscreenPlayer.config.titleDisplayType', {
                                            context: 'optionMultiLine',
                                        }),
                                        value: 'multiLine',
                                    },
                                    {
                                        label: t('page.fullscreenPlayer.config.titleDisplayType', {
                                            context: 'optionScroll',
                                        }),
                                        value: 'scroll',
                                    },
                                ]}
                                onChange={(value) =>
                                    setStore({ titleDisplayType: value as 'multiLine' | 'scroll' })
                                }
                                value={titleDisplayType}
                            />
                        }
                        description={t('page.fullscreenPlayer.config.titleDisplayType', {
                            context: 'description',
                        })}
                        title={t('page.fullscreenPlayer.config.titleDisplayType')}
                    />
                )}
                {isTitleEnabled && titleDisplayType === 'multiLine' && (
                    <SettingRow
                        control={
                            <NumberInput
                                defaultValue={titleLineCount}
                                hideControls={false}
                                max={10}
                                min={1}
                                onBlur={(e) =>
                                    setStore({ titleLineCount: Number(e.currentTarget.value) })
                                }
                                step={1}
                            />
                        }
                        description={t('page.fullscreenPlayer.config.titleLineCount', {
                            context: 'description',
                        })}
                        title={t('page.fullscreenPlayer.config.titleLineCount')}
                    />
                )}
            </SettingCard>
            <SettingCard padded title={t('page.setting.playerItems')}>
                <FullscreenPlayerSettings showDescription />
            </SettingCard>
        </QuickSettingsShell>
    );
};
