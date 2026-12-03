import { useQuery } from '@tanstack/react-query';
import axios from 'axios';

import {
    type ChangelogEntry,
    type ChangelogLocale,
    parseChangelog,
} from '/@/shared/utils/changelog';

export const GITHUB_REPO_OWNER = 'KevinLeeNJ';
export const GITHUB_REPO_NAME = 'hibiki-player';
export const GITHUB_RELEASES_URL = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;
export const RELEASES_PAGE_BASE = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;
export const GITHUB_COMPARE_URL = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/compare`;
export const GITHUB_COMPARE_PAGE_BASE = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/compare`;
export const GITHUB_RAW_BASE_URL = `https://raw.githubusercontent.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/master`;
export const GITHUB_RAW_CHANGELOG_URL = `${GITHUB_RAW_BASE_URL}/CHANGELOG.md`;
export const isReleaseFeedConfigured = GITHUB_RELEASES_URL.length > 0;
export const RELEASES_TO_FETCH = 30;

export interface GitHubRelease {
    body: null | string;
    name: null | string;
    prerelease: boolean;
    published_at: string;
    tag_name: string;
}

export function getGithubRawChangelogUrl(locale: ChangelogLocale): string {
    return locale === 'zh-CN'
        ? `${GITHUB_RAW_BASE_URL}/CHANGELOG.zh-CN.md`
        : GITHUB_RAW_CHANGELOG_URL;
}

export function parseVersionFromTag(tagName: string): string {
    return tagName.startsWith('v') ? tagName.slice(1) : tagName;
}

export function toTag(version: string): string {
    return version.startsWith('v') ? version : `v${version}`;
}

export const useGithubReleasesList = (perPage = RELEASES_TO_FETCH) => {
    return useQuery({
        enabled: isReleaseFeedConfigured,
        queryFn: async () => {
            const response = await axios.get<GitHubRelease[]>(GITHUB_RELEASES_URL, {
                params: { per_page: perPage },
            });
            return response.data;
        },
        queryKey: ['github-releases-list', perPage],
        retry: 2,
    });
};

export const useRemoteChangelog = (options?: { enabled?: boolean; locale?: ChangelogLocale }) => {
    const locale = options?.locale ?? 'en';
    const url = getGithubRawChangelogUrl(locale);

    return useQuery<ChangelogEntry[]>({
        enabled: isReleaseFeedConfigured && (options?.enabled ?? true),
        queryFn: async () => {
            const response = await axios.get<string>(url, {
                responseType: 'text',
            });
            return parseChangelog(response.data);
        },
        queryKey: ['github-raw-changelog', locale],
        retry: 1,
        staleTime: 5 * 60 * 1000,
    });
};

export const useGithubLatestRelease = (options?: {
    refetchInterval?: number;
    refetchIntervalInBackground?: boolean;
}) => {
    return useQuery({
        enabled: isReleaseFeedConfigured,
        queryFn: async () => {
            const response = await axios.get<GitHubRelease>(`${GITHUB_RELEASES_URL}/latest`);
            return response.data;
        },
        queryKey: ['github-latest-release'],
        retry: 2,
        ...options,
    });
};
