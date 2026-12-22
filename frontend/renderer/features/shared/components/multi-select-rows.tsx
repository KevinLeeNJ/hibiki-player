import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RowComponentProps } from 'react-window-v2';

import styles from './multi-select-rows.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { useEnrichedArtistAvatar } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { Group } from '/@/shared/components/group/group';
import { VirtualMultiSelectOption } from '/@/shared/components/multi-select/virtual-multi-select';
import { Text } from '/@/shared/components/text/text';
import { LibraryItem } from '/@/shared/types/domain-types';

export function ArtistMultiSelectRow({
    disabled = false,
    displayCountType = 'album',
    focusedIndex,
    index,
    onToggle,
    options,
    style,
}: RowComponentProps<{
    disabled?: boolean;
    displayCountType?: 'album' | 'song';
    focusedIndex: null | number;
    onToggle: (value: string) => void;
    options: VirtualMultiSelectOption<{
        albumCount: null | number;
        blurHash?: null | string;
        dominantColor?: null | string;
        imageUrl: string | undefined;
        songCount: null | number;
        thumbHash?: null | string;
    }>[];
    value: string[];
}>) {
    const { t } = useTranslation();
    const option = options[index];
    const itemKey = String(option.value ?? option.label ?? '');
    const [failedState, setFailedState] = useState<{
        enriched: boolean;
        key: string;
        primary: boolean;
    }>({ enriched: false, key: itemKey, primary: false });
    const primaryFailed = failedState.key === itemKey ? failedState.primary : false;
    const enrichedFailed = failedState.key === itemKey ? failedState.enriched : false;
    const { avatarUrl, shouldDeferPrimary } = useEnrichedArtistAvatar(option.label, true);
    const useEnriched = Boolean(avatarUrl && !enrichedFailed);
    const deferPrimary = shouldDeferPrimary && !enrichedFailed && !useEnriched;
    const resolvedImageUrl = useEnriched
        ? avatarUrl
        : deferPrimary || primaryFailed
          ? undefined
          : option.imageUrl;

    const handleClick = useCallback(() => {
        onToggle(option.value);
    }, [onToggle, option.value]);

    const isFocused = focusedIndex === index;
    const count = displayCountType === 'song' ? option.songCount : option.albumCount;
    const countEntity = displayCountType === 'song' ? 'song' : 'album';

    return (
        <Group
            className={`${styles.row} ${disabled ? styles.disabled : ''}`}
            gap="sm"
            onClick={disabled ? undefined : handleClick}
            style={{ ...style }}
            {...(isFocused && !disabled && { 'data-focused': true })}
        >
            <ItemImage
                blurHash={option.blurHash}
                containerClassName={styles.rowImage}
                dominantColor={option.dominantColor}
                enableDebounce={true}
                enableViewport={false}
                isLoading={deferPrimary}
                itemType={LibraryItem.ARTIST}
                onError={() => {
                    if (useEnriched) {
                        setFailedState({
                            enriched: true,
                            key: itemKey,
                            primary: primaryFailed,
                        });
                    } else if (!primaryFailed && option.imageUrl) {
                        setFailedState({
                            enriched: enrichedFailed,
                            key: itemKey,
                            primary: true,
                        });
                    }
                }}
                src={resolvedImageUrl}
                thumbHash={option.thumbHash}
                type="table"
            />
            <div className={styles.rowContent}>
                <Text isNoSelect overflow="hidden" size="sm">
                    {option.label}
                </Text>
                <Text isMuted overflow="hidden" size="xs">
                    {count ? (
                        <>
                            {count} {t(`entity.${countEntity}`, { count })}
                        </>
                    ) : null}
                </Text>
            </div>
        </Group>
    );
}

export function GenreMultiSelectRow({
    disabled = false,
    displayCountType = 'album',
    focusedIndex,
    index,
    onToggle,
    options,
    style,
}: RowComponentProps<{
    disabled?: boolean;
    displayCountType?: 'album' | 'song';
    focusedIndex: null | number;
    onToggle: (value: string) => void;
    options: VirtualMultiSelectOption<{
        albumCount: null | number;
        songCount: null | number;
    }>[];
    value: string[];
}>) {
    const { t } = useTranslation();

    const handleClick = useCallback(() => {
        onToggle(options[index].value);
    }, [onToggle, options, index]);

    const isFocused = focusedIndex === index;
    const count =
        displayCountType === 'song' ? options[index].songCount : options[index].albumCount;
    const countEntity = displayCountType === 'song' ? 'song' : 'album';

    return (
        <Group
            className={`${styles.row} ${disabled ? styles.disabled : ''}`}
            gap="sm"
            onClick={disabled ? undefined : handleClick}
            style={{ ...style }}
            {...(isFocused && !disabled && { 'data-focused': true })}
        >
            <div className={styles.rowContent}>
                <Text isNoSelect overflow="hidden" size="sm">
                    {options[index].label}
                </Text>
                <Text isMuted overflow="hidden" size="xs">
                    {count ? (
                        <>
                            {count} {t(`entity.${countEntity}`, { count })}
                        </>
                    ) : null}
                </Text>
            </div>
        </Group>
    );
}
