import styles from './source-icon-tabs.module.css';

import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { type AppIconSelection } from '/@/shared/components/icon/icon';

export interface SourceIconTabItem {
    icon: AppIconSelection;
    label: string;
    value: string;
}

interface SourceIconTabsProps {
    items: SourceIconTabItem[];
    onChange: (value: string) => void;
    value: string;
}

export function SourceIconTabs({ items, onChange, value }: SourceIconTabsProps) {
    if (items.length <= 1) {
        return null;
    }

    return (
        <div className={styles.root} role="tablist">
            {items.map((item) => {
                const isActive = item.value === value;
                return (
                    <ActionIcon
                        aria-label={item.label}
                        aria-selected={isActive}
                        className={styles.item}
                        data-active={isActive ? 'true' : undefined}
                        data-testid={`source-tab-${item.value}`}
                        icon={item.icon}
                        iconProps={{ color: isActive ? 'primary' : undefined, size: 'md' }}
                        key={item.value}
                        onClick={() => onChange(item.value)}
                        role="tab"
                        tooltip={{ label: item.label }}
                        variant="transparent"
                    />
                );
            })}
        </div>
    );
}
