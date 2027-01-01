import { PlatformWindowBar } from './window-bar';
import { PlatformWindowControls } from './window-controls';

import { Platform } from '/@/shared/types/types';

export { PlatformWindowBar, PlatformWindowControls };

export const getNativeWindowBarStyle = (): Platform => Platform.WINDOWS;
export const getPlatformName = () => 'windows' as const;
export const getWebviewEngine = () => 'chromium' as const;
export const usesCustomWindowControls = (): boolean => true;
export const usesNativeTrafficLights = (): boolean => false;
