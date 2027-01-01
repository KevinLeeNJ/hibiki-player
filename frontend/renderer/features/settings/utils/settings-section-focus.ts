const sectionFocusListeners = new Set<(sectionId: string) => void>();
let pendingSettingsSectionId: null | string = null;

export const consumePendingSettingsSectionId = (sectionId: string): boolean => {
    if (pendingSettingsSectionId === sectionId) {
        pendingSettingsSectionId = null;
        return true;
    }
    return false;
};

export const focusSettingsSection = (sectionId: string): void => {
    pendingSettingsSectionId = sectionId;
    for (const listener of sectionFocusListeners) {
        listener(sectionId);
    }
};

export const subscribeSettingsSectionFocus = (
    listener: (sectionId: string) => void,
): (() => void) => {
    sectionFocusListeners.add(listener);
    return () => {
        sectionFocusListeners.delete(listener);
    };
};
