import { Group as MantineGroup } from '@mantine/core';
import { memo } from 'react';

export type { GroupProps } from '@mantine/core';

export const Group = memo(MantineGroup);
Group.displayName = 'Group';
