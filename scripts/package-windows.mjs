import { Arch, build, Platform } from 'electron-builder';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('..', import.meta.url));
const architectures = {
    arm64: { builder: Arch.arm64, directory: 'win-arm64-unpacked' },
    x64: { builder: Arch.x64, directory: 'win-unpacked' },
};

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

async function packageWindows(arch) {
    const target = architectures[arch];
    if (!target) {
        throw new Error(`Unsupported Windows architecture: ${arch}`);
    }
    // Fail before the slow application build when the installer cannot be compiled.
    const compiler = findCompiler();
    const { version } = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
    const output = join(project, 'dist', 'windows');
    try {
        await build({
            config: 'electron-builder-windows.yml',
            projectDir: project,
            publish: 'never',
            targets: Platform.WINDOWS.createTarget('dir', target.builder),
        });

        execFileSync(
            compiler,
            [
                '/Qp',
                `/DAppVersion=${version}`,
                // Windows file versions are numeric, so a prerelease suffix is left out.
                `/DFileVersion=${version.split('-')[0]}`,
                `/DArch=${arch}`,
                `/DSourceDir=${join(output, target.directory)}`,
                `/DOutputDir=${output}`,
                join(project, 'installer', 'hibiki.iss'),
            ],
            { stdio: 'inherit' },
        );
    } finally {
        for (const entry of [
            target.directory,
            '.icon-ico',
            'builder-debug.yml',
            'builder-effective-config.yaml',
        ]) {
            rmSync(join(output, entry), { force: true, recursive: true });
        }
    }
}

await packageWindows(process.argv[2] ?? 'x64');
