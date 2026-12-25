import { expect, it } from 'vitest';

import { BoundedCache } from '/@/shared/utils/bounded-cache';

it('refreshes on get but preserves insertion order on peek', () => {
    const cache = new BoundedCache<number>(2);
    cache.set('a', 0);
    cache.set('b', 1);
    expect(cache.get('a')).toBe(0);
    expect(cache.peek('b')).toBe(1);
    cache.set('c', 2);
    expect(cache.peek('b')).toBeUndefined();
    expect(cache.peek('a')).toBe(0);
    cache.set('a', 3);
    cache.set('d', 4);
    expect(cache.peek('c')).toBeUndefined();
    expect(cache.peek('a')).toBe(3);
    cache.clear();
    expect(cache.peek('a')).toBeUndefined();
});
