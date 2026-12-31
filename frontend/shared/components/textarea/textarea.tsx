import { Textarea as MantineTextarea, TextareaProps as MantineTextareaProps } from '@mantine/core';
import { forwardRef } from 'react';

import { fieldClasses, fieldProps, inputStyles, InputWidth } from '../text-input/input-styles';

export type TextareaProps = InputWidth & MantineTextareaProps;

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
    ({ size = 'sm', variant = 'default', ...props }, ref) => (
        <MantineTextarea
            ref={ref}
            size={size}
            spellCheck={false}
            variant={variant}
            {...fieldProps(props, {
                ...fieldClasses,
                input: inputStyles.multiline,
                required: inputStyles.required,
                root: inputStyles.root,
            })}
        />
    ),
);
