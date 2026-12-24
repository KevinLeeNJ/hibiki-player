// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    applyRegionPreset: vi.fn(),
    changeLanguage: vi.fn(),
    setOnboarding: vi.fn(),
    setSettings: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        i18n: { changeLanguage: state.changeLanguage, language: 'zh-Hans' },
        t: (k: string) => k,
    }),
}));
vi.mock('/@/i18n/i18n', () => ({
    languages: [
        { label: '简体中文', value: 'zh-Hans' },
        { label: 'English', value: 'en' },
    ],
}));
vi.mock('/@/renderer/store', () => ({
    useGeneralSettings: () => ({ language: 'zh-Hans' }),
    useSettingsStoreActions: () => ({
        applyRegionPreset: state.applyRegionPreset,
        setOnboarding: state.setOnboarding,
        setSettings: state.setSettings,
    }),
}));
vi.mock('/@/renderer/features/servers/components/add-server-form', () => ({
    AddServerForm: ({ onSuccess }: { onSuccess?: () => void }) => (
        <button data-testid="mock-add-server" onClick={() => onSuccess?.()} type="button">
            Add Server
        </button>
    ),
}));
vi.mock('/@/shared/components/badge/badge', () => ({
    Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock('/@/shared/components/button/button', () => ({
    Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
        <button onClick={onClick} type="button">
            {children}
        </button>
    ),
}));
vi.mock('/@/shared/components/icon/icon', () => ({ Icon: () => null }));
vi.mock('/@/shared/components/select/select', () => ({
    Select: ({ onChange, value }: { onChange?: (v: string) => void; value?: string }) => (
        <select
            data-testid="lang-select"
            onChange={(e) => onChange?.(e.currentTarget.value)}
            value={value}
        >
            <option value="zh-Hans">zh-Hans</option>
            <option value="en">en</option>
        </select>
    ),
}));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { OnboardingWizard } from '/@/renderer/features/onboarding/onboarding-wizard';

describe('OnboardingWizard', () => {
    beforeEach(() => {
        state.applyRegionPreset.mockReset();
        state.setOnboarding.mockReset();
    });

    afterEach(cleanup);

    it('applies chosen preset on step 1 and starts spotlight tour after adding a server', () => {
        render(<OnboardingWizard />);

        expect(screen.getByTestId('onboarding-wizard')).toBeTruthy();
        expect(screen.getByTestId('onboarding-local-ai-card')).toBeTruthy();
        expect(screen.getByText('onboarding.localAiTitle')).toBeTruthy();
        fireEvent.click(screen.getByText('setting.regionPreset.global'));
        fireEvent.click(screen.getByText('onboarding.nextToLibrary'));

        expect(state.applyRegionPreset).toHaveBeenCalledWith('global');
        expect(screen.getByTestId('mock-add-server')).toBeTruthy();

        fireEvent.click(screen.getByTestId('mock-add-server'));
        expect(state.setOnboarding).toHaveBeenCalledWith({
            completed: true,
            tourActive: true,
            tourCompleted: false,
            tourStep: 0,
        });
    });
});
