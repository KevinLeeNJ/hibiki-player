// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import { useInViewport } from '/@/shared/hooks/use-in-viewport';

afterEach(() => {
    cleanup();
});

describe('useInViewport singleton observer', () => {
    it('shares a single IntersectionObserver across many mounted hook instances', () => {
        let constructCount = 0;
        let lastCallback: IntersectionObserverCallback | null = null;
        const observed = new Set<Element>();
        const original = globalThis.IntersectionObserver;

        globalThis.IntersectionObserver = class {
            constructor(cb: IntersectionObserverCallback) {
                constructCount += 1;
                lastCallback = cb;
            }
            disconnect() {
                observed.clear();
            }
            observe(el: Element) {
                observed.add(el);
            }
            takeRecords() {
                return [];
            }
            unobserve(el: Element) {
                observed.delete(el);
            }
        } as unknown as typeof IntersectionObserver;

        const Probe = ({ id }: { id: number }) => {
            const { inViewport, ref } = useInViewport<HTMLDivElement>();
            return <div data-testid={`probe-${id}`} data-visible={String(inViewport)} ref={ref} />;
        };

        const { container, unmount } = render(
            <>
                {Array.from({ length: 10 }, (_, idx) => (
                    <Probe id={idx} key={idx} />
                ))}
            </>,
        );

        expect(constructCount).toBe(1);
        expect(observed.size).toBe(10);

        const target = container.querySelector('[data-testid="probe-3"]')!;
        act(() => {
            lastCallback?.(
                [{ isIntersecting: true, target } as IntersectionObserverEntry],
                {} as IntersectionObserver,
            );
        });
        expect(target.getAttribute('data-visible')).toBe('true');

        unmount();
        expect(observed.size).toBe(0);
        globalThis.IntersectionObserver = original;
    });
});
