import { defineConfig, UserConfig } from 'electron-vite';
import { resolve } from 'path';
import conditionalImportPlugin from 'vite-plugin-conditional-import';
import dynamicImportPlugin from 'vite-plugin-dynamic-import';
import { ViteEjsPlugin } from 'vite-plugin-ejs';

import { createReactPlugin } from './vite.react-plugin';

const currentOSEnv = process.platform;
const electronRendererTarget = 'chrome132';

const createConfig = (isDevelopment: boolean): UserConfig => ({
    main: {
        build: {
            outDir: 'out/main',
            rollupOptions: {
                external: ['source-map-support'],
                input: resolve('frontend/main/index.ts'),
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
                '/@/main': resolve('frontend/main'),
                '/@/shared': resolve('frontend/shared'),
            },
        },
    },
    preload: {
        build: {
            outDir: 'out/preload',
            rollupOptions: {
                input: resolve('frontend/preload/index.ts'),
            },
            sourcemap: isDevelopment,
        },
        resolve: {
            alias: {
                '/@/preload': resolve('frontend/preload'),
                '/@/shared': resolve('frontend/shared'),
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
            outDir: resolve('out/renderer'),
            rollupOptions: {
                input: resolve('frontend/renderer/index.html'),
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
        plugins: [createReactPlugin(), ViteEjsPlugin({ web: false })],
        resolve: {
            alias: [
                ...(currentOSEnv === 'darwin'
                    ? [
                          {
                              find: '/@/renderer/features/lyrics/lyrics-font',
                              replacement: resolve(
                                  'frontend/renderer/features/lyrics/lyrics-font.darwin.ts',
                              ),
                          },
                      ]
                    : []),
                {
                    find: '@pixi/app',
                    replacement: resolve('frontend/renderer/shims/pixi-noop.ts'),
                },
                {
                    find: '@pixi/core',
                    replacement: resolve('frontend/renderer/shims/pixi-noop.ts'),
                },
                {
                    find: '@pixi/display',
                    replacement: resolve('frontend/renderer/shims/pixi-noop.ts'),
                },
                {
                    find: '@pixi/filter-blur',
                    replacement: resolve('frontend/renderer/shims/pixi-noop.ts'),
                },
                {
                    find: '@pixi/filter-bulge-pinch',
                    replacement: resolve('frontend/renderer/shims/pixi-noop.ts'),
                },
                {
                    find: '@pixi/filter-color-matrix',
                    replacement: resolve('frontend/renderer/shims/pixi-noop.ts'),
                },
                {
                    find: '@pixi/sprite',
                    replacement: resolve('frontend/renderer/shims/pixi-noop.ts'),
                },
                { find: '/@/i18n', replacement: resolve('frontend/i18n') },
                {
                    find: '/@/lyrics-conversion-api',
                    replacement: resolve(
                        'frontend/renderer/features/lyrics/api/electron-lyrics-conversion-api.ts',
                    ),
                },
                { find: '/@/remote', replacement: resolve('frontend/remote') },
                { find: '/@/renderer', replacement: resolve('frontend/renderer') },
                { find: '/@/shared', replacement: resolve('frontend/shared') },
                ...(isDevelopment
                    ? [{ find: 'path', replacement: resolve('frontend/renderer/shims/path.ts') }]
                    : []),
            ],
        },
        root: resolve('frontend/renderer'),
    },
});

export default defineConfig(({ command }) => createConfig(command === 'serve'));
