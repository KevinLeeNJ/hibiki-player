/* eslint-disable @typescript-eslint/explicit-function-return-type */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
        let c = i;
        for (let k = 0; k < 8; k += 1) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[i] = c >>> 0;
    }
    return table;
})();

export function createLocalMusicFixture(profileDir) {
    const rootDir = path.join(profileDir, 'local-music-fixture');
    const album1Dir = path.join(rootDir, 'Haru Local', 'Local Horizon');
    const album2Dir = path.join(rootDir, 'River Acoustic', 'Acoustic Field');
    fs.mkdirSync(album1Dir, { recursive: true });
    fs.mkdirSync(album2Dir, { recursive: true });

    const embeddedPng = createSolidPng(32, 32, 40, 120, 220);
    const folderPng = createSolidPng(32, 32, 30, 160, 110);

    const track1Wav = createWavBuffer({
        durationSec: 15,
        freqHz: 440,
        id3Frames: [
            id3TextFrame('TIT2', 'Local Dawn'),
            id3TextFrame('TPE1', 'Haru Local'),
            id3TextFrame('TPE2', 'Haru Local'),
            id3TextFrame('TALB', 'Local Horizon'),
            id3TextFrame('TCON', 'Electronic'),
            id3TextFrame('TYER', '2025'),
            id3TextFrame('TRCK', '1'),
            id3ApicFrame(embeddedPng),
        ],
    });
    fs.writeFileSync(path.join(album1Dir, '01 - Local Dawn.wav'), track1Wav);

    const lrcContent = [
        '[00:00.00]朝の光が窓に揺れる',
        '[00:04.00]Local dawn breaks over the quiet city',
        '[00:08.00]静かな風に響くメロディ',
        '[00:12.00]Echoes linger through the morning sky',
    ].join('\n');
    fs.writeFileSync(path.join(album1Dir, '01 - Local Dawn.lrc'), lrcContent, 'utf8');

    const track2Wav = createWavBuffer({
        durationSec: 15,
        freqHz: 523.25,
        id3Frames: [
            id3TextFrame('TIT2', 'Midnight Signal'),
            id3TextFrame('TPE1', 'Haru Local'),
            id3TextFrame('TPE2', 'Haru Local'),
            id3TextFrame('TALB', 'Local Horizon'),
            id3TextFrame('TCON', 'Electronic'),
            id3TextFrame('TYER', '2025'),
            id3TextFrame('TRCK', '2'),
            id3UsltFrame('Midnight signal across empty streets\nEmbedded unsynced lyric line'),
        ],
    });
    fs.writeFileSync(path.join(album1Dir, '02 - Midnight Signal.wav'), track2Wav);

    const track3Wav = createWavBuffer({
        durationSec: 15,
        freqHz: 329.63,
        id3Frames: [
            id3TextFrame('TIT2', 'River Song'),
            id3TextFrame('TPE1', 'River Acoustic'),
            id3TextFrame('TPE2', 'River Acoustic'),
            id3TextFrame('TALB', 'Acoustic Field'),
            id3TextFrame('TCON', 'Acoustic'),
            id3TextFrame('TYER', '2024'),
            id3TextFrame('TRCK', '1'),
        ],
    });
    fs.writeFileSync(path.join(album2Dir, '01 - River Song.wav'), track3Wav);
    fs.writeFileSync(path.join(album2Dir, 'cover.png'), folderPng);

    return rootDir;
}

function buildId3v23Tag(frames) {
    const body = Buffer.concat(frames);
    const header = Buffer.concat([
        Buffer.from('ID3', 'ascii'),
        Buffer.from([0x03, 0x00, 0x00]),
        synchsafe32(body.length),
    ]);
    return Buffer.concat([header, body]);
}

function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
        crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function createSolidPng(width, height, r, g, b) {
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // RGB
    const rowSize = 1 + width * 3;
    const raw = Buffer.alloc(rowSize * height);
    for (let y = 0; y < height; y += 1) {
        const rowOff = y * rowSize;
        raw[rowOff] = 0; // filter none
        for (let x = 0; x < width; x += 1) {
            const px = rowOff + 1 + x * 3;
            raw[px] = (r + x * 3) & 0xff;
            raw[px + 1] = (g + y * 3) & 0xff;
            raw[px + 2] = b;
        }
    }
    const idat = zlib.deflateSync(raw);
    return Buffer.concat([
        sig,
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', idat),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

function createWavBuffer({ durationSec = 15, freqHz = 440, id3Frames = [], sampleRate = 22050 }) {
    const numSamples = Math.floor(durationSec * sampleRate);
    const dataSize = numSamples * 2;
    const pcm = Buffer.alloc(dataSize);
    for (let i = 0; i < numSamples; i += 1) {
        const sample = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 0.25;
        pcm.writeInt16LE(Math.round(sample * 32767), i * 2);
    }

    const fmt = Buffer.alloc(16);
    fmt.writeUInt16LE(1, 0); // PCM
    fmt.writeUInt16LE(1, 2); // Mono
    fmt.writeUInt32LE(sampleRate, 4);
    fmt.writeUInt32LE(sampleRate * 2, 8); // Byte rate
    fmt.writeUInt16LE(2, 12); // Block align
    fmt.writeUInt16LE(16, 14); // Bits per sample

    const chunks = [
        Buffer.from('fmt ', 'ascii'),
        u32le(fmt.length),
        fmt,
        Buffer.from('data', 'ascii'),
        u32le(pcm.length),
        pcm,
    ];

    if (id3Frames.length > 0) {
        const id3 = buildId3v23Tag(id3Frames);
        chunks.push(Buffer.from('id3 ', 'ascii'), u32le(id3.length), id3);
        if (id3.length % 2 === 1) chunks.push(Buffer.from([0x00]));
    }

    const riffPayload = Buffer.concat([Buffer.from('WAVE', 'ascii'), ...chunks]);
    return Buffer.concat([Buffer.from('RIFF', 'ascii'), u32le(riffPayload.length), riffPayload]);
}

function id3ApicFrame(pngBuffer) {
    const payload = Buffer.concat([
        Buffer.from([0x00]),
        Buffer.from('image/png\0', 'latin1'),
        Buffer.from([0x03]), // Front cover
        Buffer.from([0x00]), // Empty description
        pngBuffer,
    ]);
    return id3Frame('APIC', payload);
}

function id3Frame(id, payload) {
    const header = Buffer.alloc(10);
    header.write(id, 0, 4, 'ascii');
    header.writeUInt32BE(payload.length, 4);
    return Buffer.concat([header, payload]);
}

function id3TextFrame(id, text) {
    const payload = Buffer.concat([Buffer.from([0x00]), Buffer.from(text, 'latin1')]);
    return id3Frame(id, payload);
}

function id3UsltFrame(text) {
    const payload = Buffer.concat([
        Buffer.from([0x00]),
        Buffer.from('eng', 'ascii'),
        Buffer.from([0x00]), // Empty descriptor
        Buffer.from(text, 'latin1'),
    ]);
    return id3Frame('USLT', payload);
}

function pngChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function synchsafe32(n) {
    return Buffer.from([(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f]);
}

function u32le(value) {
    const buf = Buffer.alloc(4);
    buf.writeUInt32LE(value, 0);
    return buf;
}
