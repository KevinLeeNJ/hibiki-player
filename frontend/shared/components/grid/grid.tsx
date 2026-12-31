import { Grid as MantineGrid } from '@mantine/core';
import { memo } from 'react';

export type { GridProps } from '@mantine/core';

export const Grid = Object.assign(memo(MantineGrid), { Col: MantineGrid.Col });
Grid.displayName = 'Grid';
