import { Stack as MantineStack } from '@mantine/core';
import { memo } from 'react';

export type { StackProps } from '@mantine/core';

export const Stack = memo(MantineStack);
Stack.displayName = 'Stack';
