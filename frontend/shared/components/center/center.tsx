import { Center as MantineCenter, CenterProps as MantineCenterProps } from '@mantine/core';
import { memo, MouseEvent } from 'react';

export interface CenterProps extends MantineCenterProps {
    onClick?: (e: MouseEvent<HTMLDivElement>) => void;
}

export const Center = memo(MantineCenter<'div'>);
Center.displayName = 'Center';
