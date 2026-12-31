import {
    NumberInput as MantineNumberInput,
    NumberInputProps as MantineNumberInputProps,
} from '@mantine/core';
import { CSSProperties, forwardRef } from 'react';

import { inputClasses, inputStyles } from '../text-input/input-styles';
import styles from './number-input.module.css';

export interface NumberInputProps extends MantineNumberInputProps {
    maxWidth?: CSSProperties['maxWidth'];
    width?: CSSProperties['width'];
}

export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(
    (
        {
            classNames,
            defaultValue,
            maxWidth,
            onChange,
            size = 'sm',
            style,
            variant = 'default',
            width,
            ...props
        }: NumberInputProps,
        ref,
    ) => {
        return (
            <MantineNumberInput
                classNames={{
                    ...inputClasses,
                    control: styles.control,
                    root: inputStyles.numberRoot,
                    ...classNames,
                }}
                defaultValue={defaultValue}
                hideControls
                onChange={
                    onChange
                        ? (e) => onChange(typeof e === 'number' ? e : defaultValue || e)
                        : undefined
                }
                ref={ref}
                size={size}
                style={{ maxWidth, width, ...style }}
                variant={variant}
                {...props}
            />
        );
    },
);
