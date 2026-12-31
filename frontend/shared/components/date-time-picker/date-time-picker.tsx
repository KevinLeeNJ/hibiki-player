import type { DateTimePickerProps as MantineDateTimePickerProps } from '@mantine/dates';

import '@mantine/dates/styles.layer.css';
import { DateTimePicker as MantineDateTimePicker } from '@mantine/dates';

import { dateClasses, inputStyles } from '../text-input/input-styles';

interface DateTimePickerProps extends MantineDateTimePickerProps {
    maxWidth?: number | string;
    width?: number | string;
}

export const DateTimePicker = ({
    classNames,
    clearable = false,
    maxWidth,
    popoverProps,
    size = 'sm',
    style,
    width,
    ...props
}: DateTimePickerProps) => {
    return (
        <MantineDateTimePicker
            classNames={{ ...dateClasses(clearable), ...classNames }}
            clearable={clearable}
            clearButtonProps={{
                className: inputStyles.clearButton,
            }}
            popoverProps={{ withinPortal: true, ...popoverProps }}
            size={size}
            style={{ maxWidth, width, ...style }}
            {...props}
        />
    );
};
