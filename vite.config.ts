import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig, type UserConfig } from 'vite';
import { ViteEjsPlugin } from 'vite-plugin-ejs';

type BuildTargetPlatform = 'linux' | 'macos' | 'windows';

const VALID_PLATFORMS = new Set<BuildTargetPlatform>(['linux', 'macos', 'windows']);

function resolveBuildTargetPlatform(): BuildTargetPlatform {
    const raw = process.env.HIBIKI_TARGET_PLATFORM?.trim().toLowerCase();
    if (raw && VALID_PLATFORMS.has(raw as BuildTargetPlatform)) {
        return raw as BuildTargetPlatform;
    }

    if (process.platform === 'darwin') {
        return 'macos';
    }
    if (process.platform === 'win32') {
        return 'windows';
    }
    return 'linux';
}

const pixiModules = [
    'app',
    'core',
    'display',
    'filter-blur',
    'filter-bulge-pinch',
    'filter-color-matrix',
    'sprite',
];

export default defineConfig(({ command }): UserConfig => {
    const development = command === 'serve';
    const target = resolveBuildTargetPlatform();
    const root = resolve('frontend/renderer');

    return {
        base: './',
        build: {
            cssMinify: 'esbuild',
            emptyOutDir: true,
            minify: 'esbuild',
            modulePreload: { polyfill: false },
            outDir: resolve('out/renderer'),
            rollupOptions: { input: resolve(root, 'index.html') },
            sourcemap: development,
            target: ['chrome132', 'safari18'],
        },
        css: {
            modules: { generateScopedName: 'fs-[name]-[local]', localsConvention: 'camelCase' },
        },
        define: { __HIBIKI_PLATFORM__: JSON.stringify(target) },
        plugins: [
            react({ babel: { plugins: ['babel-plugin-react-compiler'] } }),
            ViteEjsPlugin({ web: false }),
        ],
        resolve: {
            alias: {
                ...Object.fromEntries(
                    pixiModules.map((name) => [
                        '@pixi/' + name,
                        resolve(root, 'shims/pixi-noop.ts'),
                    ]),
                ),
                '/@/i18n': resolve('frontend/i18n'),
                '/@/lyrics-conversion-api': resolve(
                    root,
                    'features/lyrics/api/desktop-lyrics-conversion-api.ts',
                ),
                '/@/platform-target': resolve(root, 'platform/targets', target, 'index.ts'),
                '/@/renderer': root,
                '/@/shared': resolve('frontend/shared'),
                '/@/shared-data': resolve('shared-data'),
                ...(development && { path: resolve(root, 'shims/path.ts') }),
            },
        },
        root,
        server: { port: 5173, strictPort: true },
    };
});
