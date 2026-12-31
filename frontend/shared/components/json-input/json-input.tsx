import {
    JsonInput as MantineJsonInput,
    JsonInputProps as MantineJsonInputProps,
} from '@mantine/core';
import { forwardRef } from 'react';

import { fieldProps, inputClasses, inputStyles, InputWidth } from '../text-input/input-styles';

export type JsonInputProps = InputWidth & MantineJsonInputProps;

export const JsonInput = forwardRef<HTMLTextAreaElement, JsonInputProps>(
    ({ size = 'sm', variant = 'default', ...props }, ref) => (
        <MantineJsonInput
            ref={ref}
            size={size}
            variant={variant}
            {...fieldProps(props, {
                ...inputClasses,
                input: inputStyles.multiline,
                root: inputStyles.dimmedRoot,
            })}
        />
    ),
);
