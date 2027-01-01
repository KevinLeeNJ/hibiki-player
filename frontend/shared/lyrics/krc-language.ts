const KRC_LANGUAGE = /\[language:([^\]]*)\]/;

type EmbeddedTracks = {
    romanizations: string[];
    translations: string[];
};

const decodeBase64Utf8 = (base64: string): string => {
    let padded = base64.trim();

    while (padded.length % 4 !== 0) {
        padded += '=';
    }

    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));

    return new TextDecoder('utf-8').decode(bytes);
};

const readEmbeddedTrack = (content: unknown, type: number): string[] => {
    if (!Array.isArray(content)) {
        return [];
    }

    const track = content.find(
        (item): item is { lyricContent: unknown; type: number } =>
            typeof item === 'object' && item !== null && (item as { type?: unknown }).type === type,
    );

    if (!track || !Array.isArray(track.lyricContent)) {
        return [];
    }

    return track.lyricContent.map((line) =>
        Array.isArray(line) ? line.join('').trim() : String(line).trim(),
    );
};

export const decodeEmbeddedTracks = (raw: string): EmbeddedTracks => {
    const match = KRC_LANGUAGE.exec(raw);

    if (!match) {
        return { romanizations: [], translations: [] };
    }

    try {
        const parsed = JSON.parse(decodeBase64Utf8(match[1])) as { content?: unknown };

        return {
            romanizations: readEmbeddedTrack(parsed.content, 0),
            translations: readEmbeddedTrack(parsed.content, 1),
        };
    } catch {
        return { romanizations: [], translations: [] };
    }
};
