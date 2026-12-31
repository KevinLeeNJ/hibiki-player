import {
    FileInput as MantineFileInput,
    FileInputProps as MantineFileInputProps,
} from '@mantine/core';
import { forwardRef } from 'react';

import {
    clearableInput,
    fieldProps,
    inputClasses,
    inputStyles,
    InputWidth,
} from '../text-input/input-styles';

export type FileInputProps = InputWidth & MantineFileInputProps;

export const FileInput = forwardRef<HTMLButtonElement, FileInputProps>(
    ({ clearable = false, size = 'sm', variant = 'default', ...props }, ref) => (
        <MantineFileInput
            clearable={clearable}
            clearButtonProps={{ className: inputStyles.clearButton }}
            ref={ref}
            size={size}
            variant={variant}
            {...fieldProps(props, {
                ...inputClasses,
                input: clearableInput(clearable),
                label: inputStyles.fileLabel,
                root: inputStyles.dimmedRoot,
            })}
        />
    ),
);
