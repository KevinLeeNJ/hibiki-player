import type { BoxProps, MantineSize } from '@mantine/core';
import type { CSSProperties } from 'react';

import clsx from 'clsx';

import styles from './text-input.module.css';

export { styles as inputStyles };

export const fieldClasses = {
    description: styles.description,
    label: styles.label,
};

export const inputClasses = {
    ...fieldClasses,
    input: styles.input,
    required: styles.required,
    root: styles.root,
    section: styles.section,
};

export const clearableInput = (clearable: boolean) =>
    clsx(styles.input, clearable && styles.clearable);

export type InputWidth = Pick<CSSProperties, 'maxWidth' | 'width'>;

type FieldProps = InputWidth & Pick<BoxProps, 'style'> & { classNames?: object };

export function dateProps<T extends FieldProps & { clearable?: boolean; size?: MantineSize }>(
    props: T,
) {
    const { clearable = false, size = 'sm', ...rest } = props;
    return {
        clearable,
        clearButtonProps: { className: styles.clearButton },
        size,
        ...fieldProps(rest, {
            ...inputClasses,
            input: clearableInput(clearable),
            root: styles.dateRoot,
        }),
    };
}

export function fieldProps<T extends FieldProps, C extends Record<string, string>>(
    { classNames, maxWidth, style, width, ...props }: T,
    classes: C,
) {
    return {
        ...props,
        classNames: { ...classes, ...classNames },
        style: { maxWidth, width, ...style },
    };
}
