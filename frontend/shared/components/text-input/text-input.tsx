import {
    TextInput as MantineTextInput,
    TextInputProps as MantineTextInputProps,
} from '@mantine/core';
import { forwardRef } from 'react';

import { fieldProps, inputClasses, InputWidth } from './input-styles';

export type TextInputProps = InputWidth & MantineTextInputProps;

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(
    ({ size = 'sm', variant = 'default', ...props }, ref) => (
        <MantineTextInput
            ref={ref}
            size={size}
            spellCheck={false}
            variant={variant}
            {...fieldProps(props, inputClasses)}
        />
    ),
);
