import {
    JsonInput as MantineJsonInput,
    JsonInputProps as MantineJsonInputProps,
} from '@mantine/core';
import { CSSProperties, forwardRef } from 'react';

import { inputClasses, inputStyles } from '../text-input/input-styles';

export interface JsonInputProps extends MantineJsonInputProps {
    maxWidth?: CSSProperties['maxWidth'];
    width?: CSSProperties['width'];
}

export const JsonInput = forwardRef<HTMLTextAreaElement, JsonInputProps>(
    ({ classNames, maxWidth, size = 'sm', style, variant = 'default', width, ...props }, ref) => {
        return (
            <MantineJsonInput
                classNames={{
                    ...inputClasses,
                    input: inputStyles.multiline,
                    root: inputStyles.dimmedRoot,
                    ...classNames,
                }}
                ref={ref}
                size={size}
                style={{ maxWidth, width, ...style }}
                variant={variant}
                {...props}
            />
        );
    },
);
