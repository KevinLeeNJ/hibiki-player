export function isExclusiveOutputSupported(): boolean {
    if (typeof window === 'undefined') {
        return (
            typeof process !== 'undefined' &&
            (process.platform === 'win32' || process.platform === 'darwin')
        );
    }
    return Boolean(window.api?.utils?.isWindows?.() || window.api?.utils?.isMacOS?.());
}
