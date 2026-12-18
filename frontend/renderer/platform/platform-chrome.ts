import {
    getNativeWindowBarStyle,
    getPlatformName,
    getWebviewEngine,
    usesCustomWindowControls,
    usesNativeTrafficLights,
} from '/@/platform-target';

export type { DesktopPlatformName, WebviewEngineName } from '/@/renderer/platform/targets/types';

export {
    getNativeWindowBarStyle,
    getPlatformName,
    getWebviewEngine,
    usesCustomWindowControls,
    usesNativeTrafficLights,
};

export function applyPlatformDocumentAttributes(
    doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): void {
    const root = doc?.documentElement;
    if (!root) {
        return;
    }
    root.dataset.platform = getPlatformName();
    root.dataset.webviewEngine = getWebviewEngine();
}
