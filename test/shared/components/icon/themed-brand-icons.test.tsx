// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
    BilibiliLogoIcon,
    KugouLogoIcon,
    KuwoLogoIcon,
    LastfmLogoIcon,
    ListenBrainzLogoIcon,
    MiguLogoIcon,
    MusicBrainzLogoIcon,
    NeteaseLogoIcon,
    QobuzLogoIcon,
    QqMusicLogoIcon,
    SpotifyLogoIcon,
} from '/@/shared/components/icon/themed-brand-icons';

const DOMESTIC_BRAND_ICONS = [
    ['NeteaseLogoIcon', NeteaseLogoIcon, 'NetEase Cloud Music'],
    ['QqMusicLogoIcon', QqMusicLogoIcon, 'QQ Music'],
    ['KuwoLogoIcon', KuwoLogoIcon, 'Kuwo Music'],
    ['KugouLogoIcon', KugouLogoIcon, 'Kugou Music'],
    ['MiguLogoIcon', MiguLogoIcon, 'Migu Music'],
    ['BilibiliLogoIcon', BilibiliLogoIcon, 'Bilibili'],
] as const;

const INTERNATIONAL_BRAND_ICONS = [
    ['SpotifyLogoIcon', SpotifyLogoIcon],
    ['LastfmLogoIcon', LastfmLogoIcon],
    ['MusicBrainzLogoIcon', MusicBrainzLogoIcon],
    ['ListenBrainzLogoIcon', ListenBrainzLogoIcon],
    ['QobuzLogoIcon', QobuzLogoIcon],
] as const;

describe('themed-brand-icons geometry and theming', () => {
    it('renders every domestic streaming icon on a 48x48 themed viewBox', () => {
        for (const [name, IconComponent, label] of DOMESTIC_BRAND_ICONS) {
            const { container, unmount } = render(<IconComponent size={18} />);
            const svg = container.querySelector('svg');
            expect(svg, `${name} should render an <svg>`).not.toBeNull();
            expect(svg?.getAttribute('viewBox'), `${name} viewBox`).toBe('0 0 48 48');
            expect(svg?.getAttribute('width'), `${name} width`).toBe('18');
            expect(svg?.getAttribute('height'), `${name} height`).toBe('18');
            expect(svg?.getAttribute('aria-label'), `${name} aria-label`).toBe(label);

            const themedNodes = container.querySelectorAll(
                '[class*="glyphFill"], [class*="glyphStroke"], [class*="glyph-fill"], [class*="glyph-stroke"]',
            );
            expect(themedNodes.length, `${name} should use themed glyph classes`).toBeGreaterThan(
                0,
            );
            unmount();
        }
    });

    it('keeps every international brand icon on the unified 24x24 stroke-based viewBox', () => {
        for (const [name, IconComponent] of INTERNATIONAL_BRAND_ICONS) {
            const { container, unmount } = render(<IconComponent size={18} />);
            const svg = container.querySelector('svg');
            expect(svg, `${name} should render an <svg>`).not.toBeNull();
            expect(svg?.getAttribute('viewBox'), `${name} viewBox`).toBe('0 0 24 24');
            expect(svg?.getAttribute('width'), `${name} width`).toBe('18');
            expect(svg?.getAttribute('height'), `${name} height`).toBe('18');

            const shapes = container.querySelectorAll('path, circle, rect');
            expect(shapes.length, `${name} should contain stroke shapes`).toBeGreaterThan(0);
            for (const shape of shapes) {
                expect(
                    Number(shape.getAttribute('stroke-width')),
                    `${name} stroke-width should be uniform thin line`,
                ).toBeGreaterThanOrEqual(1.5);
                expect(Number(shape.getAttribute('stroke-width'))).toBeLessThanOrEqual(2.0);
            }
            unmount();
        }
    });
});
