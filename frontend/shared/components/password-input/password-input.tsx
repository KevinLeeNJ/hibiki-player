import {
    PasswordInput as MantinePasswordInput,
    PasswordInputProps as MantinePasswordInputProps,
} from '@mantine/core';
import { forwardRef } from 'react';

import { fieldProps, inputClasses, inputStyles, InputWidth } from '../text-input/input-styles';

export type PasswordInputProps = InputWidth & MantinePasswordInputProps;

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
    ({ variant = 'default', ...props }, ref) => (
        <MantinePasswordInput
            ref={ref}
            variant={variant}
            {...fieldProps(props, { ...inputClasses, root: inputStyles.dimmedRoot })}
        />
    ),
);
