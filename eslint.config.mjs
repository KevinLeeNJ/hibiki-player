import js from '@eslint/js';
import perfectionist from 'eslint-plugin-perfectionist';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import eslintPluginReact from 'eslint-plugin-react';
import eslintPluginReactHooks from 'eslint-plugin-react-hooks';
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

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
            'release/**',
            'reference/**',
            'tmp/**',
            '.codegraph/**',
        ],
    },
    js.configs.recommended,
    {
        languageOptions: {
            ecmaVersion: 2022,
            globals: {
                ...globals.browser,
                ...globals.es2021,
                ...globals.node,
            },
            parserOptions: {
                ecmaFeatures: { jsx: true },
                ecmaVersion: 2022,
                sourceType: 'module',
            },
            sourceType: 'module',
        },
    },
    ...tseslint.configs.recommended,
    {
        rules: {
            '@typescript-eslint/ban-ts-comment': [
                'error',
                { 'ts-ignore': 'allow-with-description' },
            ],
            '@typescript-eslint/explicit-function-return-type': [
                'error',
                {
                    allowExpressions: true,
                    allowHigherOrderFunctions: true,
                    allowIIFEs: true,
                    allowTypedFunctionExpressions: true,
                },
            ],
            '@typescript-eslint/explicit-module-boundary-types': 'off',
            '@typescript-eslint/no-empty-function': ['error', { allow: ['arrowFunctions'] }],
            '@typescript-eslint/no-empty-object-type': ['error', { allowInterfaces: 'always' }],
            '@typescript-eslint/no-non-null-assertion': 'off',
            '@typescript-eslint/no-require-imports': 'error',
            '@typescript-eslint/no-unused-expressions': [
                'error',
                {
                    allowShortCircuit: true,
                    allowTaggedTemplates: true,
                    allowTernary: true,
                },
            ],
        },
    },
    {
        files: ['*.js', '*.mjs'],
        rules: {
            '@typescript-eslint/explicit-function-return-type': 'off',
        },
    },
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
        // Renderer must stay decoupled from legacy Electron modules.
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
                            group: ['electron/*'],
                            message: 'Renderer code must not import electron directly.',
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
                            group: ['electron/*'],
                            message: 'Renderer code must not import electron directly.',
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
    {
        ...eslintPluginPrettierRecommended,
        rules: {
            ...eslintPluginPrettierRecommended.rules,
            'prettier/prettier': 'warn',
        },
    },
);
