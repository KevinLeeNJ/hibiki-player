import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { configureGpuCommandLine } from '/@/main/features/core/gpu-switches';

describe('configureGpuCommandLine', () => {
    it('enables Metal ANGLE backend and native occlusion features on macOS when not overridden', () => {
        const appendSwitch = vi.fn();
        configureGpuCommandLine({ appendSwitch }, 'darwin', ['electron']);
        expect(appendSwitch).toHaveBeenCalledWith('use-angle', 'metal');
        expect(appendSwitch).toHaveBeenCalledWith(
            'enable-features',
            'CalculateNativeWinOcclusion,MacCoreAnimationRenderer',
        );
    });

    it('respects explicit --use-angle and --enable-features overrides on macOS', () => {
        const appendSwitch = vi.fn();
        configureGpuCommandLine({ appendSwitch }, 'darwin', [
            'electron',
            '--use-angle=gl',
            '--enable-features=CustomFeature',
        ]);
        expect(appendSwitch).not.toHaveBeenCalled();
    });

    it('does not append macOS Metal or occlusion switches on Windows or Linux', () => {
        const appendSwitch = vi.fn();
        configureGpuCommandLine({ appendSwitch }, 'win32', ['electron']);
        configureGpuCommandLine({ appendSwitch }, 'linux', ['electron']);
        expect(appendSwitch).not.toHaveBeenCalled();
    });

    it('keeps main BrowserWindow opaque without vibrancy and enables backgroundThrottling for Rust playback', () => {
        const mainIndex = readFileSync(resolve(process.cwd(), 'frontend/main/index.ts'), 'utf8');
        expect(mainIndex).toContain('transparent: false');
        expect(mainIndex).not.toContain('transparent: true');
        expect(mainIndex).not.toContain('vibrancy:');
        expect(mainIndex).not.toContain('backgroundMaterial:');
        expect(mainIndex).toContain('backgroundThrottling: enableBackgroundThrottling');
    });
});
