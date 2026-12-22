import { expect, it } from 'vitest';

import { getLyricsLanguage } from '/@/renderer/features/lyrics/api/lyrics-language';

it.each([
    ['一群嗜血的蚂蚁 被腐肉所吸引', 'zh-Hans'],
    ['為你彈奏蕭邦的夜曲', 'zh-Hans'],
    ['沈むように溶けてゆくように', 'ja'],
    ['夜に駆ける 二人だけの空', 'ja'],
    ['보고 싶다 이렇게 말하니까 더', 'ko'],
    ['Hello from the other side', undefined],
    ['', undefined],
])('%s is %s', (text, language) => {
    expect(getLyricsLanguage(text)).toBe(language);
});

it('keeps Chinese lyrics with a decorative kana Chinese', () => {
    expect(getLyricsLanguage('春の歌声飘过山岗落在你的窗前月光如水')).toBe('zh-Hans');
});

it('reads synchronized lines as one text, whatever languages they mix', () => {
    const lines = [
        { startMs: 0, text: 'Yeah, we go' },
        { startMs: 1000, text: '君の名前を呼ぶ' },
    ];
    expect(getLyricsLanguage(lines)).toBe('ja');
});
