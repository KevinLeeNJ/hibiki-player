import type { CommandLine } from 'electron';

/**
 * Forces Chromium's ANGLE backend to Metal on macOS so GPU compositing runs
 * directly on Metal instead of falling back to an OpenGL compatibility layer.
 */
export function configureGpuCommandLine(
    commandLine: Pick<CommandLine, 'appendSwitch'>,
    platform: NodeJS.Platform,
    argv: readonly string[] = process.argv,
): void {
    if (platform !== 'darwin') {
        return;
    }

    if (!argv.some((arg) => arg.startsWith('--use-angle'))) {
        commandLine.appendSwitch('use-angle', 'metal');
    }

    if (!argv.some((arg) => arg.startsWith('--enable-features'))) {
        commandLine.appendSwitch(
            'enable-features',
            'CalculateNativeWinOcclusion,MacCoreAnimationRenderer',
        );
    }
}
