import { Platform } from '/@/shared/types/types';

export const PlatformWindowBar = () => null;
export const PlatformWindowControls = () => null;

export const getNativeWindowBarStyle = (): Platform => Platform.WEB;
export const getPlatformName = () => 'web' as const;
export const getWebviewEngine = () => 'browser' as const;
export const usesCustomWindowControls = (): boolean => false;
export const usesNativeTrafficLights = (): boolean => false;
