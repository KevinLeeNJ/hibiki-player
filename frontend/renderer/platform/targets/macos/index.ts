import { PlatformWindowBar } from './window-bar';

import { Platform } from '/@/shared/types/types';

export { PlatformWindowBar };

export const PlatformWindowControls = () => null;

export const getNativeWindowBarStyle = (): Platform => Platform.MACOS;
export const getPlatformName = () => 'macos' as const;
export const getWebviewEngine = () => 'webkit' as const;
export const usesCustomWindowControls = (): boolean => false;
export const usesNativeTrafficLights = (): boolean => true;
