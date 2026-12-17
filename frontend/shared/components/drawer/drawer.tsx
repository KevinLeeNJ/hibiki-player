import { Drawer as MantineDrawer, DrawerProps as MantineDrawerProps } from '@mantine/core';
import { ReactNode } from 'react';

import { LIQUID_DRAWER_TRANSITION_PROPS } from '/@/shared/components/animations/animation-props';

interface DrawerProps extends MantineDrawerProps {
    children?: ReactNode;
}

export const Drawer = ({ children, transitionProps, ...props }: DrawerProps) => {
    return (
        <MantineDrawer
            {...props}
            transitionProps={{
                ...LIQUID_DRAWER_TRANSITION_PROPS,
                ...transitionProps,
            }}
        >
            {children}
        </MantineDrawer>
    );
};
