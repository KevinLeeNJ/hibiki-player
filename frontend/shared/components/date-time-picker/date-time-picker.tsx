import type { DateTimePickerProps as MantineDateTimePickerProps } from '@mantine/dates';

import '@mantine/dates/styles.layer.css';
import { DateTimePicker as MantineDateTimePicker } from '@mantine/dates';

import { dateProps, InputWidth } from '../text-input/input-styles';

type DateTimePickerProps = InputWidth & MantineDateTimePickerProps;

export const DateTimePicker = ({ popoverProps, ...props }: DateTimePickerProps) => (
    <MantineDateTimePicker
        {...dateProps(props)}
        popoverProps={{ withinPortal: true, ...popoverProps }}
    />
);
