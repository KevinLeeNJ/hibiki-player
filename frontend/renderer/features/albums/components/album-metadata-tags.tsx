import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import styles from './album-detail-content.module.css';
import { MetadataRow } from './detail-metadata';

import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { AppRoute } from '/@/renderer/router/routes';
import { titleCase } from '/@/renderer/utils';
import { normalizeReleaseTypes } from '/@/renderer/utils/normalize-release-types';
import { setJsonSearchParam } from '/@/renderer/utils/query-params';
import { Album, ExplicitStatus, ServerType } from '/@/shared/types/domain-types';

export function AlbumMetadataTags({ album }: { album?: Album }) {
    const { t } = useTranslation();
    if (!album) return null;
    const { _serverType: server, explicitStatus, tags } = album;
    const types = [...(album.releaseTypes ?? [])];
    if (album.isCompilation && !types.some((type) => type.toLowerCase() === 'compilation'))
        types.push('compilation');
    const values = [
        ...normalizeReleaseTypes(types, t).map((type) => titleCase(type)),
        ...(tags?.releasecountry ?? []),
        ...(tags?.releasestatus ?? []),
    ];
    if (explicitStatus === ExplicitStatus.EXPLICIT) values.push(t('common.explicit'));
    if (explicitStatus === ExplicitStatus.CLEAN) values.push(t('common.clean'));
    const recordField =
        server === ServerType.LOCAL || server === ServerType.SUBSONIC
            ? undefined
            : server === ServerType.JELLYFIN
              ? 'Studios'
              : 'recordlabel';
    return (
        <>
            <Tags title={t('common.tags')} values={values.filter(Boolean)} />
            <Tags field={recordField} title={t('common.recordLabel')} values={album.recordLabels} />
            <Tags title={t('common.mood')} values={tags?.mood} />
            <Tags
                field={server === ServerType.NAVIDROME ? 'grouping' : undefined}
                title={t('common.grouping')}
                values={tags?.grouping}
            />
        </>
    );
}

function tagLink(field: string, value: string) {
    const params = setJsonSearchParam(new URLSearchParams(), FILTER_KEYS.ALBUM._CUSTOM, {
        [field]: [value],
    });
    return `${AppRoute.LIBRARY_ALBUMS}?${params}`;
}

function Tags({
    field,
    title,
    values = [],
}: {
    field?: string;
    title: string;
    values?: null | string[];
}) {
    return (
        <MetadataRow
            items={(values ?? []).map((value) =>
                field ? (
                    <Link className={styles.genreTag} key={value} to={tagLink(field, value)}>
                        {value}
                    </Link>
                ) : (
                    <span className={styles.genreTag} key={value}>
                        {value}
                    </span>
                ),
            )}
            styles={styles}
            title={title}
        />
    );
}
