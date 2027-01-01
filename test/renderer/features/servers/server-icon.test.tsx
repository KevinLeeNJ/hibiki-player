// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';

import { SERVER_TYPES, ServerIcon } from '/@/renderer/features/servers/components/server-icon';
import { ServerType, toServerType } from '/@/shared/types/types';

it('renders a distinct theme-colored outline for every server type', () => {
    const types = Object.values(ServerType);
    const { container } = render(
        <>
            {types.map((type) => (
                <ServerIcon key={type} size={50} type={type} />
            ))}
        </>,
    );
    const icons = Array.from(container.querySelectorAll('svg'));
    expect(new Set(icons.map((icon) => icon.innerHTML)).size).toBe(types.length);
    for (const icon of icons) {
        expect(icon.getAttribute('aria-hidden')).toBe('true');
        expect(icon.getAttribute('stroke')).toBe('currentColor');
        expect(icon.getAttribute('fill')).toBe('none');
        expect(icon.getAttribute('width')).toBe('50');
    }
});

it('names the standalone login icon and accepts mixed-case server settings', () => {
    const type = toServerType('NaviDrome')!;
    const { getByRole } = render(<ServerIcon label={SERVER_TYPES[type].name} type={type} />);
    expect(getByRole('img', { name: 'Navidrome' })).toBeTruthy();
    expect(toServerType('unknown')).toBeNull();
});
