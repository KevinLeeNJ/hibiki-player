import { runVerifyE2e } from './verify-e2e.mjs';

if (process.platform !== 'darwin') {
    console.error('[macos-parity] verify-macos.mjs must be run on macOS');
    process.exit(1);
}

runVerifyE2e(process.argv.slice(2)).catch((err) => {
    console.error('[macos-parity] Fatal:', err);
    process.exit(1);
});
