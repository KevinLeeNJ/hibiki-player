import { closeAllModals, openModal } from '@mantine/modals';
import DOMPurify from 'dompurify';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import bundledChangelogEnRaw from '../../CHANGELOG.md?raw';
import bundledChangelogZhCnRaw from '../../CHANGELOG.zh-CN.md?raw';
import packageJson from '../../package.json';

import {
    RELEASES_PAGE_BASE,
    RELEASES_TO_FETCH,
    toTag,
    useRemoteChangelog,
} from '/@/renderer/hooks/use-github-releases';
import { Button } from '/@/shared/components/button/button';
import { Center } from '/@/shared/components/center/center';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { Select } from '/@/shared/components/select/select';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import {
    type ChangelogLocale,
    findChangelogEntry,
    mergeChangelogEntries,
    parseChangelog,
    renderChangelogMarkdownToHtml,
    resolveChangelogLocale,
} from '/@/shared/utils/changelog';

const BUNDLED_CHANGELOGS: Record<ChangelogLocale, string> = {
    en: bundledChangelogEnRaw,
    'zh-CN': bundledChangelogZhCnRaw,
};

const ALLOWED_HTML_ATTR = ['alt', 'href', 'rel', 'src', 'target', 'title'];
const ALLOWED_HTML_TAGS = [
    'a',
    'blockquote',
    'br',
    'code',
    'em',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'img',
    'li',
    'ol',
    'p',
    'pre',
    'strong',
    'u',
    'ul',
];

const WAIT_FOR_LOCAL_STORAGE = 1000 * 2;
const IS_DEV = import.meta.env.DEV;

interface ReleaseNotesContentProps {
    onDismiss: () => void;
    version: string;
}

const ReleaseNotesContent = ({ onDismiss, version }: ReleaseNotesContentProps) => {
    const { i18n, t } = useTranslation();
    const [selectedVersion, setSelectedVersion] = useState(version);
    const locale = resolveChangelogLocale(i18n.resolvedLanguage ?? i18n.language);

    const bundledEntries = useMemo(() => {
        const localized = parseChangelog(BUNDLED_CHANGELOGS[locale], { includeUnreleased: IS_DEV });
        if (locale === 'en') {
            return localized;
        }
        const englishFallback = parseChangelog(BUNDLED_CHANGELOGS.en, {
            includeUnreleased: IS_DEV,
        });
        return mergeChangelogEntries(localized, englishFallback);
    }, [locale]);

    const { data: remoteEntries = [], isLoading: isRemoteLoading } = useRemoteChangelog({
        enabled: !IS_DEV,
        locale,
    });

    const entries = useMemo(() => {
        return IS_DEV
            ? mergeChangelogEntries(bundledEntries, remoteEntries)
            : mergeChangelogEntries(remoteEntries, bundledEntries);
    }, [bundledEntries, remoteEntries]);

    const releaseOptions = useMemo(() => {
        const options = entries.slice(0, RELEASES_TO_FETCH).map((entry) => ({
            label: entry.date ? `${entry.version} - ${entry.date}` : entry.version,
            value: entry.version,
        }));
        if (!options.some((option) => option.value === version)) {
            options.unshift({ label: version, value: version });
        }
        return options;
    }, [entries, version]);

    const selectedEntry = useMemo(
        () => findChangelogEntry(entries, selectedVersion),
        [entries, selectedVersion],
    );

    const sanitizedHtml = useMemo(() => {
        if (!selectedEntry?.body) return '';
        const rawHtml = renderChangelogMarkdownToHtml(selectedEntry.body);
        return DOMPurify.sanitize(rawHtml, {
            ALLOWED_ATTR: ALLOWED_HTML_ATTR,
            ALLOWED_TAGS: ALLOWED_HTML_TAGS,
        });
    }, [selectedEntry]);

    const releaseTagHref =
        selectedVersion.toLowerCase() === 'unreleased'
            ? RELEASES_PAGE_BASE
            : `${RELEASES_PAGE_BASE}/tag/${toTag(selectedVersion)}`;

    if (!selectedEntry && isRemoteLoading) {
        return (
            <Center h={400}>
                <Spinner />
            </Center>
        );
    }

    if (!selectedEntry) {
        return (
            <Stack gap="md">
                {releaseOptions.length > 1 && (
                    <Select
                        data={releaseOptions}
                        onChange={(v) => v && setSelectedVersion(v)}
                        value={selectedVersion}
                    />
                )}
                <Text size="sm">{t('error.genericError')}</Text>
                <Group justify="flex-end">
                    <Button
                        component="a"
                        href={releaseTagHref}
                        onClick={onDismiss}
                        rightSection={<Icon icon="externalLink" />}
                        target="_blank"
                        variant="filled"
                    >
                        {t('common.viewReleaseNotes')}
                    </Button>
                    <Button onClick={onDismiss} variant="default">
                        {t('common.dismiss')}
                    </Button>
                </Group>
            </Stack>
        );
    }

    return (
        <Stack gap="md">
            {releaseOptions.length > 1 && (
                <Select
                    data={releaseOptions}
                    onChange={(v) => v && setSelectedVersion(v)}
                    value={selectedVersion}
                />
            )}
            <ScrollArea
                style={{
                    height: '400px',
                }}
            >
                <Text
                    dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
                    fw={400}
                    lh="1.5"
                    size="md"
                />
            </ScrollArea>
            <Group justify="flex-end">
                <Button
                    component="a"
                    href={releaseTagHref}
                    onClick={onDismiss}
                    rightSection={<Icon icon="externalLink" />}
                    target="_blank"
                    variant="subtle"
                >
                    {t('action.viewMore')}
                </Button>
                <Button onClick={onDismiss} variant="filled">
                    {t('common.dismiss')}
                </Button>
            </Group>
        </Stack>
    );
};

interface ReleaseNotesModalContentWrapperProps {
    initialVersion?: string;
    setDismissRef?: (fn: (() => void) | undefined) => void;
}

const ReleaseNotesModalContentWrapper = ({
    initialVersion,
    setDismissRef,
}: ReleaseNotesModalContentWrapperProps) => {
    const { version } = packageJson;
    const [, setValue] = useLocalStorage({ key: 'version' });

    const handleDismiss = useCallback(() => {
        setValue(version);
        closeAllModals();
    }, [setValue, version]);

    useEffect(() => {
        setDismissRef?.(handleDismiss);
        return () => setDismissRef?.(undefined);
    }, [handleDismiss, setDismissRef]);

    return <ReleaseNotesContent onDismiss={handleDismiss} version={initialVersion ?? version} />;
};

export const openReleaseNotesModal = (title: string, initialVersion?: string) => {
    const dismissRef = { current: null as (() => void) | null };

    openModal({
        children: (
            <ReleaseNotesModalContentWrapper
                initialVersion={initialVersion}
                setDismissRef={(fn) => {
                    dismissRef.current = fn ?? null;
                }}
            />
        ),
        onClose: () => dismissRef.current?.(),
        size: 'xl',
        title,
    });
};

declare global {
    interface Window {
        __openReleaseNotes?: (version?: string) => void;
    }
}

export const ReleaseNotesModal = () => {
    const { version } = packageJson;
    const { t } = useTranslation();
    const dismissRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        if (!IS_DEV) {
            return undefined;
        }
        window.__openReleaseNotes = (targetVersion?: string) => {
            const displayVersion = targetVersion ?? version;
            openReleaseNotesModal(
                t('common.newVersion', { version: displayVersion }) as string,
                displayVersion,
            );
        };
        return () => {
            delete window.__openReleaseNotes;
        };
    }, [t, version]);

    useEffect(() => {
        const timeoutId = setTimeout(() => {
            const valueFromLocalStorage = localStorage.getItem('version');
            const versionString = `"${version}"`;

            // Only show modal if the stored version is different from current version
            if (valueFromLocalStorage !== versionString) {
                openModal({
                    children: (
                        <ReleaseNotesModalContentWrapper
                            setDismissRef={(fn) => {
                                dismissRef.current = fn ?? null;
                            }}
                        />
                    ),
                    onClose: () => dismissRef.current?.(),
                    size: 'xl',
                    title: t('common.newVersion', { version }) as string,
                });
            }
        }, WAIT_FOR_LOCAL_STORAGE);

        return () => {
            clearTimeout(timeoutId);
        };
    }, [t, version]);

    return null;
};
