export type AudioMotionChannelLayout = 'dual-combined' | 'single';
export interface AudioMotionPreset {
    descriptionKey: string;
    id: string;
    labelKey: string;
    settings: AudioMotionPresetValues;
}

export interface AudioMotionPresetValues {
    barSpace: number;
    channelLayout: AudioMotionChannelLayout;
    fadePeaks: boolean;
    fftSize: number;
    fillAlpha: number;
    gravity: number;
    ledBars: boolean;
    linearBoost: number;
    lineWidth: number;
    lumiBars: boolean;
    maxFreq: number;
    minFreq: number;
    mirror: number;
    mode: number;
    peakFadeTime: number;
    peakHoldTime: number;
    peakLine: boolean;
    radial: boolean;
    radius: number;
    reflexAlpha: number;
    reflexFit: boolean;
    reflexRatio: number;
    showPeaks: boolean;
    smoothing: number;
    weightingFilter: AudioMotionWeightingFilter;
}

export type AudioMotionWeightingFilter = '' | 'A' | 'B' | 'C' | 'D' | 'Z';

export const DEFAULT_AUDIOMOTION_PRESET_ID = 'dual-mist-envelope';

export const AUDIOMOTION_BUILT_IN_GRADIENTS = [
    'classic',
    'prism',
    'rainbow',
    'steelblue',
    'orangered',
] as const;

export const AUDIOMOTION_PRESETS: AudioMotionPreset[] = [
    {
        descriptionKey: 'visualizer.presetDualMistDesc',
        id: 'dual-mist-envelope',
        labelKey: 'visualizer.presetDualMist',
        settings: {
            barSpace: 0,
            channelLayout: 'dual-combined',
            fadePeaks: true,
            fftSize: 16384,
            fillAlpha: 0.2,
            gravity: 11,
            ledBars: true,
            linearBoost: 4,
            lineWidth: 1.9,
            lumiBars: false,
            maxFreq: 22050,
            minFreq: 50,
            mirror: 0,
            mode: 10,
            peakFadeTime: 900,
            peakHoldTime: 500,
            peakLine: true,
            radial: false,
            radius: 0.7,
            reflexAlpha: 0.45,
            reflexFit: true,
            reflexRatio: 0.2,
            showPeaks: false,
            smoothing: 0.8,
            weightingFilter: 'D',
        },
    },
    {
        descriptionKey: 'visualizer.presetFineLineDesc',
        id: 'fine-line-envelope',
        labelKey: 'visualizer.presetFineLine',
        settings: {
            barSpace: 0.7,
            channelLayout: 'single',
            fadePeaks: true,
            fftSize: 16384,
            fillAlpha: 0,
            gravity: 11,
            ledBars: false,
            linearBoost: 4,
            lineWidth: 1.9,
            lumiBars: false,
            maxFreq: 22050,
            minFreq: 20,
            mirror: 0,
            mode: 10,
            peakFadeTime: 900,
            peakHoldTime: 500,
            peakLine: true,
            radial: false,
            radius: 0.7,
            reflexAlpha: 0.1,
            reflexFit: false,
            reflexRatio: 0.5,
            showPeaks: false,
            smoothing: 0.6,
            weightingFilter: '',
        },
    },
    {
        descriptionKey: 'visualizer.presetWideLedDesc',
        id: 'wide-led-bars',
        labelKey: 'visualizer.presetWideLed',
        settings: {
            barSpace: 0.7,
            channelLayout: 'single',
            fadePeaks: true,
            fftSize: 8192,
            fillAlpha: 1,
            gravity: 11,
            ledBars: true,
            linearBoost: 4,
            lineWidth: 0,
            lumiBars: false,
            maxFreq: 8000,
            minFreq: 20,
            mirror: 0,
            mode: 4,
            peakFadeTime: 900,
            peakHoldTime: 500,
            peakLine: true,
            radial: false,
            radius: 0.7,
            reflexAlpha: 0.5,
            reflexFit: false,
            reflexRatio: 0.5,
            showPeaks: false,
            smoothing: 0.7,
            weightingFilter: '',
        },
    },
    {
        descriptionKey: 'visualizer.presetBarsDesc',
        id: 'cover-bars',
        labelKey: 'visualizer.presetBars',
        settings: {
            barSpace: 0.25,
            channelLayout: 'single',
            fadePeaks: false,
            fftSize: 8192,
            fillAlpha: 1,
            gravity: 3.8,
            ledBars: false,
            linearBoost: 1,
            lineWidth: 0,
            lumiBars: false,
            maxFreq: 20000,
            minFreq: 20,
            mirror: 0,
            mode: 4,
            peakFadeTime: 750,
            peakHoldTime: 500,
            peakLine: false,
            radial: false,
            radius: 0.7,
            reflexAlpha: 0.35,
            reflexFit: false,
            reflexRatio: 0.4,
            showPeaks: true,
            smoothing: 0.65,
            weightingFilter: '',
        },
    },
    {
        descriptionKey: 'visualizer.presetRadialDesc',
        id: 'cover-radial',
        labelKey: 'visualizer.presetRadial',
        settings: {
            barSpace: 0.2,
            channelLayout: 'single',
            fadePeaks: false,
            fftSize: 8192,
            fillAlpha: 1,
            gravity: 3.8,
            ledBars: false,
            linearBoost: 1,
            lineWidth: 0,
            lumiBars: false,
            maxFreq: 20000,
            minFreq: 20,
            mirror: 1,
            mode: 5,
            peakFadeTime: 750,
            peakHoldTime: 500,
            peakLine: false,
            radial: true,
            radius: 0.35,
            reflexAlpha: 0,
            reflexFit: false,
            reflexRatio: 0,
            showPeaks: true,
            smoothing: 0.68,
            weightingFilter: '',
        },
    },
];

export const DEFAULT_AUDIOMOTION_SETTINGS = {
    ...AUDIOMOTION_PRESETS[0].settings,
    colorMode: 'cover' as const,
    gradient: 'prism',
    opacity: 0.9,
    presetId: DEFAULT_AUDIOMOTION_PRESET_ID,
};
