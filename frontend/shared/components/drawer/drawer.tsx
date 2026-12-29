import { Drawer as MantineDrawer, DrawerProps as MantineDrawerProps } from '@mantine/core';
import { ReactNode } from 'react';

import styles from './drawer.module.css';

import { LIQUID_DRAWER_TRANSITION_PROPS } from '/@/shared/components/animations/animation-props';

interface DrawerProps extends MantineDrawerProps {
    children?: ReactNode;
}

export const Drawer = ({ children, classNames, transitionProps, ...props }: DrawerProps) => {
    return (
        <MantineDrawer
            {...props}
            classNames={{
                content: styles.content,
                header: styles.header,
                overlay: styles.overlay,
                ...classNames,
            }}
            transitionProps={{
                ...LIQUID_DRAWER_TRANSITION_PROPS,
                ...transitionProps,
            }}
        >
            {children}
        </MantineDrawer>
    );
};
