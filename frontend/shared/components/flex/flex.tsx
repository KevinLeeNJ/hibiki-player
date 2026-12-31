import { Flex as MantineFlex } from '@mantine/core';
import { memo } from 'react';

export type { FlexProps } from '@mantine/core';

export const Flex = memo(MantineFlex<'div'>);
Flex.displayName = 'Flex';
