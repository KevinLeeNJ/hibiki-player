import type { ReactNode } from 'react';

import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Slider } from '/@/shared/components/slider/slider';
import { Text } from '/@/shared/components/text/text';

interface ParameterProps {
    children?: ReactNode;
    label?: (value: number) => string;
    max: number;
    min: number;
    onChange: (value: number) => void;
    onCommit: (value: number) => void;
    step: number;
    unit: string;
    value: number;
}

export function EffectParameter({
    children,
    label,
    onChange,
    onCommit,
    unit,
    ...range
}: ParameterProps) {
    return (
        <Group align="center" gap="xs">
            <Slider
                {...range}
                label={label ?? ((v) => `${v}${unit}`)}
                onChange={onChange}
                onChangeEnd={onCommit}
                w={200}
            />
            <NumberInput
                {...range}
                hideControls
                onBlur={(e) => {
                    const value = parseFloat(e.currentTarget.value);
                    if (!Number.isNaN(value))
                        onCommit(Math.max(range.min, Math.min(range.max, value)));
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                }}
                rightSection={
                    <Text isMuted size="xs">
                        {unit}
                    </Text>
                }
                size="sm"
                w={80}
            />
            {children}
        </Group>
    );
}
