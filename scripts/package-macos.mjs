/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { execFileSync } from 'node:child_process';
import {
    chmodSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('..', import.meta.url));
const architectures = {
    arm64: { triple: 'aarch64-apple-darwin' },
    x64: { triple: 'x86_64-apple-darwin' },
};

const REMOTE_ASSETS = [
    'index.html',
    'remote.js',
    'remote.css',
    'worker.js',
    'favicon.ico',
    'manifest.json',
];

const ICON_ASSETS = ['icon.ico', 'icon.png', 'IconTemplate.png', 'IconTemplate@2x.png'];

function buildInfoPlist(tauriConf, version) {
    const productName = tauriConf.productName ?? 'Hibiki';
    const identifier = tauriConf.identifier ?? 'org.hibiki.player';
    const minSystem = tauriConf.bundle?.macOS?.minimumSystemVersion ?? '11.0';
    const shortVersion = version.split('-')[0];

    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>en</string>
    <key>CFBundleDisplayName</key>
    <string>${productName}</string>
    <key>CFBundleExecutable</key>
    <string>hibiki</string>
    <key>CFBundleIconFile</key>
    <string>icon.icns</string>
    <key>CFBundleIdentifier</key>
    <string>${identifier}</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>${productName}</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>${shortVersion}</string>
    <key>CFBundleVersion</key>
    <string>${version}</string>
    <key>LSApplicationCategoryType</key>
    <string>public.app-category.music</string>
    <key>LSMinimumSystemVersion</key>
    <string>${minSystem}</string>
    <key>NSHighResolutionCapable</key>
    <true/>
    <key>NSSupportsAutomaticGraphicsSwitching</key>
    <true/>
</dict>
</plist>
`;
}

function createDmg(appDir, dmgPath, volumeName) {
    const stageDir = join(project, 'dist', 'macos', '.dmg-stage');
    rmSync(stageDir, { force: true, recursive: true });
    rmSync(dmgPath, { force: true });
    mkdirSync(stageDir, { recursive: true });

    try {
        execFileSync('cp', ['-R', appDir, join(stageDir, 'Hibiki.app')], { stdio: 'inherit' });
        symlinkSync('/Applications', join(stageDir, 'Applications'));
        execFileSync(
            'hdiutil',
            [
                'create',
                '-volname',
                volumeName,
                '-srcfolder',
                stageDir,
                '-ov',
                '-format',
                'UDZO',
                dmgPath,
            ],
            { stdio: 'inherit' },
        );
    } finally {
        rmSync(stageDir, { force: true, recursive: true });
    }
}

function packageMacos(arch) {
    if (process.platform !== 'darwin') {
        throw new Error('package:mac must be executed on macOS');
    }
    const target = architectures[arch];
    if (!target) {
        throw new Error(`Unsupported macOS architecture: ${arch}`);
    }

    const { version } = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
    const tauriConf = JSON.parse(
        readFileSync(join(project, 'src-tauri', 'tauri.conf.json'), 'utf8'),
    );
    const outputDir = join(project, 'dist', 'macos', arch);
    const appDir = join(outputDir, `${tauriConf.productName ?? 'Hibiki'}.app`);
    const dmgPath = join(outputDir, `Hibiki_${version}_${arch}.dmg`);

    mkdirSync(outputDir, { recursive: true });
    const binaryPath = resolveOrBuildBinary(target.triple);
    stageAppBundle(appDir, binaryPath, tauriConf, version);
    signAndVerifyBundle(appDir);

    if (!process.argv.includes('--no-dmg')) {
        createDmg(appDir, dmgPath, tauriConf.productName ?? 'Hibiki');
    }
}

function resolveOrBuildBinary(triple) {
    const targetBinary = join(project, 'target', triple, 'release', 'hibiki');
    if (!process.argv.includes('--skip-build') || !existsSync(targetBinary)) {
        execFileSync(
            'cargo',
            ['build', '--locked', '--release', '--package', 'hibiki', '--target', triple],
            { cwd: project, stdio: 'inherit' },
        );
    }
    if (!existsSync(targetBinary)) {
        throw new Error(`Built Tauri binary not found at ${targetBinary}`);
    }
    return targetBinary;
}

function signAndVerifyBundle(appDir) {
    const identity = process.env.APPLE_SIGNING_IDENTITY || '-';
    execFileSync('codesign', ['--force', '--deep', '--sign', identity, appDir], {
        stdio: 'inherit',
    });
    execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appDir], {
        stdio: 'inherit',
    });
}

function stageAppBundle(appDir, binaryPath, tauriConf, version) {
    rmSync(appDir, { force: true, recursive: true });
    const macosDir = join(appDir, 'Contents', 'MacOS');
    const resourcesDir = join(appDir, 'Contents', 'Resources');
    mkdirSync(macosDir, { recursive: true });
    mkdirSync(join(resourcesDir, 'remote'), { recursive: true });
    mkdirSync(join(resourcesDir, 'assets', 'icons'), { recursive: true });

    const executablePath = join(macosDir, 'hibiki');
    copyFileSync(binaryPath, executablePath);
    chmodSync(executablePath, 0o755);

    writeFileSync(join(appDir, 'Contents', 'Info.plist'), buildInfoPlist(tauriConf, version));

    const iconsDir = join(project, 'assets', 'icons');
    const icnsPath = join(iconsDir, 'icon.icns');
    if (!existsSync(icnsPath)) {
        throw new Error(`Missing macOS app icon at ${icnsPath}`);
    }
    copyFileSync(icnsPath, join(resourcesDir, 'icon.icns'));

    for (const file of ICON_ASSETS) {
        copyFileSync(join(iconsDir, file), join(resourcesDir, 'assets', 'icons', file));
    }

    const remoteOut = join(project, 'out', 'remote');
    for (const file of REMOTE_ASSETS) {
        const src = join(remoteOut, file);
        if (!existsSync(src)) {
            throw new Error(`Missing remote asset ${src}. Run pnpm run build:remote first.`);
        }
        copyFileSync(src, join(resourcesDir, 'remote', file));
    }
}

packageMacos(
    process.argv.find(
        (arg) => !arg.startsWith('-') && arg !== process.argv[0] && arg !== process.argv[1],
    ) ?? (process.arch === 'arm64' ? 'arm64' : 'x64'),
);
