import { describe, expect, it } from 'vitest';

import {
    getGithubRawChangelogUrl,
    GITHUB_COMPARE_PAGE_BASE,
    GITHUB_COMPARE_URL,
    GITHUB_RELEASES_URL,
    GITHUB_REPO_NAME,
    GITHUB_REPO_OWNER,
    isReleaseFeedConfigured,
    parseVersionFromTag,
    RELEASES_PAGE_BASE,
    toTag,
} from '/@/renderer/hooks/use-github-releases';

describe('use-github-releases', () => {
    it('points release and compare feeds to the Hibiki GitHub repository', () => {
        expect(GITHUB_REPO_OWNER).toBe('KevinLeeNJ');
        expect(GITHUB_REPO_NAME).toBe('hibiki-player');
        expect(isReleaseFeedConfigured).toBe(true);
        expect(GITHUB_RELEASES_URL).toBe(
            'https://api.github.com/repos/KevinLeeNJ/hibiki-player/releases',
        );
        expect(RELEASES_PAGE_BASE).toBe('https://github.com/KevinLeeNJ/hibiki-player/releases');
        expect(GITHUB_COMPARE_URL).toBe(
            'https://api.github.com/repos/KevinLeeNJ/hibiki-player/compare',
        );
        expect(GITHUB_COMPARE_PAGE_BASE).toBe(
            'https://github.com/KevinLeeNJ/hibiki-player/compare',
        );
        expect(getGithubRawChangelogUrl('en')).toBe(
            'https://raw.githubusercontent.com/KevinLeeNJ/hibiki-player/master/CHANGELOG.md',
        );
        expect(getGithubRawChangelogUrl('zh-CN')).toBe(
            'https://raw.githubusercontent.com/KevinLeeNJ/hibiki-player/master/CHANGELOG.zh-CN.md',
        );
    });

    it('normalizes version tags consistently', () => {
        expect(parseVersionFromTag('v0.1.0')).toBe('0.1.0');
        expect(parseVersionFromTag('0.1.0')).toBe('0.1.0');
        expect(toTag('0.1.0')).toBe('v0.1.0');
        expect(toTag('v0.1.0')).toBe('v0.1.0');
    });
});
