import { Reorder } from 'motion/react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DraggableItem } from '/@/renderer/features/settings/components/general/draggable-item';
import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';
import { SortableItem } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';

export type DraggableItemsProps<K, T> = {
    description: string;
    itemLabels: Array<[K, string]>;
    items: T[];
    nonReorderableItemIds?: K[];
    setItems: (items: T[]) => void;
    showDescription?: boolean;
    title: string;
};

const mergeItems = <K extends string, T extends SortableItem<K>>(
    items: T[],
    itemLabels: Array<[string, string]>,
): T[] => {
    const allItemIds = itemLabels.map(([key]) => key);
    const missingItemIds = allItemIds.filter((id) => !items.some((item) => item.id === id));

    const merged = [
        ...items,
        ...(missingItemIds.map((id) => ({
            disabled: true,
            id,
        })) as T[]),
    ];

    const uniqueMerged = merged.filter(
        (item, index, self) => index === self.findIndex((t) => t.id === item.id),
    );

    return uniqueMerged.filter((item) => itemLabels.some(([key]) => key === item.id));
};

export const DraggableItems = <K extends string, T extends SortableItem<K>>({
    description,
    itemLabels,
    items,
    nonReorderableItemIds,
    setItems,
    showDescription = true,
    title,
}: DraggableItemsProps<K, T>) => {
    const { t } = useTranslation();
    const { search: keyword } = useSettingSearchStore();
    const [open, setOpen] = useState(false);

    const translatedItemMap = useMemo(
        () =>
            Object.fromEntries(itemLabels.map(([key, value]) => [key, t(value)])) as Record<
                K,
                string
            >,
        [itemLabels, t],
    );

    const mergedItems = useMemo(() => mergeItems(items, itemLabels), [itemLabels, items]);

    const handleChangeDisabled = useCallback(
        (id: string, checked: boolean) => {
            const next = mergedItems.map((item) =>
                item.id === id
                    ? {
                          ...item,
                          disabled: !checked,
                      }
                    : item,
            );
            setItems(next);
        },
        [mergedItems, setItems],
    );

    const titleText = t(title);
    const descriptionText = t(description, {
        context: 'description',
    });

    const shouldShow = useMemo(() => {
        const normalizedKeyword = keyword.trim().toLocaleLowerCase();
        return (
            normalizedKeyword === '' ||
            titleText.toLocaleLowerCase().includes(normalizedKeyword) ||
            descriptionText.toLocaleLowerCase().includes(normalizedKeyword)
        );
    }, [descriptionText, keyword, titleText]);

    const orderedItems = useMemo(() => {
        if (!nonReorderableItemIds?.length) {
            return mergedItems;
        }

        return [
            ...mergedItems.filter((item) => nonReorderableItemIds.includes(item.id as K)),
            ...mergedItems.filter((item) => !nonReorderableItemIds.includes(item.id as K)),
        ];
    }, [mergedItems, nonReorderableItemIds]);

    if (!shouldShow) {
        return null;
    }

    return (
        <div>
            <SettingRow
                control={
                    <Button
                        onClick={() => setOpen((prev) => !prev)}
                        size="compact-sm"
                        variant={open ? 'subtle' : 'default'}
                    >
                        {t(open ? 'common.close' : 'common.edit')}
                    </Button>
                }
                description={descriptionText}
                showDescription={showDescription}
                title={titleText}
            />
            {open && (
                <div
                    style={{
                        borderLeft: '1px solid var(--lg-border-hairline, rgb(255 255 255 / 12%))',
                        margin: '2px 0 10px 6px',
                        paddingLeft: 16,
                    }}
                >
                    <Reorder.Group
                        axis="y"
                        onReorder={setItems}
                        style={{ listStyle: 'none', margin: 0, padding: 0, userSelect: 'none' }}
                        values={mergedItems}
                    >
                        {orderedItems.map((item) => (
                            <DraggableItem
                                handleChangeDisabled={handleChangeDisabled}
                                isReorderable={!nonReorderableItemIds?.includes(item.id as K)}
                                item={item}
                                key={item.id}
                                value={translatedItemMap[item.id]}
                            />
                        ))}
                    </Reorder.Group>
                </div>
            )}
        </div>
    );
};
