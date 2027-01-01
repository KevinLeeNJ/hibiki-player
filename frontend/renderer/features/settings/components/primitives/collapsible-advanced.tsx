import { Collapse } from '@mantine/core';
import clsx from 'clsx';
import { ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './collapsible-advanced.module.css';

import { Badge } from '/@/shared/components/badge/badge';
import { Icon } from '/@/shared/components/icon/icon';

interface CollapsibleAdvancedProps {
    children: ReactNode;
    className?: string;
    count?: number;
    defaultOpen?: boolean;
    label?: string;
    summary?: string;
}

export const CollapsibleAdvanced = ({
    children,
    className,
    count,
    defaultOpen = false,
    label,
    summary,
}: CollapsibleAdvancedProps) => {
    const { t } = useTranslation();
    const [opened, setOpened] = useState(defaultOpen);

    return (
        <div className={clsx(styles.container, className)}>
            <button
                aria-expanded={opened}
                className={styles.trigger}
                onClick={() => setOpened((prev) => !prev)}
                type="button"
            >
                <div className={styles.labelGroup}>
                    <span className={styles.label}>
                        {label ??
                            t('setting.advancedOptions', { defaultValue: 'Advanced options' })}
                    </span>
                    {count !== undefined && count > 0 && (
                        <Badge size="xs" variant="light">
                            {count}
                        </Badge>
                    )}
                    {summary && <span className={styles.summary}>{summary}</span>}
                </div>
                <span className={clsx(styles.chevron, opened && styles.chevronOpen)}>
                    <Icon icon="arrowDownS" size="md" />
                </span>
            </button>
            <Collapse expanded={opened}>
                <div className={styles.body}>{children}</div>
            </Collapse>
        </div>
    );
};
