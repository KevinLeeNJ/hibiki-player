import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { getDesktopBridge, isDesktop as isDesktopRuntime } from '/@/renderer/platform/runtime';
import { useCssSettings, useSettingsStoreActions } from '/@/renderer/store';
import { sanitizeCss } from '/@/renderer/utils/sanitize';
import { Button } from '/@/shared/components/button/button';
import { Code } from '/@/shared/components/code/code';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';
import { Textarea } from '/@/shared/components/textarea/textarea';

export const StylesSettings = memo(() => {
    const [open, setOpen] = useState(false);
    const { t } = useTranslation();

    const utils = isDesktopRuntime() ? (getDesktopBridge()?.utils ?? null) : null;
    const isDesktop = isDesktopRuntime();

    const { content, enabled } = useCssSettings();
    const [css, setCss] = useState(content);

    const { setSettings } = useSettingsStoreActions();

    const handleSave = async () => {
        setSettings({
            css: {
                content: css,
                enabled,
            },
        });

        if (utils) {
            try {
                await utils.saveCustomCss(css);
            } catch (error) {
                console.error('Failed to save custom css file', error);
            }
        }
    };

    const handleOpenFolder = async () => {
        if (!utils) return;

        try {
            await utils.openCustomCssFolder();
        } catch (error) {
            console.error('Failed to open custom css folder', error);
        }
    };

    useEffect(() => {
        if (content !== css) {
            setCss(content);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- Reason: This is to only fire if an external source updates the stores css.content
    }, [content]);

    const options: SettingOption[] = [
        {
            control: (
                <Switch
                    checked={enabled}
                    onChange={(e) => {
                        setSettings({
                            css: {
                                content,
                                enabled: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.customCssEnable', {
                context: 'description',
            }),
            note: t('setting.customCssNotice'),
            title: t('setting.customCssEnable'),
        },
        {
            control: (
                <>
                    {isDesktop && (
                        <Button onClick={handleOpenFolder} size="compact-md" variant="default">
                            {t('common.openFolder', { postProcess: 'titleCase' })}
                        </Button>
                    )}
                    {open && (
                        <Button onClick={handleSave} size="compact-md" variant="default">
                            {t('common.save')}
                        </Button>
                    )}
                    <Button onClick={() => setOpen(!open)} size="compact-md" variant="default">
                        {t(open ? 'common.close' : 'common.edit', {})}
                    </Button>
                </>
            ),
            description: t('setting.customCss', {
                context: 'description',
            }),
            indent: true,
            isHidden: !enabled,
            title: t('setting.customCss'),
        },
    ];

    return (
        <SettingsSection
            extra={
                enabled && open ? (
                    <Stack gap="sm">
                        <Textarea
                            autosize
                            minRows={8}
                            onBlur={(e) => setCss(sanitizeCss(`<style>${e.currentTarget.value}`))}
                            onChange={(e) => setCss(e.currentTarget.value)}
                            value={css}
                        />
                        <Text isMuted size="sm">
                            {t('common.preview')}:
                        </Text>
                        <Code block>{css}</Code>
                    </Stack>
                ) : undefined
            }
            options={options}
            title={t('setting.customCss')}
        />
    );
});
