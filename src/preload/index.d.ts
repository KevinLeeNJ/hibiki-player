import type { DesktopBridge } from '/@/shared/desktop-bridge';

declare global {
    interface Window {
        __TAURI_INTERNALS__?: unknown;
        api: DesktopBridge;
        LEGACY_AUTHENTICATION?: boolean;
        queryLocalFonts?: () => Promise<Font[]>;
        REMOTE_URL?: string;
        SERVER_LOCK?: boolean;
        SERVER_NAME?: string;
        SERVER_TYPE?: ServerType;
        SERVER_URL?: string;
    }
}
