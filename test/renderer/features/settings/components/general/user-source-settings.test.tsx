// @vitest-environment jsdom
import type {
    UserSourceBridge,
    UserSourceRecord,
    UserSourceStatus,
} from '/@/shared/backend/streaming';

import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { UserSourceSettings } from '/@/renderer/features/settings/components/general/user-source-settings';

(globalThis as { React?: typeof React }).React = React;

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, args?: { platforms: string }) => args?.platforms ?? key.split('.').pop(),
    }),
}));

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

function createBridge() {
    const record: UserSourceRecord = {
        active: false,
        author: 'Author',
        contentHash: 'hash',
        createdAt: 0,
        description: '',
        homepage: '',
        id: 'A',
        name: 'Test',
        updatedAt: 0,
        version: '1',
    };
    const status = (): UserSourceStatus => ({
        activeId: record.active ? record.id : null,
        error: null,
        initialized: record.active,
        name: record.name,
        sources: { bili: ['standard'], kg: [], wy: ['128k'] },
        version: record.version,
    });
    const api = {
        activate: vi.fn(async (id: null | string) => {
            record.active = id === record.id;
            return status();
        }),
        delete: vi.fn(async () => true),
        importScript: vi.fn(async () => record),
        list: vi.fn(async () => [{ ...record }]),
        status: vi.fn(async () => status()),
    } satisfies UserSourceBridge;
    return api;
}

function setup() {
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
    }));
    const api = createBridge();
    const client = new QueryClient();
    const { container } = render(
        <QueryClientProvider client={client}>
            <MantineProvider env="test">
                <UserSourceSettings api={api} />
            </MantineProvider>
        </QueryClientProvider>,
    );
    const upload = (name: string) =>
        fireEvent.change(container.querySelector('input[type=file]')!, {
            target: { files: [{ name, size: 6, text: async () => 'script' }] },
        });
    return { api, upload };
}

describe('UserSourceSettings', () => {
    it('imports a local script, reporting invalid files and bridge failures', async () => {
        const { api, upload } = setup();
        upload('source.txt');
        expect((await screen.findByRole('alert')).textContent).toBe('invalidFile');
        expect(api.importScript).not.toHaveBeenCalled();
        api.importScript.mockRejectedValueOnce('Script failed');
        upload('source.js');
        await screen.findByText('Script failed');
        expect(api.importScript).toHaveBeenCalledWith('script', true);
    });

    it('refreshes supported platforms on activation and deactivation, and confirms removal', async () => {
        const { api } = setup();
        fireEvent.click(await screen.findByText('activate'));
        await screen.findByText('wy');
        expect(api.activate).toHaveBeenCalledWith('A');
        fireEvent.click(await screen.findByText('disable'));
        await screen.findByText('activate');
        expect(api.activate).toHaveBeenCalledWith(null);
        fireEvent.click(screen.getByText('delete'));
        expect(api.delete).not.toHaveBeenCalled();
        api.list.mockResolvedValue([]);
        fireEvent.click(screen.getByText('confirmDelete'));
        await waitFor(() => expect(screen.queryByText('Test 1')).toBeNull());
        expect(api.delete).toHaveBeenCalledWith('A');
    });
});
