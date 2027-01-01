import clsx from 'clsx';
import { forwardRef, ReactNode } from 'react';

import styles from './collapsed-sidebar-item.module.css';

import { useIsSidebarRouteActive } from '/@/renderer/features/sidebar/utils/sidebar-route-match';
import { Flex } from '/@/shared/components/flex/flex';
import { Text } from '/@/shared/components/text/text';
import { createPolymorphicComponent } from '/@/shared/utils/create-polymorphic-component';

interface CollapsedSidebarItemProps {
    activeIcon: ReactNode;
    disabled?: boolean;
    icon: ReactNode;
    label: string;
    route?: string;
}

const _CollapsedSidebarItem = forwardRef<HTMLDivElement, CollapsedSidebarItemProps>(
    ({ activeIcon, disabled, icon, label, route, ...props }: CollapsedSidebarItemProps, ref) => {
        const isMatch = useIsSidebarRouteActive(route);

        return (
            <Flex
                align="center"
                className={clsx({
                    [styles.active]: isMatch,
                    [styles.container]: true,
                    [styles.disabled]: disabled,
                })}
                direction="column"
                ref={ref}
                tabIndex={0}
                {...props}
            >
                {isMatch ? <div className={styles.activeTabIndicator} /> : null}
                {isMatch ? activeIcon : icon}
                <Text
                    className={clsx({
                        [styles.active]: isMatch,
                        [styles.textWrapper]: true,
                    })}
                    fw="600"
                    isMuted={!isMatch}
                    size="xs"
                >
                    {label}
                </Text>
            </Flex>
        );
    },
);

export const CollapsedSidebarItem = createPolymorphicComponent<'button', CollapsedSidebarItemProps>(
    _CollapsedSidebarItem,
);
