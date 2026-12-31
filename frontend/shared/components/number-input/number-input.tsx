import {
    NumberInput as MantineNumberInput,
    NumberInputProps as MantineNumberInputProps,
} from '@mantine/core';
import { forwardRef } from 'react';

import { fieldProps, inputClasses, inputStyles, InputWidth } from '../text-input/input-styles';
import styles from './number-input.module.css';

export type NumberInputProps = InputWidth & MantineNumberInputProps;

export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(
    ({ defaultValue, onChange, size = 'sm', variant = 'default', ...props }, ref) => (
        <MantineNumberInput
            defaultValue={defaultValue}
            hideControls
            onChange={
                onChange
                    ? (e) => onChange(typeof e === 'number' ? e : defaultValue || e)
                    : undefined
            }
            ref={ref}
            size={size}
            variant={variant}
            {...fieldProps(props, {
                ...inputClasses,
                control: styles.control,
                root: inputStyles.numberRoot,
            })}
        />
    ),
);
