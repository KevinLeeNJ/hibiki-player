import {
    TextInput as MantineTextInput,
    TextInputProps as MantineTextInputProps,
} from '@mantine/core';
import { CSSProperties, forwardRef } from 'react';

import { inputClasses } from './input-styles';

export interface TextInputProps extends MantineTextInputProps {
    maxWidth?: CSSProperties['maxWidth'];
    width?: CSSProperties['width'];
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(
    (
        {
            classNames,
            maxWidth,
            size = 'sm',
            style,
            variant = 'default',
            width,
            ...props
        }: TextInputProps,
        ref,
    ) => {
        return (
            <MantineTextInput
                classNames={{ ...inputClasses, ...classNames }}
                ref={ref}
                size={size}
                spellCheck={false}
                style={{ maxWidth, width, ...style }}
                variant={variant}
                {...props}
            />
        );
    },
);
