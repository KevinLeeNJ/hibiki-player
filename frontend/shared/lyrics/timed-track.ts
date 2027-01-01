import { decodeEmbeddedTracks } from './krc-language';
import { buildOverlayTrack, matchOverlayByTime, parseLrcEntries } from './overlay';
import { parseQrcWords, qrcLineText } from './qrc-words';
import { ParsedLyrics, TimedTextEntry } from './types';

import {
    SyncedWordCue,
    SynchronizedLyricLine,
    SynchronizedLyrics,
} from '/@/shared/types/domain-types';

const TIMED_LINE = /^\[(\d+),(\d+)\](.*)$/;
const YRC_WORD = /\((\d+),(\d+),(\d+)\)([^()]*)/g;
const KRC_WORD = /<(\d+),(\d+)(?:,\d+)?>([^<]*)/g;

type Overlays = [translation?: null | string, romanization?: null | string];

type WordFormat = 'krc' | 'qrc' | 'yrc';

/** QQ Music may supply QRC overlays, even when the other tracks are plain LRC. */
export function parseTimedTrackEntries(raw: string): TimedTextEntry[] {
    if (!raw?.trim()) return [];
    if (!raw.includes('(') || !/\[\d+,\d+\]/.test(raw)) return parseLrcEntries(raw);
    return timedLines(raw, (body, startMs) => {
        const text = qrcLineText(body).trim();
        return text ? { startMs, text } : null;
    });
}

function parseTracks(
    lines: SynchronizedLyrics,
    translation?: null | string,
    romanization?: null | string,
    embedded?: ReturnType<typeof decodeEmbeddedTracks>,
): ParsedLyrics {
    function overlay(raw?: null | string, byIndex?: string[]) {
        if (!raw && !byIndex?.length) return null;
        const external = raw ? matchOverlayByTime(lines, parseTimedTrackEntries(raw)) : [];
        // KRC embedded language tracks take precedence, with per-line fallback.
        return buildOverlayTrack(
            lines,
            byIndex?.length ? lines.map((_, i) => byIndex[i] || external[i] || null) : external,
        );
    }
    return {
        lines,
        romanization: overlay(romanization, embedded?.romanizations),
        translation: overlay(translation, embedded?.translations),
    };
}

function timedLines<T extends TimedTextEntry>(
    raw: string,
    parse: (body: string, startMs: number, duration: number) => null | T,
): T[] {
    const lines: T[] = [];
    for (const rawLine of raw.split(/\r?\n/)) {
        const match = TIMED_LINE.exec(rawLine.trim());
        if (!match) continue;
        const line = parse(match[3], Number(match[1]), Number(match[2]));
        if (line) lines.push(line);
    }
    return lines.sort((a, b) => a.startMs - b.startMs);
}

function wordCues(format: WordFormat, body: string, lineStart: number): SyncedWordCue[] {
    if (format === 'qrc') return parseQrcWords(body);
    // KRC timestamps are offsets from the line. YRC and QRC use absolute times.
    const relative = format === 'krc';
    return [...body.matchAll(relative ? KRC_WORD : YRC_WORD)].map((match) => {
        const startMs = Number(match[1]) + (relative ? lineStart : 0);
        return { endMs: startMs + Number(match[2]), startMs, text: match[relative ? 3 : 4] };
    });
}

function wordLines(format: WordFormat, raw: string) {
    return timedLines<SynchronizedLyricLine>(raw, (body, startMs, duration) => {
        const words = wordCues(format, body, startMs);
        if (!words.length) {
            const text = body.trim();
            return format === 'krc' && text && !text.startsWith('[') && !text.startsWith('<')
                ? { startMs, text }
                : null;
        }
        const text = words.map((word) => word.text).join('');
        return {
            cueLines: [{ endMs: startMs + duration, index: 0, startMs, value: text, words }],
            startMs,
            text,
        };
    });
}

export const parseLrc = (raw: string, ...tracks: Overlays) =>
    parseTracks(parseLrcEntries(raw), ...tracks);
export const parseYrc = (raw: string, ...tracks: Overlays) =>
    parseTracks(wordLines('yrc', raw), ...tracks);
export const parseQrc = (raw: string, ...tracks: Overlays) =>
    parseTracks(wordLines('qrc', raw), ...tracks);
export const parseKrc = (raw: string, translation?: null | string, romanization?: null | string) =>
    parseTracks(wordLines('krc', raw), translation, romanization, decodeEmbeddedTracks(raw));
