import type { DateInputProps as MantineDateInputProps } from '@mantine/dates';

import '@mantine/dates/styles.layer.css';
import { DateInput as MantineDateInput } from '@mantine/dates';

import { dateClasses, inputStyles } from '../text-input/input-styles';

interface DateInputProps extends MantineDateInputProps {
    maxWidth?: number | string;
    width?: number | string;
}

export const DateInput = ({
    classNames,
    clearable = false,
    maxWidth,
    size = 'sm',
    style,
    width,
    ...props
}: DateInputProps) => {
    return (
        <MantineDateInput
            classNames={{ ...dateClasses(clearable), ...classNames }}
            clearable={clearable}
            clearButtonProps={{
                className: inputStyles.clearButton,
            }}
            size={size}
            style={{ maxWidth, width, ...style }}
            {...props}
        />
    );
};
