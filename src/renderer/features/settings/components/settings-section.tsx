import { ReactNode } from 'react';

import styles from './settings-section.module.css';

import { SettingsOptions } from '/@/renderer/features/settings/components/settings-option';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';
import { Stack } from '/@/shared/components/stack/stack';
import { TextTitle } from '/@/shared/components/text-title/text-title';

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
    showExtraWhenEmpty?: boolean;
    title?: ReactNode;
}

export const SettingsSection = ({
    extra,
    options,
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
        <section className={styles.section}>
            {title && (
                <TextTitle fw={600} order={4}>
                    {title}
                </TextTitle>
            )}
            <Stack gap="xl" px="xl">
                {values.map((option) => (
                    <SettingsOptions key={`option-${option.title}`} {...option} />
                ))}
                {shouldRenderExtra ? extra : null}
            </Stack>
        </section>
    );
};
