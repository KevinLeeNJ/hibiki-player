import { useTranslation } from 'react-i18next';

import { FullscreenPlayerSettings } from '/@/renderer/features/settings/components/general/fullscreen-player-settings';
import {
    ListConfigBooleanControl,
    ListConfigTable,
} from '/@/renderer/features/shared/components/list-config-menu';
import {
    PlayerItem,
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
    useGeneralSettings,
} from '/@/renderer/store';
import { Fieldset } from '/@/shared/components/fieldset/fieldset';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Stack } from '/@/shared/components/stack/stack';

export const FullScreenPlayerSettingsForm = () => {
    const { t } = useTranslation();
    const {
        coverArtSize,
        playerItemAlignment,
        titleDisplayType,
        titleLineCount,
        useImageAspectRatio,
    } = useFullScreenPlayerStore();
    const { setStore } = useFullScreenPlayerStoreActions();
    const { playerItems } = useGeneralSettings();

    const isTitleEnabled = !playerItems.find((item) => item.id === PlayerItem.TITLE)?.disabled;

    const playerOptions = [
        {
            component: (
                <ListConfigBooleanControl
                    onChange={(value) => setStore({ useImageAspectRatio: value })}
                    value={useImageAspectRatio}
                />
            ),
            description: t('page.fullscreenPlayer.config.useImageAspectRatio', {
                context: 'description',
            }),
            id: 'useImageAspectRatio',
            label: t('page.fullscreenPlayer.config.useImageAspectRatio'),
        },
        {
            component: (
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
                    w="100%"
                />
            ),
            description: t('page.fullscreenPlayer.config.coverArtSize', {
                context: 'description',
            }),
            id: 'coverArtSize',
            label: t('page.fullscreenPlayer.config.coverArtSize'),
        },
        {
            component: (
                <SegmentedControl
                    data={[
                        { label: t('common.left'), value: 'left' },
                        { label: t('common.center'), value: 'center' },
                        { label: t('common.right'), value: 'right' },
                    ]}
                    onChange={(value) =>
                        setStore({ playerItemAlignment: value as 'center' | 'left' | 'right' })
                    }
                    value={playerItemAlignment}
                    w="100%"
                />
            ),
            description: t('page.fullscreenPlayer.config.playerItemAlignment', {
                context: 'description',
            }),
            id: 'playerItemAlignment',
            label: t('page.fullscreenPlayer.config.playerItemAlignment'),
        },
        {
            component: (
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
                    width="100%"
                />
            ),
            description: t('page.fullscreenPlayer.config.titleDisplayType', {
                context: 'description',
            }),
            id: 'titleDisplayType',
            isHidden: !isTitleEnabled,
            label: t('page.fullscreenPlayer.config.titleDisplayType'),
        },
        {
            component: (
                <NumberInput
                    defaultValue={titleLineCount}
                    hideControls={false}
                    max={10}
                    min={1}
                    onBlur={(e) => setStore({ titleLineCount: Number(e.currentTarget.value) })}
                    step={1}
                    width={100}
                />
            ),
            description: t('page.fullscreenPlayer.config.titleLineCount', {
                context: 'description',
            }),
            id: 'titleLineCount',
            isHidden: !(isTitleEnabled && titleDisplayType === 'multiLine'),
            label: t('page.fullscreenPlayer.config.titleLineCount'),
        },
    ];

    return (
        <Stack gap="sm">
            <Fieldset legend={t('page.setting.fullscreenPlayer')}>
                <ListConfigTable options={playerOptions} />
            </Fieldset>
            <Fieldset legend={t('page.setting.playerItems')}>
                <FullscreenPlayerSettings showDescription />
            </Fieldset>
        </Stack>
    );
};
