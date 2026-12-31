import { Textarea as MantineTextarea, TextareaProps as MantineTextareaProps } from '@mantine/core';
import { CSSProperties, forwardRef } from 'react';

import { fieldClasses, inputStyles } from '../text-input/input-styles';

export interface TextareaProps extends MantineTextareaProps {
    maxWidth?: CSSProperties['maxWidth'];
    width?: CSSProperties['width'];
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
    (
        {
            classNames,
            maxWidth,
            size = 'sm',
            style,
            variant = 'default',
            width,
            ...props
        }: TextareaProps,
        ref,
    ) => {
        return (
            <MantineTextarea
                classNames={{
                    ...fieldClasses,
                    input: inputStyles.multiline,
                    required: inputStyles.required,
                    root: inputStyles.root,
                    ...classNames,
                }}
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
