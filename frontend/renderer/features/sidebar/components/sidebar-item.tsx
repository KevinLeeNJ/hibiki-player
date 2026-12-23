import clsx from 'clsx';
import { memo } from 'react';
import { Link, LinkProps } from 'react-router';

import styles from './sidebar-item.module.css';

import { useIsSidebarRouteActive } from '/@/renderer/features/sidebar/utils/sidebar-route-match';
import { preloadRoute } from '/@/renderer/router/route-preload';
import { Button, ButtonProps } from '/@/shared/components/button/button';

interface SidebarItemProps extends Omit<ButtonProps, 'component' | 'ref'> {
    to: LinkProps['to'];
}

export const SidebarItem = ({
    children,
    className,
    onFocus,
    onMouseEnter,
    to,
    ...props
}: SidebarItemProps) => {
    const toPath = typeof to === 'string' ? to : to.pathname || '';
    const isActive = useIsSidebarRouteActive(toPath);

    const handleLinkDragStart = (e: React.DragEvent<HTMLButtonElement>) => {
        e.preventDefault();
        e.stopPropagation();
    };

    const handlePreload = () => {
        if (toPath) {
            preloadRoute(toPath);
        }
    };

    return (
        <Button
            className={clsx(
                {
                    [styles.active]: isActive,
                    [styles.disabled]: props.disabled,
                    [styles.link]: true,
                    [styles.root]: true,
                },
                className,
            )}
            classNames={{
                inner: styles.inner,
                label: styles.label,
            }}
            component={Link}
            draggable={false}
            onDragStart={handleLinkDragStart}
            onFocus={(e) => {
                handlePreload();
                onFocus?.(e);
            }}
            onMouseEnter={(e) => {
                handlePreload();
                onMouseEnter?.(e);
            }}
            to={to}
            variant="subtle"
            {...props}
        >
            {children}
        </Button>
    );
};

export const MemoizedSidebarItem = memo(SidebarItem);
