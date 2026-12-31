import type { DateInputProps as MantineDateInputProps } from '@mantine/dates';

import '@mantine/dates/styles.layer.css';
import { DateInput as MantineDateInput } from '@mantine/dates';

import { dateProps, InputWidth } from '../text-input/input-styles';

type DateInputProps = InputWidth & MantineDateInputProps;

export const DateInput = (props: DateInputProps) => <MantineDateInput {...dateProps(props)} />;
