import { PostProcessorModule } from 'i18next';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from './locales/en.json';
import zhHans from './locales/zh-Hans.json';

const resources = {
    en: { translation: en },
    'zh-Hans': { translation: zhHans },
};

export const languages = [
    {
        label: 'English',
        value: 'en',
    },
    {
        label: '简体中文',
        value: 'zh-Hans',
    },
];

export const resolveSupportedLanguage = (
    candidates: readonly (null | string | undefined)[],
): string => {
    for (const raw of candidates) {
        if (!raw) continue;
        const normalized = raw.trim().replace(/_/g, '-').toLowerCase();
        if (!normalized) continue;
        if (normalized === 'zh' || normalized.startsWith('zh-')) {
            return 'zh-Hans';
        }
        if (normalized === 'en' || normalized.startsWith('en-')) {
            return 'en';
        }
    }
    return 'en';
};

export const detectInitialLanguage = (runtimeLocale?: null | string): string => {
    const candidates: Array<null | string | undefined> = [];
    if (runtimeLocale) {
        candidates.push(runtimeLocale);
    }
    if (typeof window !== 'undefined') {
        const bridgeLocale = (
            window as unknown as { api?: { runtimeInfo?: { locale?: null | string } } }
        ).api?.runtimeInfo?.locale;
        if (bridgeLocale) {
            candidates.push(bridgeLocale);
        }
    }
    if (typeof navigator !== 'undefined') {
        if (Array.isArray(navigator.languages)) {
            candidates.push(...navigator.languages);
        }
        if (navigator.language) {
            candidates.push(navigator.language);
        }
    }
    return resolveSupportedLanguage(candidates);
};

const lowerCasePostProcessor: PostProcessorModule = {
    name: 'lowerCase',
    process: (value: string) => {
        return value.toLocaleLowerCase();
    },
    type: 'postProcessor',
};

const upperCasePostProcessor: PostProcessorModule = {
    name: 'upperCase',
    process: (value: string) => {
        return value.toLocaleUpperCase();
    },
    type: 'postProcessor',
};

const titleCasePostProcessor: PostProcessorModule = {
    name: 'titleCase',
    process: (value: string) => {
        return value.replace(/\S\S*/g, (txt) => {
            return txt.charAt(0).toLocaleUpperCase() + txt.slice(1).toLowerCase();
        });
    },
    type: 'postProcessor',
};

const sentenceCasePostProcessor: PostProcessorModule = {
    name: 'sentenceCase',
    process: (value: string) => {
        const sentences = value.split('. ');

        return sentences
            .map((sentence) => {
                return (
                    sentence.charAt(0).toLocaleUpperCase() + sentence.slice(1).toLocaleLowerCase()
                );
            })
            .join('. ');
    },
    type: 'postProcessor',
};

i18n.use(lowerCasePostProcessor)
    .use(upperCasePostProcessor)
    .use(titleCasePostProcessor)
    .use(sentenceCasePostProcessor)
    .use(initReactI18next)
    .init({
        fallbackLng: 'en',
        interpolation: {
            escapeValue: false,
        },
        lng: detectInitialLanguage(),
        resources,
    });

export default i18n;
