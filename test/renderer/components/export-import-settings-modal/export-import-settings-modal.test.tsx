// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    migrateSettings: vi.fn((settings: Record<string, unknown>) => ({
        ...settings,
        migrated: true,
    })),
    parse: vi.fn((settings: Record<string, unknown>) => ({
        ...settings,
        sanitized: true,
    })),
    safeParse: vi.fn(() => ({ success: true })),
    setSettings: vi.fn(),
}));

vi.mock('i18next', () => ({
    default: { t: (key: string) => key },
    t: (key: string) => key,
}));
vi.mock('/@/renderer/components/settings-diff-visualiser/settings-diff-visualiser', () => ({
    DiffVisualiser: () => <div data-testid="diff-visualiser" />,
}));
vi.mock('/@/renderer/store', () => ({
    migrateSettings: mocks.migrateSettings,
    useSettingsForExport: () => ({ version: 38 }),
    useSettingsStore: {
        getState: () => ({ actions: {} }),
        persist: { getOptions: () => ({ version: 38 }) },
    },
    useSettingsStoreActions: () => ({ setSettings: mocks.setSettings }),
    ValidationSettingsStateSchema: {
        parse: mocks.parse,
        safeParse: mocks.safeParse,
    },
}));
vi.mock('/@/shared/components/button/button', () => ({
    Button: ({ children, onClick }: { children: ReactNode; onClick?: () => void }) => (
        <button onClick={onClick} type="button">
            {children}
        </button>
    ),
}));
vi.mock('/@/shared/components/drag-drop-zone/drag-drop-zone', () => ({
    DragDropZone: ({
        onItemSelected,
        validateItem,
    }: {
        onItemSelected: (contents: string) => void;
        validateItem: (contents: string) => { error?: string; isValid: boolean };
    }) => (
        <button
            onClick={() => {
                const payload = JSON.stringify({
                    css: { content: 'body{}', enabled: true },
                    version: 35,
                });
                if (validateItem(payload).isValid) {
                    onItemSelected(payload);
                }
            }}
            type="button"
        >
            drop-json
        </button>
    ),
}));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

import { ExportImportSettingsModal } from '/@/renderer/components/export-import-settings-modal/export-import-settings-modal';

describe('ExportImportSettingsModal', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(cleanup);

    it('runs migrateSettings and ValidationSettingsStateSchema.parse before applying imported settings', () => {
        render(<ExportImportSettingsModal />);

        fireEvent.click(screen.getByText('drop-json'));
        expect(mocks.migrateSettings).toHaveBeenCalledWith(
            { css: { content: 'body{}', enabled: true }, version: 35 },
            35,
        );
        expect(mocks.parse).toHaveBeenCalledWith(expect.objectContaining({ migrated: true }));

        fireEvent.click(screen.getByText('setting.exportImportSettings_importBtn'));
        expect(mocks.setSettings).toHaveBeenCalledWith(
            expect.objectContaining({ migrated: true, sanitized: true }),
        );
    });
});
