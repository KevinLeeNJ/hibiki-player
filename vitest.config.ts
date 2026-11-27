import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
    resolve: {
        alias: {
            '/@/i18n': `${root}src/i18n`,
            '/@/main': `${root}src/main`,
            '/@/renderer': `${root}src/renderer`,
            '/@/shared': `${root}src/shared`,
        },
    },
    test: {
        environment: 'node',
        include: [
            'src/shared/backend/**/*.test.ts',
            'src/preload/**/*.test.ts',
            'src/main/features/core/backend/**/*.test.ts',
            'src/main/features/core/*.test.ts',
            'src/main/features/core/storage/**/*.test.ts',
            'src/renderer/api/**/*.test.ts',
            'src/renderer/components/item-list/helpers/**/*.test.ts*',
            'src/renderer/components/item-list/item-grid-list/**/*.test.ts',
            'src/renderer/components/item-list/item-table-list/**/*.test.tsx',
            'src/renderer/features/sidebar/**/*.test.tsx',
            'src/renderer/features/player/audio-player/**/*.test.ts',
            'src/renderer/features/player/audio-player/**/*.test.tsx',
            'src/renderer/features/player/hooks/**/*.test.ts',
            'src/renderer/features/player/components/amll-background.test.tsx',
            'src/renderer/features/player/components/full-screen-player-queue.test.tsx',
            'src/renderer/features/player/components/right-controls.test.tsx',
            'src/renderer/features/player/components/transition-config.test.tsx',
            'src/renderer/features/player/components/shared-full-screen-player-settings.test.tsx',
            'src/renderer/features/settings/components/playback/audio-settings.test.tsx',
            'src/renderer/features/visualizer/*.test.ts',
            'src/renderer/features/visualizer/components/audiomotionanalyzer/visualizer.test.tsx',
            'src/shared/lyrics/**/*.test.ts',
            'src/shared/user-data/**/*.test.ts',
            'src/renderer/features/settings/components/*.test.tsx',
            'src/renderer/features/settings/components/advanced/*.test.tsx',
            'src/main/features/core/lyrics/**/*.test.ts',
            'src/renderer/features/lyrics/api/**/*.test.ts',
            'src/renderer/features/lyrics/hooks/**/*.test.ts',
            'src/renderer/features/home/**/*.test.tsx',
            'src/renderer/hooks/use-fast-average-color.test.tsx',
            'src/renderer/features/lyrics/*.test.tsx',
            'src/renderer/features/lyrics/components/lyrics-settings-form.test.tsx',
            'src/renderer/features/folders/**/*.test.tsx',
            'src/renderer/features/shared/hooks/**/*.test.tsx',
            'src/renderer/layouts/mobile-layout/**/*.test.tsx',
            'src/renderer/router/**/*.test.ts',
            'src/renderer/store/**/*.test.ts',
            'src/shared/components/animations/**/*.test.ts',
            'src/shared/components/image/**/*.test.ts*',
        ],
    },
});
