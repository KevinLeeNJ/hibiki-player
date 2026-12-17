import { describe, expect, it } from 'vitest';

import { APP_DISPLAY_NAME, APP_NAME } from '/@/shared/constants/app-identity';

describe('app-identity', () => {
    it('displays Hibiki without the kanji prefix in text titles', () => {
        expect(APP_NAME).toBe('Hibiki');
        expect(APP_DISPLAY_NAME).toBe('Hibiki');
    });
});
