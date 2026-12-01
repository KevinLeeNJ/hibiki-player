import { defineConfig, UserConfig } from 'electron-vite';
import { resolve } from 'path';
import conditionalImportPlugin from 'vite-plugin-conditional-import';
import dynamicImportPlugin from 'vite-plugin-dynamic-import';
import { ViteEjsPlugin } from 'vite-plugin-ejs';

import { kuromojiDictionaryPlugin } from './vite.kuromoji-plugin';
import { createReactPlugin } from './vite.react-plugin';

const currentOSEnv = process.platform;
const electronRendererTarget = 'chrome132';

const createConfig = (isDevelopment: boolean): UserConfig => ({
    main: {
        build: {
            rollupOptions: {
                external: ['source-map-support'],
            },
            sourcemap: isDevelopment,
        },
        define: {
            'import.meta.env.IS_LINUX': JSON.stringify(currentOSEnv === 'linux'),
            'import.meta.env.IS_MACOS': JSON.stringify(currentOSEnv === 'darwin'),
            'import.meta.env.IS_WIN': JSON.stringify(currentOSEnv === 'win32'),
        },
        plugins: [
            dynamicImportPlugin(),
            conditionalImportPlugin({
                currentEnv: currentOSEnv,
                envs: ['win32', 'linux', 'darwin'],
            }),
        ],
        resolve: {
            alias: {
                '/@/main': resolve('src/main'),
                '/@/shared': resolve('src/shared'),
            },
        },
    },
    preload: {
        build: {
            sourcemap: isDevelopment,
        },
        resolve: {
            alias: {
                '/@/preload': resolve('src/preload'),
                '/@/shared': resolve('src/shared'),
            },
        },
    },
    renderer: {
        build: {
            cssMinify: 'esbuild',
            minify: 'esbuild',
            modulePreload: {
                polyfill: false,
            },
            sourcemap: isDevelopment,
            target: electronRendererTarget,
        },
        css: {
            modules: {
                generateScopedName: 'fs-[name]-[local]',
                localsConvention: 'camelCase',
            },
        },
        plugins: [
            createReactPlugin(),
            ...(isDevelopment ? [kuromojiDictionaryPlugin({ emitDictionary: false })] : []),
            ViteEjsPlugin({ web: false }),
        ],
        resolve: {
            alias: [
                ...(currentOSEnv === 'darwin'
                    ? [
                          {
                              find: '/@/renderer/features/lyrics/lyrics-font',
                              replacement: resolve(
                                  'src/renderer/features/lyrics/lyrics-font.darwin.ts',
                              ),
                          },
                      ]
                    : []),
                { find: '@pixi/app', replacement: resolve('src/renderer/shims/pixi-noop.ts') },
                { find: '@pixi/core', replacement: resolve('src/renderer/shims/pixi-noop.ts') },
                { find: '@pixi/display', replacement: resolve('src/renderer/shims/pixi-noop.ts') },
                {
                    find: '@pixi/filter-blur',
                    replacement: resolve('src/renderer/shims/pixi-noop.ts'),
                },
                {
                    find: '@pixi/filter-bulge-pinch',
                    replacement: resolve('src/renderer/shims/pixi-noop.ts'),
                },
                {
                    find: '@pixi/filter-color-matrix',
                    replacement: resolve('src/renderer/shims/pixi-noop.ts'),
                },
                { find: '@pixi/sprite', replacement: resolve('src/renderer/shims/pixi-noop.ts') },
                { find: '/@/i18n', replacement: resolve('src/i18n') },
                {
                    find: '/@/lyrics-conversion-api',
                    replacement: resolve(
                        isDevelopment
                            ? 'src/renderer/features/lyrics/api/development-lyrics-conversion-api.ts'
                            : 'src/renderer/features/lyrics/api/electron-lyrics-conversion-api.ts',
                    ),
                },
                { find: '/@/remote', replacement: resolve('src/remote') },
                { find: '/@/renderer', replacement: resolve('src/renderer') },
                { find: '/@/shared', replacement: resolve('src/shared') },
                ...(isDevelopment
                    ? [{ find: 'path', replacement: resolve('src/renderer/shims/path.ts') }]
                    : []),
            ],
        },
    },
});

export default defineConfig(({ command }) => createConfig(command === 'serve'));
