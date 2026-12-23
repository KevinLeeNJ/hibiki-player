import type { ExternalLinkItem } from '/@/renderer/features/shared/utils/external-link-urls';

import { Fragment, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link } from 'react-router';

import { useGenreRoute } from '/@/renderer/hooks/use-genre-route';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Grid } from '/@/shared/components/grid/grid';
import { Text } from '/@/shared/components/text/text';

type Layout = { order?: number; styles: Record<string, string> };

export function DetailGenres({
    fallback,
    genres,
    ...layout
}: Layout & { fallback?: null | string[]; genres?: null | { id: string; name: string }[] }) {
    const { t } = useTranslation();
    const genrePath = useGenreRoute();
    const values = genres?.length ? genres : (fallback ?? []).map((name) => ({ id: '', name }));
    return (
        <MetadataRow
            {...layout}
            items={values.map((genre) => (
                <Link
                    className={layout.styles.genreTag}
                    key={genre.id + genre.name}
                    to={generatePath(genrePath, { genreId: genre.id })}
                >
                    {genre.name}
                </Link>
            ))}
            title={t('entity.genre', { count: values.length })}
        />
    );
}

export function DetailLinks({ links, ...layout }: Layout & { links: ExternalLinkItem[] }) {
    const { t } = useTranslation();
    return (
        <MetadataRow
            {...layout}
            items={links.map((item) => (
                <ActionIcon
                    className={layout.styles.externalLinkButton}
                    component="a"
                    href={item.href}
                    icon={item.icon}
                    iconProps={{ size: 18 }}
                    key={item.key}
                    rel="noopener noreferrer"
                    target={item.sameTab ? undefined : '_blank'}
                    tooltip={{ label: t(item.labelKey) }}
                    variant="subtle"
                />
            ))}
            title={t('common.externalLinks')}
        />
    );
}

export function MetadataRow({
    items,
    order,
    styles,
    title,
}: Layout & { items: ReactNode[]; title: string }) {
    if (!items.length) return null;
    const content = (
        <div className={styles.metadataSection}>
            <Text className={styles.metadataSectionTitle} isNoSelect>
                {title}
            </Text>
            <div className={styles.flatRow}>
                {items.map((item, index) => (
                    <Fragment key={index}>
                        {index > 0 && <span aria-hidden="true" className={styles.inlineDivider} />}
                        {item}
                    </Fragment>
                ))}
            </div>
        </div>
    );
    return order === undefined ? (
        content
    ) : (
        <Grid.Col order={order} span={12}>
            {content}
        </Grid.Col>
    );
}
