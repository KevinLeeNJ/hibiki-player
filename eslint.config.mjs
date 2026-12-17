import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier';
import tseslint from '@electron-toolkit/eslint-config-ts';
import perfectionist from 'eslint-plugin-perfectionist';
import eslintPluginReact from 'eslint-plugin-react';
import eslintPluginReactHooks from 'eslint-plugin-react-hooks';
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh';

export default tseslint.config(
    {
        ignores: [
            '**/node_modules',
            '**/dist',
            '**/out',
            'commitlint.config.mjs',
            'backend/**',
            'src-tauri/**',
            'target/**',
            'docs/**',
            'fixtures/**',
            'release/**',
            '.codegraph/**',
        ],
    },
    tseslint.configs.recommended,
    perfectionist.configs['recommended-natural'],
    eslintPluginReact.configs.flat.recommended,
    eslintPluginReact.configs.flat['jsx-runtime'],
    {
        settings: {
            react: {
                version: 'detect',
            },
        },
    },
    {
        files: ['**/*.{ts,tsx}'],
        plugins: {
            'react-hooks': eslintPluginReactHooks,
            'react-refresh': eslintPluginReactRefresh,
        },
        rules: {
            ...eslintPluginReactHooks.configs['recommended-latest'].rules,
            ...eslintPluginReactRefresh.configs.vite.rules,
            '@typescript-eslint/explicit-function-return-type': 'off',
            '@typescript-eslint/no-duplicate-enum-values': 'off',
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-unused-vars': 'warn',
            curly: ['error', 'all'],
            indent: [
                'error',
                'tab',
                {
                    offsetTernaryExpressions: true,
                    SwitchCase: 1,
                },
            ],
            'no-unused-vars': 'off',
            'no-use-before-define': 'off',
            quotes: ['error', 'single'],
            'react-hooks/refs': 'off',
            'react-hooks/set-state-in-effect': 'off',
            'react-refresh/only-export-components': 'off',
            'react/display-name': 'off',
            semi: ['error', 'always'],
            'single-attribute-per-line': 'off',
        },
    },
    {
        // Renderer must stay decoupled from Electron and main-process modules.
        files: ['frontend/renderer/**/*.{ts,tsx}'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    paths: [
                        {
                            message:
                                'Use DesktopBridge via /@/renderer/platform/runtime instead of importing electron.',
                            name: 'electron',
                        },
                        {
                            message:
                                'Use isDesktop() from /@/renderer/platform/runtime instead of is-electron.',
                            name: 'is-electron',
                        },
                    ],
                    patterns: [
                        {
                            group: ['electron/*', '/@/main/*', 'frontend/main/*', '../**/main/**'],
                            message:
                                'Renderer code must not import electron or frontend/main/** directly.',
                        },
                    ],
                },
            ],
        },
    },
    {
        // Features reach servers through api.controller; only the api layer knows a backend.
        files: ['frontend/renderer/**/*.{ts,tsx}'],
        ignores: ['frontend/renderer/api/**'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    paths: [
                        {
                            message:
                                'Use DesktopBridge via /@/renderer/platform/runtime instead of importing electron.',
                            name: 'electron',
                        },
                        {
                            message:
                                'Use isDesktop() from /@/renderer/platform/runtime instead of is-electron.',
                            name: 'is-electron',
                        },
                    ],
                    patterns: [
                        {
                            group: ['electron/*', '/@/main/*', 'frontend/main/*', '../**/main/**'],
                            message:
                                'Renderer code must not import electron or frontend/main/** directly.',
                        },
                        {
                            group: [
                                '/@/renderer/api/jellyfin/*',
                                '/@/renderer/api/navidrome/*',
                                '/@/renderer/api/subsonic/*',
                            ],
                            message: 'Use api.controller from /@/renderer/api.',
                        },
                    ],
                },
            ],
        },
    },
    eslintConfigPrettier,
);
