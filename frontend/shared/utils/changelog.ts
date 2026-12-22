export interface ChangelogEntry {
    body: string;
    date: null | string;
    version: string;
}

export type ChangelogLocale = 'en' | 'zh-CN';

const VERSION_HEADING_RE = /^##\s+\[?v?([^\]]+?)\]?(?:\s*-\s*(\d{4}-\d{2}-\d{2}))?\s*$/;
const REFERENCE_LINK_RE = /^\[[^\]]+\]:\s+https?:\/\/\S+\s*$/;

export function findChangelogEntry(
    entries: ChangelogEntry[],
    version: string,
): ChangelogEntry | undefined {
    const normalized = normalizeChangelogVersion(version);
    return entries.find((entry) => normalizeChangelogVersion(entry.version) === normalized);
}

export function mergeChangelogEntries(
    primary: ChangelogEntry[],
    fallback: ChangelogEntry[],
): ChangelogEntry[] {
    const merged: ChangelogEntry[] = [];
    const seen = new Set<string>();

    for (const entry of [...primary, ...fallback]) {
        const key = normalizeChangelogVersion(entry.version);
        if (!seen.has(key)) {
            seen.add(key);
            merged.push(entry);
        }
    }

    return merged;
}

export function normalizeChangelogVersion(version: string): string {
    return version.trim().replace(/^v/i, '');
}

export function parseChangelog(
    markdown: string,
    options?: { includeUnreleased?: boolean },
): ChangelogEntry[] {
    const includeUnreleased = options?.includeUnreleased ?? false;
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const entries: ChangelogEntry[] = [];

    let current: null | { date: null | string; lines: string[]; version: string } = null;

    const flush = () => {
        if (!current) return;
        const body = stripTrailingReferenceLinks(current.lines);
        const isUnreleased = current.version.toLowerCase() === 'unreleased';
        if ((!isUnreleased || includeUnreleased) && body.length > 0) {
            entries.push({
                body,
                date: current.date,
                version: isUnreleased ? 'Unreleased' : normalizeChangelogVersion(current.version),
            });
        }
        current = null;
    };

    for (const line of lines) {
        const match = VERSION_HEADING_RE.exec(line);
        if (match) {
            flush();
            current = {
                date: match[2] ?? null,
                lines: [],
                version: match[1].trim(),
            };
        } else if (current) {
            current.lines.push(line);
        }
    }

    flush();
    return entries;
}

export function renderChangelogMarkdownToHtml(markdown: string): string {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const html: string[] = [];
    let inList = false;

    const closeList = () => {
        if (inList) {
            html.push('</ul>');
            inList = false;
        }
    };

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
            closeList();
            continue;
        }

        const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line);
        if (headingMatch) {
            closeList();
            const level = headingMatch[1].length;
            html.push(`<h${level}>${renderInlineMarkdown(headingMatch[2])}</h${level}>`);
            continue;
        }

        const listMatch = /^[-*]\s+(.+)$/.exec(line);
        if (listMatch) {
            if (!inList) {
                html.push('<ul>');
                inList = true;
            }
            html.push(`<li>${renderInlineMarkdown(listMatch[1])}</li>`);
            continue;
        }

        closeList();
        html.push(`<p>${renderInlineMarkdown(line)}</p>`);
    }

    closeList();
    return html.join('\n');
}

export function resolveChangelogLocale(language?: null | string): ChangelogLocale {
    const normalized = (language ?? '').trim().toLowerCase().replace(/_/g, '-');
    if (
        normalized === 'zh' ||
        normalized.startsWith('zh-hans') ||
        normalized.startsWith('zh-cn') ||
        normalized.startsWith('zh-sg')
    ) {
        return 'zh-CN';
    }
    return 'en';
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function renderInlineMarkdown(text: string): string {
    return escapeHtml(text)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>')
        .replace(
            /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
            '<a href="$2" target="_blank" rel="noreferrer">$1</a>',
        );
}

function stripTrailingReferenceLinks(lines: string[]): string {
    let end = lines.length;
    while (end > 0) {
        const line = lines[end - 1].trim();
        if (line === '' || REFERENCE_LINK_RE.test(line)) {
            end -= 1;
        } else {
            break;
        }
    }
    return lines.slice(0, end).join('\n').trim();
}
