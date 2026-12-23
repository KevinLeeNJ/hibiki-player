import { basename, resolve } from 'node:path';
import { normalizePath } from 'vite';
import { ViteEjsPlugin } from 'vite-plugin-ejs';
import { VitePWA } from 'vite-plugin-pwa';

import { kuromojiDictionaryPlugin } from './kuromoji-plugin';

const sizes = [32, 64, 128, 256, 512, 1024];
const dimension = (size: number) => `${size}x${size}`;

export function webConfig(root: string) {
    const outDir = resolve('out/web');
    const publicFiles = {
        ...Object.fromEntries(
            sizes.map((size) => [dimension(size), 'assets/icons/' + dimension(size) + '.png']),
        ),
        favicon: 'assets/icons/favicon.ico',
        preview_full_screen_player: 'media/preview_full_screen_player.png',
    };
    const stableNames = new Set(Object.values(publicFiles).map((file) => basename(file)));
    return {
        build: {
            outDir,
            rollupOptions: {
                input: {
                    ...Object.fromEntries(
                        Object.entries(publicFiles).map(([key, file]) => [
                            key,
                            normalizePath(resolve(file)),
                        ]),
                    ),
                    index: normalizePath(resolve(root, 'index.html')),
                },
                output: {
                    assetFileNames: ({ names }: { names: string[] }) =>
                        names.length === 1 && stableNames.has(names[0])
                            ? 'assets/[name][extname]'
                            : 'assets/[name]-[hash][extname]',
                    sourcemapExcludeSources: false,
                },
            },
            sourcemap: true,
        },
        optimizeDeps: {
            exclude: [
                '@atlaskit/pragmatic-drag-and-drop',
                '@atlaskit/pragmatic-drag-and-drop-auto-scroll',
                '@atlaskit/pragmatic-drag-and-drop-hitbox',
                '@tanstack/react-query-persist-client',
                'idb-keyval',
            ],
        },
        plugins: [
            kuromojiDictionaryPlugin(),
            ViteEjsPlugin({
                root: normalizePath(root),
                web: true,
            }),
            VitePWA({
                devOptions: {
                    // The PWA will not be shown during development
                    enabled: false,
                },
                filename: 'assets/sw.js',
                injectRegister: 'inline',
                manifest: {
                    background_color: '#FFDCB5',
                    display: 'standalone',
                    icons: sizes.map((size) => ({
                        ...(size === 512 && { purpose: 'any' as const }),
                        sizes: dimension(size),
                        src: dimension(size) + '.png',
                        type: 'image/png',
                    })),
                    name: 'Hibiki',
                    orientation: 'portrait',
                    screenshots: [
                        {
                            form_factor: 'wide',
                            label: 'Full screen player showing music player and lyrics',
                            sizes: '720x450',
                            src: 'preview_full_screen_player.png',
                            type: 'image/png',
                        },
                    ],
                    short_name: 'Hibiki',
                    start_url: '/',
                    theme_color: '#1E003D',
                },
                manifestFilename: 'assets/manifest.webmanifest',
                outDir: outDir,
                registerType: 'autoUpdate',
                scope: '/assets/',
                workbox: {
                    cleanupOutdatedCaches: true,
                    clientsClaim: true,
                    globIgnores: ['**/kuromoji/**'],
                    maximumFileSizeToCacheInBytes: 1000000 * 10, // 10 MB
                    skipWaiting: true,
                },
            }),
        ],
    };
}
