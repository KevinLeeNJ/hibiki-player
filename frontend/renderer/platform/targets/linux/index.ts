import { Platform } from '/@/shared/types/types';

export const PlatformWindowBar = () => null;
export const PlatformWindowControls = () => null;

export const getNativeWindowBarStyle = (): Platform => Platform.LINUX;
export const getPlatformName = () => 'linux' as const;
export const getWebviewEngine = () => 'webkit' as const;
export const usesCustomWindowControls = (): boolean => false;
export const usesNativeTrafficLights = (): boolean => false;
