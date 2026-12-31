import {
    FileInput as MantineFileInput,
    FileInputProps as MantineFileInputProps,
} from '@mantine/core';
import { CSSProperties, forwardRef } from 'react';

import { clearableInput, inputClasses, inputStyles } from '../text-input/input-styles';

export interface FileInputProps extends MantineFileInputProps {
    maxWidth?: CSSProperties['maxWidth'];
    width?: CSSProperties['width'];
}

export const FileInput = forwardRef<HTMLButtonElement, FileInputProps>(
    (
        {
            classNames,
            clearable = false,
            maxWidth,
            size = 'sm',
            style,
            variant = 'default',
            width,
            ...props
        },
        ref,
    ) => {
        return (
            <MantineFileInput
                classNames={{
                    ...inputClasses,
                    input: clearableInput(clearable),
                    label: inputStyles.fileLabel,
                    root: inputStyles.dimmedRoot,
                    ...classNames,
                }}
                clearable={clearable}
                clearButtonProps={{
                    className: inputStyles.clearButton,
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
