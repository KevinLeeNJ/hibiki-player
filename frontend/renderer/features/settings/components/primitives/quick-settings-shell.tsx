import { closeAllModals } from '@mantine/modals';
import { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './quick-settings-shell.module.css';

import { ActionIcon } from '/@/shared/components/action-icon/action-icon';

interface QuickSettingsShellProps {
    actions?: ReactNode;
    children: ReactNode;
    onClose?: () => void;
    subtitle?: ReactNode;
    title: ReactNode;
}

export const QuickSettingsShell = ({
    actions,
    children,
    onClose,
    subtitle,
    title,
}: QuickSettingsShellProps) => {
    const { t } = useTranslation();

    return (
        <div className={styles.shell}>
            <div className={styles.header}>
                <div className={styles.titleWrap}>
                    <div className={styles.title}>{title}</div>
                    {subtitle && <div className={styles.subtitle}>{subtitle}</div>}
                </div>
                <div className={styles.actions}>
                    {actions}
                    <ActionIcon
                        aria-label={t('common.close', { defaultValue: 'Close' })}
                        icon="x"
                        onClick={onClose ?? (() => closeAllModals())}
                        size="sm"
                        variant="subtle"
                    />
                </div>
            </div>
            <div className={styles.scroll}>
                <div className={styles.body}>{children}</div>
            </div>
        </div>
    );
};
