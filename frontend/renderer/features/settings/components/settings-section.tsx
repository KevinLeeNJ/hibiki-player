import { ReactNode } from 'react';

import { SettingCard } from '/@/renderer/features/settings/components/primitives/setting-card';
import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';

export type SettingOption = {
    control: ReactNode;
    description: ReactNode | string;
    indent?: boolean;
    isHidden?: boolean;
    note?: string;
    title: string;
};

interface SettingsSectionProps {
    extra?: ReactNode;
    options: SettingOption[];
    sectionId?: string;
    showExtraWhenEmpty?: boolean;
    title?: ReactNode;
}

export const SettingsSection = ({
    extra,
    options,
    sectionId,
    showExtraWhenEmpty = false,
    title,
}: SettingsSectionProps) => {
    const { search: keyword } = useSettingSearchStore();
    const normalizedKeyword = keyword.trim().toLocaleLowerCase();
    const hasKeyword = normalizedKeyword !== '';

    const sectionMatchesKeyword =
        typeof title === 'string' && title.toLocaleLowerCase().includes(normalizedKeyword);

    const values = options.filter(
        (o) =>
            !o.isHidden &&
            (!hasKeyword ||
                sectionMatchesKeyword ||
                o.title.toLocaleLowerCase().includes(normalizedKeyword) ||
                (typeof o.description === 'string' &&
                    o.description.toLocaleLowerCase().includes(normalizedKeyword))),
    );

    const shouldRenderExtra =
        Boolean(extra) && (!hasKeyword || sectionMatchesKeyword || showExtraWhenEmpty);

    if (values.length === 0 && !shouldRenderExtra) {
        return null;
    }

    return (
        <SettingCard sectionId={sectionId} title={title}>
            {values.map((option) => (
                <SettingRow key={`option-${option.title}`} {...option} />
            ))}
            {shouldRenderExtra ? extra : null}
        </SettingCard>
    );
};
