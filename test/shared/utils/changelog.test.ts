import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
    findChangelogEntry,
    mergeChangelogEntries,
    normalizeChangelogVersion,
    parseChangelog,
    renderChangelogMarkdownToHtml,
    resolveChangelogLocale,
} from '/@/shared/utils/changelog';

const SAMPLE_CHANGELOG = `# Changelog

## [Unreleased]

### Changed
- Upcoming tweak

## [0.2.0] - 2026-12-10

### Added
- Windows **arm64** installer with \`Inno Setup\`
- See [Release](https://github.com/KevinLeeNJ/hibiki-player/releases/tag/v0.2.0)

## [v0.1.0] - 2026-12-03

### Fixed
- Guarded <script>alert(1)</script> rendering

[Unreleased]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/KevinLeeNJ/hibiki-player/releases/tag/v0.1.0
`;

describe('changelog utilities', () => {
    it('parses Keep a Changelog sections and strips trailing reference links', () => {
        const entries = parseChangelog(SAMPLE_CHANGELOG);
        expect(entries.map((entry) => entry.version)).toEqual(['0.2.0', '0.1.0']);
        expect(entries[0].date).toBe('2026-12-10');
        expect(entries[0].body).toContain('### Added');
        expect(entries[1].body).not.toContain('[0.1.0]:');
    });

    it('includes non-empty Unreleased section when requested', () => {
        const entries = parseChangelog(SAMPLE_CHANGELOG, { includeUnreleased: true });
        expect(entries.map((entry) => entry.version)).toEqual(['Unreleased', '0.2.0', '0.1.0']);
        expect(entries[0].body).toContain('Upcoming tweak');
    });

    it('matches versions with or without leading v and merges preferring primary', () => {
        expect(normalizeChangelogVersion('v0.1.0')).toBe('0.1.0');
        const primary = [{ body: 'Local edit', date: '2026-12-03', version: '0.1.0' }];
        const fallback = parseChangelog(SAMPLE_CHANGELOG);
        const merged = mergeChangelogEntries(primary, fallback);

        expect(findChangelogEntry(merged, 'v0.1.0')?.body).toBe('Local edit');
        expect(findChangelogEntry(merged, '0.2.0')?.date).toBe('2026-12-10');
    });

    it('renders markdown safely to HTML', () => {
        const html = renderChangelogMarkdownToHtml(
            '### Added\n- Support **bold**, `code`, and [link](https://example.com)\n- Escape <script>bad()</script>',
        );
        expect(html).toContain('<h3>Added</h3>');
        expect(html).toContain('<strong>bold</strong>');
        expect(html).toContain('<code>code</code>');
        expect(html).toContain(
            '<a href="https://example.com" target="_blank" rel="noreferrer">link</a>',
        );
        expect(html).toContain('&lt;script&gt;bad()&lt;/script&gt;');
    });

    it('resolves supported changelog locales with English fallback', () => {
        expect(resolveChangelogLocale('zh-Hans')).toBe('zh-CN');
        expect(resolveChangelogLocale('zh-CN')).toBe('zh-CN');
        expect(resolveChangelogLocale('zh_SG')).toBe('zh-CN');
        expect(resolveChangelogLocale('zh')).toBe('zh-CN');
        expect(resolveChangelogLocale('en')).toBe('en');
        expect(resolveChangelogLocale('ja')).toBe('en');
        expect(resolveChangelogLocale(undefined)).toBe('en');
    });

    it('parses both English and Simplified Chinese root changelogs for the current package version', () => {
        const rootDir = fileURLToPath(new URL('../../..', import.meta.url));
        const packageJson = JSON.parse(readFileSync(`${rootDir}/package.json`, 'utf8')) as {
            version: string;
        };

        for (const filename of ['CHANGELOG.md', 'CHANGELOG.zh-CN.md']) {
            const changelog = readFileSync(`${rootDir}/${filename}`, 'utf8');
            const entries = parseChangelog(changelog);
            const currentEntry = findChangelogEntry(entries, packageJson.version);
            expect(currentEntry).toBeDefined();
            expect(currentEntry?.body.length).toBeGreaterThan(0);
        }
    });
});
