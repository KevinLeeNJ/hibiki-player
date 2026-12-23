import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { SettingOption } from '../settings-section';

import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Select } from '/@/shared/components/select/select';
import { TextInput } from '/@/shared/components/text-input/text-input';

interface PresetConfig<T> {
    apply: (preset: T) => void;
    builtIn: Record<string, T>;
    effect: 'compressor' | 'equalizer';
    snapshot: () => T;
}

const storageKeys = {
    compressor: 'feishin_comp_custom_presets',
    equalizer: 'feishin_eq_custom_presets',
};

export function useAudioPresets<T>({
    apply,
    builtIn,
    effect,
    snapshot,
}: PresetConfig<T>): SettingOption[] {
    const { t } = useTranslation();
    const key = storageKeys[effect];
    const [custom, setCustom] = useState(() => readPresets<T>(key));
    const [name, setName] = useState('');
    const persist = (next: Record<string, T>) => {
        setCustom(next);
        localStorage.setItem(key, JSON.stringify(next));
    };
    const save = () => {
        const trimmed = name.trim();
        if (!trimmed) return;
        persist({ ...custom, [trimmed]: snapshot() });
        setName('');
    };
    const remove = (label: string) => {
        const next = { ...custom };
        delete next[label];
        persist(next);
    };

    return [
        {
            control: (
                <PresetPicker apply={apply} builtIn={builtIn} custom={custom} remove={remove} />
            ),
            description: t(`setting.${effect}Preset`, { context: 'description' }),
            title: t('setting.equalizerPreset'),
        },
        {
            control: <PresetName name={name} save={save} setName={setName} />,
            description: t(`setting.${effect}SavePreset`, { context: 'description' }),
            title: t('setting.equalizerSavePreset'),
        },
    ];
}

function choices(presets: object) {
    return Object.keys(presets).map((name) => ({ label: name, value: name }));
}

function PresetName({
    name,
    save,
    setName,
}: {
    name: string;
    save: () => void;
    setName: (value: string) => void;
}) {
    const { t } = useTranslation();
    return (
        <Group gap="xs">
            <TextInput
                onChange={(e) => setName(e.currentTarget.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') save();
                }}
                placeholder={t('setting.equalizerPresetNamePlaceholder')}
                value={name}
                w={180}
            />
            <Button disabled={!name.trim()} onClick={save} size="compact-md" variant="default">
                {t('common.save')}
            </Button>
        </Group>
    );
}

function PresetPicker<T>({
    apply,
    builtIn,
    custom,
    remove,
}: Pick<PresetConfig<T>, 'apply' | 'builtIn'> & {
    custom: Record<string, T>;
    remove: (key: string) => void;
}) {
    const { t } = useTranslation();
    const saved = choices(custom);
    const groups = [{ group: t('setting.equalizerPresetGroupBuiltIn'), items: choices(builtIn) }];
    if (saved.length) groups.push({ group: t('setting.equalizerPresetGroupCustom'), items: saved });
    const choose = (name: null | string) => {
        if (!name) return;
        const preset = custom[name] ?? builtIn[name];
        if (preset) apply(preset);
    };
    return (
        <Group gap="xs">
            <Select
                clearable
                data={groups}
                onChange={choose}
                placeholder={t('setting.equalizerPresetSelectPlaceholder')}
                searchable
                value={null}
                w={180}
            />
            {saved.length > 0 && (
                <Select
                    clearable
                    data={saved}
                    onChange={(name) => {
                        if (name) remove(name);
                    }}
                    placeholder={t('setting.equalizerPresetDeletePlaceholder')}
                    value={null}
                    w={160}
                />
            )}
        </Group>
    );
}

function readPresets<T>(key: string): Record<string, T> {
    try {
        return JSON.parse(localStorage.getItem(key) || '{}') ?? {};
    } catch (error) {
        console.warn('Cannot load audio presets', key, error);
        return {};
    }
}
