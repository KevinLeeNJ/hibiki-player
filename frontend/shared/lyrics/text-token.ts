export type LyricTextToken = {
    endChar: number;
    startChar: number;
    text: string;
};

export type RomajiToken = LyricTextToken & {
    romaji: string;
};
