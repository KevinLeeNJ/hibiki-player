import {
    PasswordInput as MantinePasswordInput,
    PasswordInputProps as MantinePasswordInputProps,
} from '@mantine/core';
import { CSSProperties, forwardRef } from 'react';

import { inputClasses, inputStyles } from '../text-input/input-styles';

export interface PasswordInputProps extends MantinePasswordInputProps {
    maxWidth?: CSSProperties['maxWidth'];
    width?: CSSProperties['width'];
}

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
    ({ classNames, maxWidth, style, variant = 'default', width, ...props }, ref) => {
        return (
            <MantinePasswordInput
                classNames={{ ...inputClasses, root: inputStyles.dimmedRoot, ...classNames }}
                ref={ref}
                style={{ maxWidth, width, ...style }}
                variant={variant}
                {...props}
            />
        );
    },
);
