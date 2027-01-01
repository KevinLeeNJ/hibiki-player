export type DesktopPlatformName = 'linux' | 'macos' | 'web' | 'windows';
export interface PlatformWindowBarProps {
    controls: {
        handleClose: () => void;
        handleMaximize: () => void;
        handleMinimize: () => void;
    };
    title: string;
}

export type WebviewEngineName = 'browser' | 'chromium' | 'webkit';
