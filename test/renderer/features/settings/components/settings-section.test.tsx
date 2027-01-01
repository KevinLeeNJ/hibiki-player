// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, render as renderComponent, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import cardStyles from '/@/renderer/features/settings/components/primitives/setting-card.module.css';
import rowStyles from '/@/renderer/features/settings/components/primitives/setting-row.module.css';
import { SettingsSection } from '/@/renderer/features/settings/components/settings-section';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';

const render = (element: React.ReactElement) =>
    renderComponent(
        <MantineProvider withCssVariables={false} withGlobalClasses={false}>
            {element}
        </MantineProvider>,
    );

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
        vi.stubGlobal('matchMedia', () => ({
            addEventListener: vi.fn(),
            matches: false,
            removeEventListener: vi.fn(),
        }));
        useSettingSearchStore.setState({ search: '' });
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it.each([
        'Use the selected device for exclusive audio output',
        '使用选定的设备进行独占音频输出',
    ])('keeps indented controls focusable inside the settings card for %s', (title) => {
        const option = { ...sampleOptions[0], indent: true, title };
        render(<SettingsSection options={[option]} sectionId="device" />);
        const control = screen.getByRole('button', { name: 'Toggle' });
        const card = control.closest('section');
        expect(card?.id).toBe('device');
        expect(card?.classList.contains(cardStyles.card)).toBe(true);
        expect(control.parentElement?.classList.contains(rowStyles.control)).toBe(true);
        const row = control.parentElement?.parentElement;
        expect(row?.classList.contains(rowStyles.rowIndented)).toBe(true);
        expect(row?.contains(screen.getByText(title))).toBe(true);
        control.focus();
        expect(document.activeElement).toBe(control);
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
