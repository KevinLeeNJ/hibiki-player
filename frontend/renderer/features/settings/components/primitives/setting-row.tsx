import clsx from 'clsx';
import React, { memo } from 'react';

import styles from './setting-row.module.css';

import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';

interface SettingRowProps {
    compact?: boolean;
    control: React.ReactNode;
    description?: React.ReactNode | string;
    indent?: boolean;
    note?: string;
    showDescription?: boolean;
    title: React.ReactNode | string;
}

export const SettingRow = memo(
    ({
        compact = false,
        control,
        description,
        indent = false,
        note,
        showDescription = true,
        title,
    }: SettingRowProps) => {
        return (
            <div
                className={clsx(
                    styles.row,
                    compact && styles.rowCompact,
                    indent && styles.rowIndented,
                )}
            >
                <div className={styles.meta}>
                    <Group gap="xs" wrap="nowrap">
                        <Text isNoSelect size={compact ? 'sm' : 'md'}>
                            {title}
                        </Text>
                        {note && (
                            <Tooltip label={note} openDelay={0}>
                                <Icon icon="info" size="sm" />
                            </Tooltip>
                        )}
                    </Group>
                    {showDescription &&
                        (React.isValidElement(description) ? (
                            description
                        ) : typeof description === 'string' && description.trim() !== '' ? (
                            <Text isMuted isNoSelect size={compact ? 'xs' : 'sm'}>
                                {description}
                            </Text>
                        ) : null)}
                </div>
                <div className={clsx(styles.control, compact && styles.controlCompact)}>
                    {control}
                </div>
            </div>
        );
    },
);
