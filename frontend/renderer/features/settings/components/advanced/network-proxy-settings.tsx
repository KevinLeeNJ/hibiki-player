import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { Switch } from '/@/shared/components/switch/switch';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { toast } from '/@/shared/components/toast/toast';

const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

export const NetworkProxySettings = memo(() => {
    const { t } = useTranslation();
    const [enabled, setEnabled] = useState(false);
    const [proxyUrl, setProxyUrl] = useState('');

    useEffect(() => {
        if (!localSettings) return;
        let cancelled = false;
        void Promise.all([
            localSettings.get('network_proxy_enabled'),
            localSettings.get('network_proxy_url'),
        ]).then(([storedEnabled, storedUrl]) => {
            if (cancelled) return;
            setEnabled(storedEnabled === true || storedEnabled === 'true');
            setProxyUrl(typeof storedUrl === 'string' ? storedUrl : '');
        });
        return () => {
            cancelled = true;
        };
    }, []);

    if (!isDesktop()) {
        return null;
    }

    const handleToggle = async (checked: boolean) => {
        setEnabled(checked);
        try {
            await localSettings?.set('network_proxy_enabled', checked);
        } catch (error) {
            setEnabled(!checked);
            toast.error({ message: (error as Error).message });
        }
    };

    const handleSaveUrl = async (rawValue: string) => {
        const trimmed = rawValue.trim();
        setProxyUrl(trimmed);
        try {
            await localSettings?.set('network_proxy_url', trimmed);
        } catch (error) {
            toast.error({ message: (error as Error).message });
        }
    };

    const options: SettingOption[] = [
        {
            control: (
                <Switch
                    checked={enabled}
                    onChange={(e) => void handleToggle(e.currentTarget.checked)}
                />
            ),
            description: t('setting.networkProxy', { context: 'description' }),
            title: t('setting.networkProxy'),
        },
        {
            control: (
                <TextInput
                    aria-label={t('setting.networkProxyUrl')}
                    disabled={!enabled}
                    onBlur={(e) => void handleSaveUrl(e.currentTarget.value)}
                    onChange={(e) => setProxyUrl(e.currentTarget.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            void handleSaveUrl(e.currentTarget.value);
                        }
                    }}
                    placeholder={t('setting.networkProxyUrl_placeholder')}
                    value={proxyUrl}
                />
            ),
            description: t('setting.networkProxyUrl', { context: 'description' }),
            title: t('setting.networkProxyUrl'),
        },
    ];

    return <SettingsSection options={options} title={t('setting.networkProxy')} />;
});
