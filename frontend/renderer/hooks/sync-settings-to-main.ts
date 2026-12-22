export interface SettingsSyncDifference {
    mainStoreKey: string;
    mainValue: unknown;
    rendererValue: unknown;
    requiresRestart: boolean;
}

export interface SettingsSyncMapping {
    mainStoreKey: string;
    rendererValue: SyncSettingValue;
    requiresRestart: boolean;
}

export type SyncSettingValue =
    boolean | null | Record<string, unknown> | string | string[] | undefined;

export async function syncRendererSettingsToMain(
    localSettings: {
        get: (key: string) => Promise<unknown>;
        set: (
            key: string,
            value: boolean | Record<string, unknown> | string | string[] | undefined,
        ) => void;
    },
    mappings: SettingsSyncMapping[],
    onDifference?: (diff: SettingsSyncDifference) => void,
): Promise<{ hasDifferences: boolean; requiresRestart: boolean }> {
    let hasDifferences = false;
    let requiresRestart = false;

    for (const mapping of mappings) {
        const mainValue = await localSettings.get(mapping.mainStoreKey);
        const rendererValue = mapping.rendererValue;

        const mainValueNormalized = mainValue === undefined ? null : mainValue;
        const rendererValueNormalized = rendererValue === undefined ? null : rendererValue;

        if (JSON.stringify(mainValueNormalized) !== JSON.stringify(rendererValueNormalized)) {
            hasDifferences = true;
            if (mapping.requiresRestart) {
                requiresRestart = true;
            }
            onDifference?.({
                mainStoreKey: mapping.mainStoreKey,
                mainValue: mainValueNormalized,
                rendererValue: rendererValueNormalized,
                requiresRestart: mapping.requiresRestart,
            });
            localSettings.set(
                mapping.mainStoreKey,
                rendererValue === null ? undefined : rendererValue,
            );
        }
    }

    return { hasDifferences, requiresRestart };
}
