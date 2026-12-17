/* eslint-disable @typescript-eslint/explicit-function-return-type */
import crypto from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const SUBSONIC_VERSION = '1.16.1';
const SERVER_VERSION = '0.54.0-parity';
const CREATED_AT = '2025-01-15T00:00:00Z';

export async function startMockSubsonicServer(options = {}) {
    const host = options.host ?? '127.0.0.1';
    const port = options.port ?? 0;

    const wavBuffer = generateDeterministicWav(30, 44100);
    const dataset = createDataset(wavBuffer.length);
    const covers = new Map([
        ['al-1', generateDeterministicPng([32, 68, 210, 185, 58, 176, 252, 212, 92])],
        ['al-2', generateDeterministicPng([18, 160, 175, 224, 72, 138, 255, 238, 145])],
        ['al-3', generateDeterministicPng([212, 108, 48, 56, 124, 188, 255, 245, 210])],
        ['ar-1', generateDeterministicPng([76, 48, 184, 34, 180, 212, 248, 194, 88])],
        ['ar-2', generateDeterministicPng([164, 58, 92, 42, 92, 168, 244, 214, 152])],
    ]);
    const defaultCover = covers.get('al-1');

    const server = http.createServer((req, res) => {
        if (req.method === 'OPTIONS') {
            res.writeHead(204, {
                'Access-Control-Allow-Headers': '*',
                'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
                'Access-Control-Allow-Origin': '*',
            });
            res.end();
            return;
        }

        const parsed = new URL(req.url || '/', `http://${host}`);
        const endpoint = parsed.pathname.replace(/^\/rest\//, '').replace(/\.view$/, '');
        const params = parsed.searchParams;

        if (endpoint === 'getCoverArt') {
            const id = params.get('id') || 'al-1';
            const png = covers.get(id) ?? defaultCover;
            res.writeHead(200, {
                'Access-Control-Allow-Origin': '*',
                'Cache-Control': 'public, max-age=3600',
                'Content-Length': png.length,
                'Content-Type': 'image/png',
                ETag: `"${crypto.createHash('md5').update(png).digest('hex')}"`,
            });
            res.end(png);
            return;
        }

        if (endpoint === 'stream' || endpoint === 'download') {
            handleAudioRange(req, res, wavBuffer);
            return;
        }

        switch (endpoint) {
            case 'getAlbum': {
                const albumId = params.get('id') || 'al-1';
                const album = dataset.albums.find((a) => a.id === albumId) ?? dataset.albums[0];
                const albumSongs = dataset.songs.filter((s) => s.albumId === album.id);
                sendJson(res, { album: { ...album, song: albumSongs } });
                return;
            }
            case 'getAlbumInfo2': {
                sendJson(res, { albumInfo: { notes: 'Deterministic parity album fixture.' } });
                return;
            }
            case 'getAlbumList2': {
                const offset = Number.parseInt(params.get('offset') || '0', 10) || 0;
                const size = Number.parseInt(params.get('size') || '50', 10) || 50;
                sendJson(res, {
                    albumList2: { album: dataset.albums.slice(offset, offset + size) },
                });
                return;
            }
            case 'getArtist': {
                const artistId = params.get('id') || 'ar-1';
                const artist = dataset.artists.find((a) => a.id === artistId) ?? dataset.artists[0];
                const artistAlbums = dataset.albums.filter((a) => a.artistId === artist.id);
                sendJson(res, { artist: { ...artist, album: artistAlbums } });
                return;
            }
            case 'getArtistInfo2': {
                sendJson(res, {
                    artistInfo2: { biography: 'Deterministic artist fixture.', similarArtist: [] },
                });
                return;
            }
            case 'getArtists': {
                sendJson(res, {
                    artists: {
                        ignoredArticles: 'The El La Los Las Le Les',
                        index: [
                            { artist: [dataset.artists[0]], name: 'H' },
                            { artist: [dataset.artists[1]], name: 'M' },
                        ],
                    },
                });
                return;
            }
            case 'getGenres': {
                sendJson(res, {
                    genres: {
                        genre: [
                            { albumCount: 1, songCount: 3, value: 'Electronic' },
                            { albumCount: 1, songCount: 2, value: 'Synthwave' },
                            { albumCount: 1, songCount: 1, value: 'Ambient' },
                        ],
                    },
                });
                return;
            }
            case 'getIndexes': {
                sendJson(res, { indexes: { index: [], lastModified: 1700000000000 } });
                return;
            }
            case 'getInternetRadioStations': {
                sendJson(res, { internetRadioStations: { internetRadioStation: [] } });
                return;
            }
            case 'getLyricsBySongId': {
                sendJson(res, {
                    lyricsList: { structuredLyrics: dataset.structuredLyrics },
                });
                return;
            }
            case 'getMusicDirectory': {
                sendJson(res, {
                    directory: { child: dataset.songs, id: '1', name: 'Music' },
                });
                return;
            }
            case 'getMusicFolders': {
                sendJson(res, {
                    musicFolders: { musicFolder: [{ id: 1, name: 'Music' }] },
                });
                return;
            }
            case 'getOpenSubsonicExtensions': {
                sendJson(res, {
                    openSubsonicExtensions: [
                        { name: 'songLyrics', versions: [1] },
                        { name: 'formPost', versions: [1] },
                        { name: 'indexBasedQueue', versions: [1] },
                    ],
                });
                return;
            }
            case 'getPlaylist': {
                const playlist = dataset.playlists[0];
                sendJson(res, { playlist });
                return;
            }
            case 'getPlaylists': {
                sendJson(res, {
                    playlists: {
                        playlist: dataset.playlists.map((pl) => {
                            const copy = { ...pl };
                            delete copy.entry;
                            return copy;
                        }),
                    },
                });
                return;
            }
            case 'getPlayQueue': {
                sendJson(res, {});
                return;
            }
            case 'getPlayQueueByIndex': {
                sendJson(res, {});
                return;
            }
            case 'getRandomSongs': {
                const size = Number.parseInt(params.get('size') || '50', 10) || 50;
                sendJson(res, { randomSongs: { song: dataset.songs.slice(0, size) } });
                return;
            }
            case 'getScanStatus': {
                sendJson(res, { scanStatus: { count: dataset.songs.length, scanning: false } });
                return;
            }
            case 'getSimilarSongs': {
                sendJson(res, { similarSongs: { song: dataset.songs.slice(1, 4) } });
                return;
            }
            case 'getSimilarSongs2': {
                sendJson(res, { similarSongs2: { song: dataset.songs.slice(1, 4) } });
                return;
            }
            case 'getSong': {
                const id = params.get('id') || 'sg-1';
                const song = dataset.songs.find((s) => s.id === id) ?? dataset.songs[0];
                sendJson(res, { song });
                return;
            }
            case 'getSongsByGenre': {
                const genre = (params.get('genre') || '').toLowerCase();
                const filtered = genre
                    ? dataset.songs.filter((s) => s.genre.toLowerCase() === genre)
                    : dataset.songs;
                sendJson(res, { songsByGenre: { song: filtered } });
                return;
            }
            case 'getStarred': {
                sendJson(res, {
                    starred: {
                        album: [dataset.albums[0]],
                        artist: [dataset.artists[0]],
                        song: [dataset.songs[0]],
                    },
                });
                return;
            }
            case 'getStarred2': {
                sendJson(res, {
                    starred2: {
                        album: [dataset.albums[0]],
                        artist: [dataset.artists[0]],
                        song: [dataset.songs[0]],
                    },
                });
                return;
            }
            case 'getTopSongs': {
                sendJson(res, { topSongs: { song: dataset.songs.slice(0, 3) } });
                return;
            }
            case 'getUser': {
                const username = params.get('username') || params.get('u') || 'parity';
                sendJson(res, {
                    user: {
                        adminRole: true,
                        commentRole: true,
                        coverArtRole: true,
                        downloadRole: true,
                        folder: [1],
                        jukeboxRole: false,
                        playlistRole: true,
                        podcastRole: false,
                        scrobblingEnabled: true,
                        settingsRole: true,
                        shareRole: true,
                        streamRole: true,
                        uploadRole: false,
                        username,
                    },
                });
                return;
            }
            case 'ping':
            case 'savePlayQueue':
            case 'savePlayQueueByIndex':
            case 'scrobble':
            case 'setRating':
            case 'star':
            case 'unstar': {
                sendJson(res, {});
                return;
            }
            case 'search3': {
                const q = (params.get('query') || '')
                    .replace(/^"+|"+$/g, '')
                    .trim()
                    .toLowerCase();
                const albumOffset = Number.parseInt(params.get('albumOffset') || '0', 10) || 0;
                const albumCount = Number.parseInt(params.get('albumCount') || '20', 10) || 20;
                const songOffset = Number.parseInt(params.get('songOffset') || '0', 10) || 0;
                const songCount = Number.parseInt(params.get('songCount') || '20', 10) || 20;
                const artistOffset = Number.parseInt(params.get('artistOffset') || '0', 10) || 0;
                const artistCount = Number.parseInt(params.get('artistCount') || '20', 10) || 20;

                const matchedAlbums = q
                    ? dataset.albums.filter(
                          (a) =>
                              a.name.toLowerCase().includes(q) ||
                              a.artist.toLowerCase().includes(q),
                      )
                    : dataset.albums;
                const matchedSongs = q
                    ? dataset.songs.filter(
                          (s) =>
                              s.title.toLowerCase().includes(q) ||
                              s.album.toLowerCase().includes(q) ||
                              s.artist.toLowerCase().includes(q),
                      )
                    : dataset.songs;
                const matchedArtists = q
                    ? dataset.artists.filter((a) => a.name.toLowerCase().includes(q))
                    : dataset.artists;

                sendJson(res, {
                    searchResult3: {
                        album: matchedAlbums.slice(albumOffset, albumOffset + albumCount),
                        artist: matchedArtists.slice(artistOffset, artistOffset + artistCount),
                        song: matchedSongs.slice(songOffset, songOffset + songCount),
                    },
                });
                return;
            }
            default: {
                sendJson(res, {});
            }
        }
    });

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve());
    });

    const addr = server.address();
    const resolvedPort = typeof addr === 'object' && addr ? addr.port : port;
    const url = `http://${host}:${resolvedPort}`;

    return {
        close: () =>
            new Promise((resolve) => {
                server.close(() => resolve());
            }),
        dataset,
        port: resolvedPort,
        url,
    };
}

function buildCueLines(specs) {
    return specs.map((spec, index) => {
        let byteCursor = 0;
        const cues = spec.words.map(([text, start, end]) => {
            const byteLen = Buffer.byteLength(text, 'utf8');
            const cue = {
                byteEnd: byteCursor + byteLen,
                byteStart: byteCursor,
                end,
                start,
                value: text,
            };
            byteCursor += byteLen;
            return cue;
        });
        return {
            cue: cues,
            end: spec.end,
            index,
            start: spec.start,
            value: spec.words.map(([text]) => text).join(''),
        };
    });
}

function crc32(buffer) {
    let crc = 0xffffffff;
    for (let i = 0; i < buffer.length; i += 1) {
        crc ^= buffer[i];
        for (let bit = 0; bit < 8; bit += 1) {
            crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function createDataset(wavSize) {
    const artists = [
        { albumCount: '2', coverArt: 'ar-1', id: 'ar-1', name: 'Haru Sakurai' },
        { albumCount: '1', coverArt: 'ar-2', id: 'ar-2', name: 'Midnight Echo' },
    ];

    const songs = [
        {
            album: 'Starlight Resonance',
            albumArtists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            albumId: 'al-1',
            artist: 'Haru Sakurai',
            artistId: 'ar-1',
            artists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            bitDepth: 16,
            bitRate: 1411,
            channelCount: 2,
            contentType: 'audio/wav',
            coverArt: 'al-1',
            created: CREATED_AT,
            discNumber: 1,
            duration: 30,
            genre: 'Electronic',
            genres: [{ name: 'Electronic' }],
            id: 'sg-1',
            isDir: false,
            isVideo: false,
            parent: 'al-1',
            path: '/music/Haru Sakurai/Starlight Resonance/01-starlight.wav',
            playCount: 12,
            samplingRate: 44100,
            size: wavSize,
            suffix: 'wav',
            title: '星降る夜の歌',
            track: 1,
            type: 'music',
            year: 2025,
        },
        {
            album: 'Starlight Resonance',
            albumArtists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            albumId: 'al-1',
            artist: 'Haru Sakurai',
            artistId: 'ar-1',
            artists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            bitDepth: 16,
            bitRate: 1411,
            channelCount: 2,
            contentType: 'audio/wav',
            coverArt: 'al-1',
            created: CREATED_AT,
            discNumber: 1,
            duration: 30,
            genre: 'Electronic',
            genres: [{ name: 'Electronic' }],
            id: 'sg-2',
            isDir: false,
            isVideo: false,
            parent: 'al-1',
            path: '/music/Haru Sakurai/Starlight Resonance/02-echoes-in-blue.wav',
            playCount: 8,
            samplingRate: 44100,
            size: wavSize,
            suffix: 'wav',
            title: 'Echoes in Blue',
            track: 2,
            type: 'music',
            year: 2025,
        },
        {
            album: 'Starlight Resonance',
            albumArtists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            albumId: 'al-1',
            artist: 'Haru Sakurai',
            artistId: 'ar-1',
            artists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            bitDepth: 16,
            bitRate: 1411,
            channelCount: 2,
            contentType: 'audio/wav',
            coverArt: 'al-1',
            created: CREATED_AT,
            discNumber: 1,
            duration: 30,
            genre: 'Electronic',
            genres: [{ name: 'Electronic' }],
            id: 'sg-3',
            isDir: false,
            isVideo: false,
            parent: 'al-1',
            path: '/music/Haru Sakurai/Starlight Resonance/03-velvet-pulse.wav',
            playCount: 5,
            samplingRate: 44100,
            size: wavSize,
            suffix: 'wav',
            title: 'Velvet Pulse',
            track: 3,
            type: 'music',
            year: 2025,
        },
        {
            album: 'Neon Horizon',
            albumArtists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            albumId: 'al-2',
            artist: 'Haru Sakurai',
            artistId: 'ar-1',
            artists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            bitDepth: 16,
            bitRate: 1411,
            channelCount: 2,
            contentType: 'audio/wav',
            coverArt: 'al-2',
            created: CREATED_AT,
            discNumber: 1,
            duration: 30,
            genre: 'Synthwave',
            genres: [{ name: 'Synthwave' }],
            id: 'sg-4',
            isDir: false,
            isVideo: false,
            parent: 'al-2',
            path: '/music/Haru Sakurai/Neon Horizon/01-city-rain.wav',
            playCount: 7,
            samplingRate: 44100,
            size: wavSize,
            suffix: 'wav',
            title: 'City Rain',
            track: 1,
            type: 'music',
            year: 2024,
        },
        {
            album: 'Neon Horizon',
            albumArtists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            albumId: 'al-2',
            artist: 'Haru Sakurai',
            artistId: 'ar-1',
            artists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            bitDepth: 16,
            bitRate: 1411,
            channelCount: 2,
            contentType: 'audio/wav',
            coverArt: 'al-2',
            created: CREATED_AT,
            discNumber: 1,
            duration: 30,
            genre: 'Synthwave',
            genres: [{ name: 'Synthwave' }],
            id: 'sg-5',
            isDir: false,
            isVideo: false,
            parent: 'al-2',
            path: '/music/Haru Sakurai/Neon Horizon/02-glass-harbor.wav',
            playCount: 4,
            samplingRate: 44100,
            size: wavSize,
            suffix: 'wav',
            title: 'Glass Harbor',
            track: 2,
            type: 'music',
            year: 2024,
        },
        {
            album: 'Acoustic Dawn',
            albumArtists: [{ id: 'ar-2', name: 'Midnight Echo' }],
            albumId: 'al-3',
            artist: 'Midnight Echo',
            artistId: 'ar-2',
            artists: [{ id: 'ar-2', name: 'Midnight Echo' }],
            bitDepth: 16,
            bitRate: 1411,
            channelCount: 2,
            contentType: 'audio/wav',
            coverArt: 'al-3',
            created: CREATED_AT,
            discNumber: 1,
            duration: 30,
            genre: 'Ambient',
            genres: [{ name: 'Ambient' }],
            id: 'sg-6',
            isDir: false,
            isVideo: false,
            parent: 'al-3',
            path: '/music/Midnight Echo/Acoustic Dawn/01-morning-light.wav',
            playCount: 9,
            samplingRate: 44100,
            size: wavSize,
            suffix: 'wav',
            title: 'Morning Light',
            track: 1,
            type: 'music',
            year: 2023,
        },
    ];

    const albums = [
        {
            album: 'Starlight Resonance',
            artist: 'Haru Sakurai',
            artistId: 'ar-1',
            artists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            coverArt: 'al-1',
            created: CREATED_AT,
            duration: 90,
            genre: 'Electronic',
            genres: [{ name: 'Electronic' }],
            id: 'al-1',
            isDir: true,
            isVideo: false,
            name: 'Starlight Resonance',
            parent: 'ar-1',
            songCount: 3,
            title: 'Starlight Resonance',
            year: 2025,
        },
        {
            album: 'Neon Horizon',
            artist: 'Haru Sakurai',
            artistId: 'ar-1',
            artists: [{ id: 'ar-1', name: 'Haru Sakurai' }],
            coverArt: 'al-2',
            created: CREATED_AT,
            duration: 60,
            genre: 'Synthwave',
            genres: [{ name: 'Synthwave' }],
            id: 'al-2',
            isDir: true,
            isVideo: false,
            name: 'Neon Horizon',
            parent: 'ar-1',
            songCount: 2,
            title: 'Neon Horizon',
            year: 2024,
        },
        {
            album: 'Acoustic Dawn',
            artist: 'Midnight Echo',
            artistId: 'ar-2',
            artists: [{ id: 'ar-2', name: 'Midnight Echo' }],
            coverArt: 'al-3',
            created: CREATED_AT,
            duration: 30,
            genre: 'Ambient',
            genres: [{ name: 'Ambient' }],
            id: 'al-3',
            isDir: true,
            isVideo: false,
            name: 'Acoustic Dawn',
            parent: 'ar-2',
            songCount: 1,
            title: 'Acoustic Dawn',
            year: 2023,
        },
    ];

    const lyricLineSpecs = [
        {
            end: 4800,
            start: 0,
            words: [
                ['星', 0, 800],
                ['降る', 800, 1700],
                ['夜', 1700, 2600],
                ['の', 2600, 3200],
                ['歌', 3200, 4800],
            ],
        },
        {
            end: 9800,
            start: 5000,
            words: [
                ['静か', 5000, 6200],
                ['な', 6200, 6800],
                ['光', 6800, 8200],
                ['が', 8200, 8800],
                ['揺れる', 8800, 9800],
            ],
        },
        {
            end: 15000,
            start: 10000,
            words: [
                ['遠い', 10000, 11400],
                ['空', 11400, 12600],
                ['へ', 12600, 13400],
                ['響く', 13400, 15000],
            ],
        },
        {
            end: 21000,
            start: 15200,
            words: [
                ['明日', 15200, 16800],
                ['の', 16800, 17600],
                ['風', 17600, 19200],
                ['を', 19200, 19800],
                ['待つ', 19800, 21000],
            ],
        },
        {
            end: 28000,
            start: 21500,
            words: [
                ['夢', 21500, 23200],
                ['の', 23200, 24000],
                ['続き', 24000, 26200],
                ['へ', 26200, 28000],
            ],
        },
    ];

    const mainCueLines = buildCueLines(lyricLineSpecs);
    const structuredLyrics = [
        {
            cueLine: mainCueLines,
            displayArtist: 'Haru Sakurai',
            displayTitle: '星降る夜の歌',
            kind: 'main',
            lang: 'jpn',
            line: mainCueLines.map((line) => ({ start: line.start, value: line.value })),
            synced: true,
        },
        {
            displayArtist: 'Haru Sakurai',
            displayTitle: '星降る夜の歌',
            kind: 'translation',
            lang: 'eng',
            line: [
                { start: 0, value: 'Song of the starry falling night' },
                { start: 5000, value: 'A quiet light gently sways' },
                { start: 10000, value: 'Echoing across the distant sky' },
                { start: 15200, value: 'Waiting for tomorrow wind' },
                { start: 21500, value: 'Toward the continuation of our dream' },
            ],
            synced: true,
        },
    ];

    const playlists = [
        {
            changed: CREATED_AT,
            comment: 'Deterministic parity playlist',
            coverArt: 'al-1',
            created: CREATED_AT,
            duration: 90,
            entry: songs.slice(0, 3),
            id: 'pl-1',
            name: 'Parity Favorites',
            owner: 'parity',
            public: true,
            songCount: 3,
        },
    ];

    return { albums, artists, playlists, songs, structuredLyrics };
}

function generateDeterministicPng(palette, width = 256, height = 256) {
    const raw = Buffer.alloc((width * 3 + 1) * height);
    const [r1, g1, b1, r2, g2, b2, ar, ag, ab] = palette;
    for (let y = 0; y < height; y += 1) {
        const rowStart = y * (width * 3 + 1);
        raw[rowStart] = 0;
        const ty = y / Math.max(1, height - 1);
        for (let x = 0; x < width; x += 1) {
            const tx = x / Math.max(1, width - 1);
            const dx = tx - 0.5;
            const dy = ty - 0.5;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const ring = dist < 0.32 && dist > 0.14 ? 1 : 0;
            const idx = rowStart + 1 + x * 3;
            raw[idx] = Math.round(ring ? ar : r1 + (r2 - r1) * tx);
            raw[idx + 1] = Math.round(ring ? ag : g1 + (g2 - g1) * ty);
            raw[idx + 2] = Math.round(ring ? ab : b1 + (b2 - b1) * ((tx + ty) / 2));
        }
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // RGB
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const compressed = zlib.deflateSync(raw, { level: 6 });
    return Buffer.concat([
        signature,
        makePngChunk('IHDR', ihdr),
        makePngChunk('IDAT', compressed),
        makePngChunk('IEND', Buffer.alloc(0)),
    ]);
}

function generateDeterministicWav(durationSec = 30, sampleRate = 44100) {
    const channels = 2;
    const bitsPerSample = 16;
    const totalSamples = durationSec * sampleRate;
    const dataSize = totalSamples * channels * (bitsPerSample / 8);
    const buf = Buffer.alloc(44 + dataSize);

    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(36 + dataSize, 4);
    buf.write('WAVE', 8, 'ascii');
    buf.write('fmt ', 12, 'ascii');
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20); // PCM
    buf.writeUInt16LE(channels, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28);
    buf.writeUInt16LE(channels * (bitsPerSample / 8), 32);
    buf.writeUInt16LE(bitsPerSample, 34);
    buf.write('data', 36, 'ascii');
    buf.writeUInt32LE(dataSize, 40);

    for (let i = 0; i < totalSamples; i += 1) {
        const t = i / sampleRate;
        const env = 0.28 + 0.14 * Math.sin(2 * Math.PI * 1.5 * t);
        const left =
            env *
            (0.55 * Math.sin(2 * Math.PI * 220 * t) +
                0.3 * Math.sin(2 * Math.PI * 440 * t) +
                0.15 * Math.sin(2 * Math.PI * 659.25 * t));
        const right =
            env *
            (0.55 * Math.sin(2 * Math.PI * 220 * t) +
                0.3 * Math.sin(2 * Math.PI * 329.63 * t) +
                0.15 * Math.sin(2 * Math.PI * 659.25 * t));
        const offset = 44 + i * 4;
        buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(left * 28000))), offset);
        buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(right * 28000))), offset + 2);
    }

    return buf;
}

function handleAudioRange(req, res, wavBuffer) {
    const total = wavBuffer.length;
    const rangeHeader = req.headers.range;
    const baseHeaders = {
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
        'Content-Type': 'audio/wav',
    };

    if (!rangeHeader) {
        res.writeHead(200, { ...baseHeaders, 'Content-Length': total });
        res.end(wavBuffer);
        return;
    }

    const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
    if (!match) {
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
        res.end();
        return;
    }

    const start = match[1] ? Number.parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;
    if (start > end || start >= total) {
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
        res.end();
        return;
    }

    const slice = wavBuffer.subarray(start, end + 1);
    res.writeHead(206, {
        ...baseHeaders,
        'Content-Length': slice.length,
        'Content-Range': `bytes ${start}-${end}/${total}`,
    });
    res.end(slice);
}

function makePngChunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcInput = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(crcInput), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function sendJson(res, payload) {
    const body = JSON.stringify({
        'subsonic-response': {
            openSubsonic: true,
            serverVersion: SERVER_VERSION,
            status: 'ok',
            type: 'navidrome',
            version: SUBSONIC_VERSION,
            ...payload,
        },
    });
    res.writeHead(200, {
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Origin': '*',
        'Content-Length': Buffer.byteLength(body),
        'Content-Type': 'application/json; charset=utf-8',
    });
    res.end(body);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const portArg = process.argv.find((arg) => arg.startsWith('--port='));
    const port = portArg ? Number.parseInt(portArg.split('=')[1], 10) : 4533;
    const instance = await startMockSubsonicServer({ port });
    console.log(`[mock-subsonic] listening on ${instance.url}`);
    const shutdown = async () => {
        await instance.close();
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}
