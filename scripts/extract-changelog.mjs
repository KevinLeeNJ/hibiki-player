import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const VERSION_HEADING_RE = /^##\s+\[?v?([^\]]+?)\]?(?:\s*-\s*(\d{4}-\d{2}-\d{2}))?\s*$/;
const REFERENCE_LINK_RE = /^\[[^\]]+\]:\s+https?:\/\/\S+\s*$/;

/* eslint-disable @typescript-eslint/explicit-function-return-type */
export function extractChangelogSection(markdown, targetVersion) {
    const target = normalizeVersion(targetVersion);
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    let collecting = false;
    const sectionLines = [];

    for (const line of lines) {
        const match = VERSION_HEADING_RE.exec(line);
        if (match) {
            if (collecting) {
                break;
            }
            if (normalizeVersion(match[1]) === target) {
                collecting = true;
            }
            continue;
        }

        if (collecting) {
            sectionLines.push(line);
        }
    }

    return collecting ? stripTrailingReferenceLinks(sectionLines) : '';
}

function main() {
    const args = process.argv.slice(2);
    const versionArg = args[0];
    if (!versionArg) {
        console.error(
            'Usage: node scripts/extract-changelog.mjs <tag-or-version> [--bilingual] [--file <path>] [--out <file>]',
        );
        process.exit(1);
    }

    const outIndex = args.indexOf('--out');
    const outPath = outIndex !== -1 ? args[outIndex + 1] : null;
    const fileIndex = args.indexOf('--file');
    const filePath = fileIndex !== -1 ? args[fileIndex + 1] : null;
    const bilingual = args.includes('--bilingual');

    let body = '';
    if (filePath) {
        body = readSection(filePath, versionArg);
    } else if (bilingual) {
        const enBody = readSection(join(projectRoot, 'CHANGELOG.md'), versionArg);
        const zhBody = readSection(join(projectRoot, 'CHANGELOG.zh-CN.md'), versionArg);
        if (enBody && zhBody) {
            body = `${enBody}\n\n---\n\n## 中文更新日志\n\n${zhBody}`;
        } else {
            body = enBody || zhBody;
        }
    } else {
        body = readSection(join(projectRoot, 'CHANGELOG.md'), versionArg);
    }

    if (outPath) {
        writeFileSync(outPath, body ? `${body}\n` : '', 'utf8');
    } else if (body) {
        process.stdout.write(`${body}\n`);
    }
}

function normalizeVersion(version) {
    return version.trim().replace(/^v/i, '');
}

function readSection(changelogPath, versionArg) {
    if (!existsSync(changelogPath)) {
        return '';
    }
    const markdown = readFileSync(changelogPath, 'utf8');
    return extractChangelogSection(markdown, versionArg);
}

function stripTrailingReferenceLinks(lines) {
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

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    main();
}
