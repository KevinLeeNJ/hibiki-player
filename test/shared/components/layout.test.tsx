// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { Center } from '/@/shared/components/center/center';
import { Flex } from '/@/shared/components/flex/flex';
import { Grid } from '/@/shared/components/grid/grid';
import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

it('forwards layout refs, classes and events through grid columns', () => {
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    }));
    const refs = Array.from({ length: 4 }, () => createRef<HTMLDivElement>());
    const onClick = vi.fn();
    render(
        <MantineProvider>
            <Grid classNames={{ root: 'test-grid' }}>
                <Grid.Col span={6}>
                    <Flex ref={refs[0]} style={{ minWidth: 0 }}>
                        <Stack ref={refs[1]}>
                            <Group ref={refs[2]}>
                                <Center onClick={onClick} ref={refs[3]}>
                                    中英文标题
                                </Center>
                            </Group>
                        </Stack>
                    </Flex>
                </Grid.Col>
            </Grid>
        </MantineProvider>,
    );
    const title = screen.getByText('中英文标题');
    expect(title.closest('.test-grid')).toBeTruthy();
    expect(refs[0].current?.style.minWidth).toBe('0px');
    for (const ref of refs) expect(ref.current?.contains(title)).toBe(true);
    fireEvent.click(title);
    expect(onClick).toHaveBeenCalledOnce();
});
