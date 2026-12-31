import { useTranslation } from 'react-i18next';

import styles from './action-bar.module.css';

import { useAppStore } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';

const LIMIT = 5;

interface RecentSearchesProps {
    history: ReturnType<typeof useRecentSearches>;
    onSelect: (term: string) => void;
}

export function RecentSearches({ history, onSelect }: RecentSearchesProps) {
    const { t } = useTranslation();
    if (!history.entries.length) return null;

    return (
        <div className={styles.searchSection}>
            <div className={styles.searchSectionHeader}>
                <span className={styles.searchSectionTitle}>{t('search.recent')}</span>
                <button className={styles.searchSectionMore} onClick={history.clear} type="button">
                    {t('search.clearRecent')}
                </button>
            </div>
            {history.entries.map((term) => (
                <div className={styles.actionRow} key={term}>
                    <button
                        className={styles.searchRow}
                        onClick={() => onSelect(term)}
                        type="button"
                    >
                        <Icon icon="duration" size="sm" />
                        <span className={styles.searchRowTitle}>{term}</span>
                    </button>
                    <button
                        aria-label={t('search.removeRecent', { query: term })}
                        className={styles.searchClearBtn}
                        onClick={() => history.remove(term)}
                        type="button"
                    >
                        <Icon icon="x" size="xs" />
                    </button>
                </div>
            ))}
            <div className={styles.searchSourceDivider} />
        </div>
    );
}

export function useRecentSearches(serverId: string) {
    const privateMode = useAppStore((state) => state.privateMode);
    const [stored, save, clear] = useLocalStorage<string[]>({
        key: `hibiki:recent-searches:${serverId}`,
    });
    const enabled = Boolean(serverId) && !privateMode;
    const entries =
        enabled && Array.isArray(stored)
            ? stored.filter((item) => typeof item === 'string' && item.trim()).slice(0, LIMIT)
            : [];

    function record(query: string) {
        const term = query.trim();
        if (!enabled || !term) return;
        const others = entries.filter((item) => item.toLowerCase() !== term.toLowerCase());
        save([term, ...others].slice(0, LIMIT));
    }

    function remove(term: string) {
        if (entries.length === 1) clear();
        else save(entries.filter((item) => item !== term));
    }

    return { clear, entries, record, remove };
}
