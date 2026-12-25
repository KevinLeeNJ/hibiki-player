import clsx from 'clsx';
import { ReactNode, useEffect, useRef, useState } from 'react';

import styles from './setting-card.module.css';

import {
    consumePendingSettingsSectionId,
    subscribeSettingsSectionFocus,
} from '/@/renderer/features/settings/utils/settings-section-focus';

interface SettingCardProps {
    action?: ReactNode;
    children: ReactNode;
    className?: string;
    compact?: boolean;
    padded?: boolean;
    sectionId?: string;
    subtitle?: ReactNode;
    title?: ReactNode;
}

export const SettingCard = ({
    action,
    children,
    className,
    compact = false,
    padded = false,
    sectionId,
    subtitle,
    title,
}: SettingCardProps) => {
    const hasHeader = Boolean(title || subtitle || action);
    const cardRef = useRef<HTMLElement>(null);
    const [highlighted, setHighlighted] = useState(false);

    useEffect(() => {
        if (!sectionId) return undefined;
        let timer: null | ReturnType<typeof setTimeout> = null;
        const focus = () => {
            cardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
            setHighlighted(true);
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => setHighlighted(false), 1600);
        };
        if (consumePendingSettingsSectionId(sectionId)) {
            requestAnimationFrame(focus);
        }
        const unsubscribe = subscribeSettingsSectionFocus((target) => {
            if (target === sectionId && consumePendingSettingsSectionId(sectionId)) {
                requestAnimationFrame(focus);
            }
        });
        return () => {
            unsubscribe();
            if (timer) clearTimeout(timer);
        };
    }, [sectionId]);

    return (
        <section
            className={clsx(styles.card, className)}
            data-settings-section={sectionId}
            id={sectionId}
            ref={cardRef}
            style={
                highlighted
                    ? {
                          outline:
                              '1.5px solid var(--lg-theme-accent, var(--theme-colors-primary))',
                          outlineOffset: '2px',
                      }
                    : undefined
            }
        >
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
