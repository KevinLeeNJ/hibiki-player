import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('..', import.meta.url));
const architectures = {
    arm64: { directory: 'win-arm64-unpacked', triple: 'aarch64-pc-windows-msvc' },
    x64: { directory: 'win-x64-unpacked', triple: 'x86_64-pc-windows-msvc' },
};

const REMOTE_ASSETS = [
    'index.html',
    'remote.js',
    'remote.css',
    'worker.js',
    'favicon.ico',
    'manifest.json',
];

const ICON_ASSETS = ['icon.ico', 'icon.png'];

/* eslint-disable @typescript-eslint/explicit-function-return-type */
function findCompiler() {
    const candidates = process.env.INNO_SETUP_COMPILER
        ? [process.env.INNO_SETUP_COMPILER]
        : [
              [process.env.LOCALAPPDATA, 'Programs'],
              [process.env['ProgramFiles(x86)']],
              [process.env.ProgramFiles],
          ]
              .filter(([root]) => root)
              .map((parts) => join(...parts, 'Inno Setup 6', 'ISCC.exe'));
    const compiler = candidates.find((path) => existsSync(path));
    if (!compiler) {
        throw new Error('Install Inno Setup 6 or set INNO_SETUP_COMPILER to ISCC.exe');
    }
    return compiler;
}

function packageWindows(arch) {
    const target = architectures[arch];
    if (!target) {
        throw new Error(`Unsupported Windows architecture: ${arch}`);
    }
    const compiler = findCompiler();
    const { version } = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
    const output = join(project, 'dist', 'windows');
    const stageDir = join(output, target.directory);
    mkdirSync(output, { recursive: true });

    try {
        const binaryPath = resolveOrBuildBinary(arch, target.triple);
        stageFiles(stageDir, binaryPath);

        execFileSync(
            compiler,
            [
                '/Qp',
                `/DAppVersion=${version}`,
                `/DFileVersion=${version.split('-')[0]}`,
                `/DArch=${arch}`,
                `/DSourceDir=${stageDir}`,
                `/DOutputDir=${output}`,
                join(project, 'installer', 'hibiki.iss'),
            ],
            { stdio: 'inherit' },
        );
    } finally {
        rmSync(stageDir, { force: true, recursive: true });
    }
}

function resolveOrBuildBinary(arch, triple) {
    const hostArch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const isNative = arch === hostArch;
    const targetBinary = isNative
        ? join(project, 'target', 'release', 'hibiki.exe')
        : join(project, 'target', triple, 'release', 'hibiki.exe');

    if (!process.argv.includes('--skip-build') || !existsSync(targetBinary)) {
        const cargoArgs = ['build', '--locked', '--release', '--package', 'hibiki'];
        if (!isNative) {
            cargoArgs.push('--target', triple);
        }
        execFileSync('cargo', cargoArgs, { cwd: project, stdio: 'inherit' });
    }

    if (!existsSync(targetBinary)) {
        throw new Error(`Built Tauri executable not found at ${targetBinary}`);
    }
    return targetBinary;
}

function stageFiles(stageDir, binaryPath) {
    rmSync(stageDir, { force: true, recursive: true });
    mkdirSync(join(stageDir, 'remote'), { recursive: true });
    mkdirSync(join(stageDir, 'assets', 'icons'), { recursive: true });

    copyFileSync(binaryPath, join(stageDir, 'Hibiki.exe'));

    const remoteOut = join(project, 'out', 'remote');
    for (const file of REMOTE_ASSETS) {
        const src = join(remoteOut, file);
        if (!existsSync(src)) {
            throw new Error(`Missing remote asset ${src}. Run pnpm run build:remote first.`);
        }
        copyFileSync(src, join(stageDir, 'remote', file));
    }

    const iconsDir = join(project, 'assets', 'icons');
    for (const file of ICON_ASSETS) {
        copyFileSync(join(iconsDir, file), join(stageDir, 'assets', 'icons', file));
    }
}

packageWindows(
    process.argv.find(
        (arg) => !arg.startsWith('-') && arg !== process.argv[0] && arg !== process.argv[1],
    ) ?? 'x64',
);
