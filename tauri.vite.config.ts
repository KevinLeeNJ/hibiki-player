import { resolve } from 'path';
import { defineConfig } from 'vite';
import { ViteEjsPlugin } from 'vite-plugin-ejs';

import { resolveBuildTargetPlatform, resolvePlatformTargetEntry } from './vite.platform';
import { createReactPlugin } from './vite.react-plugin';

const desktopRendererTarget = 'chrome132';

export default defineConfig(({ command }) => {
    const isDevelopment = command === 'serve';
    const targetPlatform = resolveBuildTargetPlatform('desktop');

    return {
        base: './',
        build: {
            cssMinify: 'esbuild',
            emptyOutDir: true,
            minify: 'esbuild',
            modulePreload: {
                polyfill: false,
            },
            outDir: resolve('out/renderer'),
            rollupOptions: {
                input: resolve('frontend/renderer/index.html'),
            },
            sourcemap: isDevelopment,
            target: desktopRendererTarget,
        },
        css: {
            modules: {
                generateScopedName: 'fs-[name]-[local]',
                localsConvention: 'camelCase',
            },
        },
        define: {
            __HIBIKI_PLATFORM__: JSON.stringify(targetPlatform),
        },
        plugins: [createReactPlugin(), ViteEjsPlugin({ web: false })],
        resolve: {
            alias: [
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
                {
                    find: '/@/platform-target',
                    replacement: resolvePlatformTargetEntry(targetPlatform),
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
        server: {
            port: 5173,
            strictPort: true,
        },
    };
});
