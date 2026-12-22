import type { Platform } from '/@/shared/types/types';
import type { ComponentType } from 'react';

export type DesktopPlatformName = 'linux' | 'macos' | 'web' | 'windows';
export interface PlatformTargetModule {
    getNativeWindowBarStyle: () => Platform;
    getPlatformName: () => DesktopPlatformName;
    getWebviewEngine: () => WebviewEngineName;
    PlatformWindowBar: ComponentType<PlatformWindowBarProps>;
    PlatformWindowControls: ComponentType;
    usesCustomWindowControls: () => boolean;
    usesNativeTrafficLights: () => boolean;
}

export interface PlatformWindowBarProps {
    controls: {
        handleClose: () => void;
        handleMaximize: () => void;
        handleMinimize: () => void;
    };
    title: string;
}

export type WebviewEngineName = 'browser' | 'chromium' | 'webkit';
