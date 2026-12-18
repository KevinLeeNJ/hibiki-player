import { resolve } from 'path';

export type BuildTargetPlatform = 'linux' | 'macos' | 'web' | 'windows';

const VALID_PLATFORMS = new Set<BuildTargetPlatform>(['linux', 'macos', 'web', 'windows']);

export function resolveBuildTargetPlatform(mode: 'desktop' | 'web'): BuildTargetPlatform {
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

export function resolvePlatformTargetEntry(platform: BuildTargetPlatform): string {
    return resolve('frontend/renderer/platform/targets', platform, 'index.ts');
}
