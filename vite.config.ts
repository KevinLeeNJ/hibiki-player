import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig, type UserConfig } from 'vite';
import { ViteEjsPlugin } from 'vite-plugin-ejs';

type BuildTargetPlatform = 'linux' | 'macos' | 'web' | 'windows';

const VALID_PLATFORMS = new Set<BuildTargetPlatform>(['linux', 'macos', 'web', 'windows']);

function resolveBuildTargetPlatform(mode: 'desktop' | 'web'): BuildTargetPlatform {
    const raw = process.env.HIBIKI_TARGET_PLATFORM?.trim().toLowerCase();
    if (raw && VALID_PLATFORMS.has(raw as BuildTargetPlatform)) {
        return raw as BuildTargetPlatform;
    }

    if (mode === 'web') {
        return 'web';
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

export default defineConfig(async ({ command }): Promise<UserConfig> => {
    const web = process.env.HIBIKI_WEB === '1';
    const development = command === 'serve';
    const target = resolveBuildTargetPlatform(web ? 'web' : 'desktop');
    const root = resolve('frontend/renderer');
    const config = web
        ? (await import('./scripts/vite/web')).webConfig(root)
        : {
              build: {
                  cssMinify: 'esbuild' as const,
                  minify: 'esbuild' as const,
                  modulePreload: { polyfill: false },
                  outDir: resolve('out/renderer'),
                  rollupOptions: { input: resolve(root, 'index.html') },
                  sourcemap: development,
                  target: 'chrome132',
              },
              plugins: [ViteEjsPlugin({ web: false })],
              server: { port: 5173, strictPort: true },
          };

    return {
        ...config,
        base: './',
        build: { emptyOutDir: true, ...config.build },
        css: {
            modules: { generateScopedName: 'fs-[name]-[local]', localsConvention: 'camelCase' },
        },
        define: { __HIBIKI_PLATFORM__: JSON.stringify(target) },
        plugins: [
            react({ babel: { plugins: ['babel-plugin-react-compiler'] } }),
            ...config.plugins,
        ],
        resolve: {
            alias: {
                ...(!web &&
                    Object.fromEntries(
                        pixiModules.map((name) => [
                            '@pixi/' + name,
                            resolve(root, 'shims/pixi-noop.ts'),
                        ]),
                    )),
                '/@/i18n': resolve('frontend/i18n'),
                '/@/lyrics-conversion-api': resolve(
                    root,
                    'features/lyrics/api',
                    web ? 'web-lyrics-conversion-api.ts' : 'desktop-lyrics-conversion-api.ts',
                ),
                '/@/platform-target': resolve(root, 'platform/targets', target, 'index.ts'),
                '/@/renderer': root,
                '/@/shared': resolve('frontend/shared'),
                ...((web || development) && { path: resolve(root, 'shims/path.ts') }),
            },
        },
        root,
    };
});
