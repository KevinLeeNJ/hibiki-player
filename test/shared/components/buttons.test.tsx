// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';

beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    }));
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

it('keeps compact tooltip icons keyboard accessible and stops clicks at the icon', () => {
    const parent = vi.fn();
    const onClick = vi.fn();
    const ref = createRef<HTMLButtonElement>();
    render(
        <MantineProvider>
            <div onClick={parent}>
                <ActionIcon
                    icon="mediaPlay"
                    onClick={onClick}
                    ref={ref}
                    size="compact-xs"
                    stopsPropagation
                    tooltip={{ label: '播放' }}
                    variant="subtle"
                />
                <ActionIcon aria-label="More" tooltip={{ label: 'Open menu' }}>
                    More actions
                </ActionIcon>
            </div>
        </MantineProvider>,
    );
    const play = screen.getByRole('button', { name: '播放' });
    expect(ref.current).toBe(play);
    expect(play.querySelector('svg')).toBeTruthy();
    expect(play.dataset.size).toBe('compact-xs');
    expect(play.dataset.variant).toBe('subtle');
    play.focus();
    expect(document.activeElement).toBe(play);
    fireEvent.click(play);
    expect(onClick).toHaveBeenCalledOnce();
    expect(parent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(parent).toHaveBeenCalledOnce();
});

it.each([undefined, { label: 'Save changes' }])(
    'preserves disabled and loading states with tooltip %o',
    (tooltip) => {
        const onClick = vi.fn();
        render(
            <MantineProvider>
                <Button disabled onClick={onClick} tooltip={tooltip} variant="state-error">
                    Delete
                </Button>
                <Button loading onClick={onClick} tooltip={tooltip} variant="filled">
                    Save
                </Button>
            </MantineProvider>,
        );
        const save = screen.getByRole('button', { name: 'Save' });
        expect(save.dataset.loading).toBe('true');
        fireEvent.click(save);
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        expect(onClick).not.toHaveBeenCalled();
    },
);
