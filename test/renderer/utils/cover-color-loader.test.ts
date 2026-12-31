import { afterEach, expect, it, vi } from 'vitest';

import { requestCoverColor } from '/@/renderer/utils/cover-color-loader';

afterEach(() => vi.unstubAllGlobals());

it('shares one worker, matches simultaneous cover requests and recovers if it fails', async () => {
    const worker = {
        onerror: vi.fn(),
        onmessage: vi.fn(),
        postMessage: vi.fn(),
        terminate: vi.fn(),
    };
    const create = vi.fn(function () {
        return worker;
    });
    vi.stubGlobal('Worker', create);
    const red = new Uint8ClampedArray([255, 0, 0, 255]);
    const blue = new Uint8ClampedArray([0, 0, 255, 255]);
    const first = requestCoverColor(red);
    const second = requestCoverColor(blue);
    expect(create).toHaveBeenCalledTimes(1);
    expect(worker.postMessage.mock.calls).toEqual([[red], [blue]]);
    worker.onmessage({ data: { hex: '#ff0000' } });
    worker.onmessage({ data: { hex: '#0000ff' } });
    await expect(first).resolves.toEqual({ hex: '#ff0000' });
    await expect(second).resolves.toEqual({ hex: '#0000ff' });

    const interrupted = requestCoverColor(blue);
    worker.onerror();
    await expect(interrupted).resolves.toMatchObject({ hex: '#0000ff' });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
});
