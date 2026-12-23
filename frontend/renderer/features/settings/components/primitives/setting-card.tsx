import clsx from 'clsx';
import { ReactNode } from 'react';

import styles from './setting-card.module.css';

interface SettingCardProps {
    action?: ReactNode;
    children: ReactNode;
    className?: string;
    compact?: boolean;
    padded?: boolean;
    subtitle?: ReactNode;
    title?: ReactNode;
}

export const SettingCard = ({
    action,
    children,
    className,
    compact = false,
    padded = false,
    subtitle,
    title,
}: SettingCardProps) => {
    const hasHeader = Boolean(title || subtitle || action);

    return (
        <section className={clsx(styles.card, className)}>
            {hasHeader && (
                <div className={clsx(styles.header, compact && styles.headerCompact)}>
                    <div className={styles.headerMeta}>
                        {title && (
                            <div className={clsx(styles.title, compact && styles.titleCompact)}>
                                {title}
                            </div>
                        )}
                        {subtitle && <div className={styles.subtitle}>{subtitle}</div>}
                    </div>
                    {action}
                </div>
            )}
            <div
                className={clsx(
                    styles.body,
                    padded && (compact ? styles.bodyPaddedCompact : styles.bodyPadded),
                )}
            >
                {children}
            </div>
        </section>
    );
};
