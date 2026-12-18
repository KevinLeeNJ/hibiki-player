import path from 'path';
import { defineConfig, normalizePath } from 'vite';
import { ViteEjsPlugin } from 'vite-plugin-ejs';

import { version } from './package.json';
import { resolvePlatformTargetEntry } from './vite.platform';
import { createReactPlugin } from './vite.react-plugin';

export default defineConfig(({ mode }) => ({
    build: {
        cssMinify: 'esbuild',
        emptyOutDir: true,
        minify: 'esbuild',
        outDir: path.resolve(__dirname, './out/remote'),
        rollupOptions: {
            input: {
                favicon: normalizePath(path.resolve(__dirname, './assets/icons/favicon.ico')),
                index: normalizePath(path.resolve(__dirname, './frontend/remote/index.html')),
                manifest: normalizePath(path.resolve(__dirname, './frontend/remote/manifest.json')),
                remote: normalizePath(path.resolve(__dirname, './frontend/remote/index.tsx')),
                worker: normalizePath(
                    path.resolve(__dirname, './frontend/remote/service-worker.ts'),
                ),
            },
            output: {
                assetFileNames: '[name].[ext]',
                chunkFileNames: '[name].js',
                entryFileNames: '[name].js',
                sourcemapExcludeSources: false,
            },
        },
        sourcemap: mode === 'development',
    },
    css: {
        modules: {
            generateScopedName: 'fs-[name]-[local]',
            localsConvention: 'camelCase',
        },
    },
    plugins: [
        createReactPlugin(),
        ViteEjsPlugin({
            prod: process.env.NODE_ENV === 'production',
            root: normalizePath(path.resolve(__dirname, './frontend/remote')),
            version,
        }),
    ],
    resolve: {
        alias: {
            '/@/i18n': path.resolve(__dirname, './frontend/i18n'),
            '/@/platform-target': resolvePlatformTargetEntry('web'),
            '/@/remote': path.resolve(__dirname, './frontend/remote'),
            '/@/renderer': path.resolve(__dirname, './frontend/renderer'),
            '/@/shared': path.resolve(__dirname, './frontend/shared'),
        },
    },
    root: path.resolve(__dirname, './frontend/remote'),
}));
