// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import { SettingsSection } from '/@/renderer/features/settings/components/settings-section';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';

vi.mock('/@/renderer/features/settings/components/settings-option', () => ({
    SettingsOptions: ({ title }: { title: string }) => <div>{title}</div>,
}));

vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('/@/shared/components/text-title/text-title', () => ({
    TextTitle: ({ children }: { children: React.ReactNode }) => <h4>{children}</h4>,
}));

const sampleOptions = [
    {
        control: <button type="button">Toggle</button>,
        description: 'Choose app language',
        title: 'Language',
    },
    {
        control: <button type="button">Toggle</button>,
        description: 'Audio output device',
        title: 'Audio Device',
    },
];

describe('SettingsSection search filtering', () => {
    beforeEach(() => {
        useSettingSearchStore.setState({ search: '' });
    });

    afterEach(() => {
        cleanup();
    });

    it('renders matching options and section title when search matches', () => {
        useSettingSearchStore.setState({ search: 'lang' });

        render(<SettingsSection options={sampleOptions} title="General" />);

        expect(screen.getByText('General')).toBeTruthy();
        expect(screen.getByText('Language')).toBeTruthy();
        expect(screen.queryByText('Audio Device')).toBeNull();
    });

    it('matches options by description text', () => {
        useSettingSearchStore.setState({ search: 'output device' });

        render(<SettingsSection options={sampleOptions} title="General" />);

        expect(screen.queryByText('Language')).toBeNull();
        expect(screen.getByText('Audio Device')).toBeTruthy();
    });

    it('renders all visible options when search matches the section title', () => {
        useSettingSearchStore.setState({ search: 'general' });

        render(<SettingsSection options={sampleOptions} title="General" />);

        expect(screen.getByText('Language')).toBeTruthy();
        expect(screen.getByText('Audio Device')).toBeTruthy();
    });

    it('renders nothing when search matches no options in the section', () => {
        useSettingSearchStore.setState({ search: 'nonexistent' });

        const { container } = render(
            <SettingsSection
                extra={<div>Extra block</div>}
                options={sampleOptions}
                title="Audio"
            />,
        );

        expect(container.firstChild).toBeNull();
    });

    it('renders extra block when showExtraWhenEmpty is true', () => {
        useSettingSearchStore.setState({ search: 'nonexistent' });

        render(
            <SettingsSection
                extra={<div>Matched hotkeys</div>}
                options={[]}
                showExtraWhenEmpty
                title="Hotkeys"
            />,
        );

        expect(screen.getByText('Hotkeys')).toBeTruthy();
        expect(screen.getByText('Matched hotkeys')).toBeTruthy();
    });
});
