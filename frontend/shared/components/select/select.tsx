import type { SelectProps as MantineSelectProps } from '@mantine/core';

import { Select as MantineSelect } from '@mantine/core';
import { CSSProperties } from 'react';

import { clearableInput, fieldClasses, inputStyles } from '../text-input/input-styles';
import styles from './select.module.css';

export interface SelectProps extends MantineSelectProps {
    maxWidth?: CSSProperties['maxWidth'];
    width?: CSSProperties['width'];
}

export const Select = ({
    allowDeselect = false,
    classNames,
    clearable = false,
    maxWidth,
    variant = 'default',
    width,
    ...props
}: SelectProps) => {
    return (
        <MantineSelect
            allowDeselect={allowDeselect || clearable}
            classNames={{
                ...fieldClasses,
                dropdown: inputStyles.dropdown,
                input: clearableInput(clearable),
                option: styles.option,
                root: inputStyles.selectRoot,
                ...classNames,
            }}
            clearable={clearable}
            clearButtonProps={{
                classNames: {
                    root: inputStyles.clearButton,
                },
            }}
            spellCheck={false}
            style={{ maxWidth, width }}
            variant={variant}
            withCheckIcon={false}
            {...props}
        />
    );
};
