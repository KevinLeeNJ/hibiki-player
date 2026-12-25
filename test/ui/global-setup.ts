import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

interface MockSubsonicHandle {
    close: () => Promise<void>;
    url: string;
}

async function loadStartMockSubsonicServer(): Promise<
    (options?: { host?: string; port?: number; stress?: boolean }) => Promise<MockSubsonicHandle>
> {
    const modulePath = path.resolve(process.cwd(), 'scripts', 'parity', 'mock-subsonic-server.mjs');
    const mod = (await import(pathToFileURL(modulePath).href)) as {
        startMockSubsonicServer: (options?: {
            host?: string;
            port?: number;
            stress?: boolean;
        }) => Promise<MockSubsonicHandle>;
    };
    return mod.startMockSubsonicServer;
}

const MIME_TYPES: Record<string, string> = {
    '.css': 'text/css; charset=utf-8',
    '.gz': 'application/gzip',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
};

export default async function globalSetup() {
    const cwd = process.cwd();
    const outRendererDir = path.join(cwd, 'out', 'renderer');
    const indexFile = path.join(outRendererDir, 'index.html');

    if (!fs.existsSync(indexFile)) {
        throw new Error(
            `Missing renderer build at ${indexFile}. Run "corepack pnpm run build" first.`,
        );
    }

    const startMockSubsonicServer = await loadStartMockSubsonicServer();
    const [staticServer, mockServer] = await Promise.all([
        startStaticServer(outRendererDir),
        startMockSubsonicServer({ host: '127.0.0.1', port: 0, stress: true }),
    ]);

    const runtimeDir = path.join(cwd, 'tmp', 'playwright');
    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.writeFileSync(
        path.join(runtimeDir, 'runtime.json'),
        JSON.stringify({ appUrl: staticServer.url, mockUrl: mockServer.url }, null, 2),
        'utf8',
    );

    return async () => {
        await Promise.all([staticServer.close(), mockServer.close()]);
    };
}

function startStaticServer(rootDir: string): Promise<{
    close: () => Promise<void>;
    url: string;
}> {
    const indexHtml = path.join(rootDir, 'index.html');
    const server = http.createServer((req, res) => {
        const rawPath = (req.url || '/').split('?')[0];
        const safeRelative = path
            .normalize(decodeURIComponent(rawPath))
            .replace(/^(\.\.[/\\])+/, '');
        let filePath = path.join(rootDir, safeRelative === '/' ? 'index.html' : safeRelative);

        if (!filePath.startsWith(rootDir)) {
            res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Forbidden');
            return;
        }

        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
            const reqExt = path.extname(safeRelative);
            if (reqExt && reqExt !== '.html') {
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end(`Not found: ${safeRelative}`);
                return;
            }
            filePath = indexHtml;
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
        const data = fs.readFileSync(filePath);
        res.writeHead(200, {
            'Content-Length': data.length,
            'Content-Type': contentType,
        });
        res.end(data);
    });

    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            const port = typeof addr === 'object' && addr ? addr.port : 0;
            resolve({
                close: () =>
                    new Promise((done) => {
                        server.closeAllConnections?.();
                        server.close(() => done());
                    }),
                url: `http://127.0.0.1:${port}`,
            });
        });
    });
}
