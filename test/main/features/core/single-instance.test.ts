import { expect, it, vi } from 'vitest';

import { keepPrimaryInstance } from '/@/main/features/core/single-instance';

it('exits a repeat launch before opening a window for the same profile', () => {
    const app = { on: vi.fn(), quit: vi.fn(), requestSingleInstanceLock: vi.fn(() => false) };
    expect(keepPrimaryInstance(app, vi.fn())).toBe(false);
    expect(app.quit).toHaveBeenCalledOnce();
    expect(app.on).not.toHaveBeenCalled();
});

it('hands repeat launches to the existing window', () => {
    const app = { on: vi.fn(), quit: vi.fn(), requestSingleInstanceLock: vi.fn(() => true) };
    const reveal = vi.fn();
    expect(keepPrimaryInstance(app, reveal)).toBe(true);
    expect(app.on).toHaveBeenCalledWith('second-instance', reveal);
    expect(app.quit).not.toHaveBeenCalled();
});
