import clsx from 'clsx';
import { useEffect, useMemo, useRef, useState } from 'react';

import styles from './timed-lyrics-preview.module.css';

import { getLyricsLanguage } from '/@/renderer/features/lyrics/api/lyrics-language';
import { toAmllLyrics } from '/@/renderer/features/lyrics/api/to-amll-lyrics';
import { lyricsFontClass } from '/@/renderer/features/lyrics/lyrics-font';
import { nativePlaybackTimeMs } from '/@/renderer/features/player/audio-player/native-playback-clock';
import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { usePlayerStatus } from '/@/renderer/store/player.store';
import { useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { SynchronizedLyrics } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

type TimedLyricsPreviewProps = {
    lyrics: SynchronizedLyrics;
    offsetMs: number;
};

export function TimedLyricsPreview({ lyrics, offsetMs }: TimedLyricsPreviewProps) {
    const lines = useMemo(() => toAmllLyrics({ lyrics, pseudoKaraoke: false }), [lyrics]);
    const language = useMemo(() => getLyricsLanguage(lyrics), [lyrics]);
    const isDocumentVisible = useDocumentVisible();
    const isPlaying = usePlayerStatus() === PlayerStatus.PLAYING;
    const [cursor, setCursor] = useState({ line: -1, word: -1 });
    const activeLine = useRef<HTMLDivElement>(null);

    useEffect(() => {
        let frame = 0;
        let cancelled = false;
        let previousLine = -2;
        let previousWord = -2;
        const update = () => {
            if (cancelled) return;
            const position =
                nativePlaybackTimeMs() ?? useTimestampStoreBase.getState().timestamp * 1000;
            const time = position + offsetMs;
            let line = lines.length - 1;
            while (line >= 0 && (time < lines[line].startTime || time >= lines[line].endTime)) {
                line--;
            }
            const word =
                lines[line]?.words.findIndex(
                    ({ endTime, startTime }) => time >= startTime && time < endTime,
                ) ?? -1;
            if (line !== previousLine || word !== previousWord) {
                previousLine = line;
                previousWord = word;
                setCursor({ line, word });
            }
            if (isPlaying && isDocumentVisible) {
                frame = requestAnimationFrame(update);
            }
        };
        update();
        return () => {
            cancelled = true;
            if (frame) cancelAnimationFrame(frame);
        };
    }, [isDocumentVisible, isPlaying, lines, offsetMs]);

    useEffect(() => {
        activeLine.current?.scrollIntoView?.({ block: 'nearest' });
    }, [cursor.line]);

    return (
        <div className={clsx(styles.lines, lyricsFontClass)} lang={language}>
            {lines.map((line, index) => {
                const active = cursor.line === index;
                return (
                    <div
                        className={styles.line}
                        data-active={active || undefined}
                        key={index}
                        ref={active ? activeLine : undefined}
                    >
                        {line.words.map((word, wordIndex) => (
                            <span
                                className={styles.word}
                                data-active={active && cursor.word === wordIndex ? true : undefined}
                                key={wordIndex}
                            >
                                {word.word}
                            </span>
                        ))}
                    </div>
                );
            })}
        </div>
    );
}
