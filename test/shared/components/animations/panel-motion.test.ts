import { describe, expect, it } from 'vitest';

import {
    LIQUID_DRAWER_TRANSITION_PROPS,
    LIQUID_EASE,
    LIQUID_EASE_CSS,
    LIQUID_MODAL_TRANSITION_PROPS,
    LIQUID_OVERLAY_TRANSITION_PROPS,
    LIQUID_PANEL_ENTER,
    LIQUID_PANEL_EXIT,
} from '/@/shared/components/animations/animation-props';

describe('panel and overlay motion presets', () => {
    it('shares LIQUID_EASE with crisp asymmetric enter and exit durations', () => {
        expect(LIQUID_PANEL_ENTER.ease).toEqual(LIQUID_EASE);
        expect(LIQUID_PANEL_EXIT.ease).toEqual(LIQUID_EASE);
        expect(LIQUID_PANEL_EXIT.duration).toBeLessThan(LIQUID_PANEL_ENTER.duration);

        expect(LIQUID_MODAL_TRANSITION_PROPS.timingFunction).toBe(LIQUID_EASE_CSS);
        expect(LIQUID_MODAL_TRANSITION_PROPS.exitDuration).toBeLessThan(
            LIQUID_MODAL_TRANSITION_PROPS.duration,
        );

        expect(LIQUID_DRAWER_TRANSITION_PROPS.timingFunction).toBe(LIQUID_EASE_CSS);
        expect(LIQUID_DRAWER_TRANSITION_PROPS.exitDuration).toBeLessThan(
            LIQUID_DRAWER_TRANSITION_PROPS.duration,
        );

        expect(LIQUID_OVERLAY_TRANSITION_PROPS.timingFunction).toBe(LIQUID_EASE_CSS);
        expect(LIQUID_OVERLAY_TRANSITION_PROPS.exitDuration).toBeLessThan(
            LIQUID_OVERLAY_TRANSITION_PROPS.duration,
        );
    });
});
