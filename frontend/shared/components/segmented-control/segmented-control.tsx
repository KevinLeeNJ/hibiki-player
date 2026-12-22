import type { SegmentedControlProps as MantineSegmentedControlProps } from '@mantine/core';

import { SegmentedControl as MantineSegmentedControl } from '@mantine/core';
import { forwardRef } from 'react';

import styles from './segmented-control.module.css';

type SegmentedControlProps = MantineSegmentedControlProps;

export const SegmentedControl = forwardRef<HTMLDivElement, SegmentedControlProps>(
    ({ classNames, size = 'sm', ...props }: SegmentedControlProps, ref) => {
        return (
            <MantineSegmentedControl
                classNames={{
                    control: styles.control,
                    indicator: styles.indicator,
                    label: styles.label,
                    root: styles.root,
                    ...classNames,
                }}
                data-size={size}
                ref={ref}
                size={size}
                transitionDuration={220}
                transitionTimingFunction="cubic-bezier(0.22, 1, 0.36, 1)"
                {...props}
            />
        );
    },
);
