import type { Page } from '@playwright/test';

export interface GeometryReport {
    label: string;
    violations: GeometryViolation[];
}

export interface GeometryViolation {
    detail: string;
    kind:
        | 'broken-image'
        | 'button-clip'
        | 'button-overlap'
        | 'button-tiny'
        | 'overflow-x'
        | 'shell-overlap';
    selector: string;
}

export async function auditLayoutGeometry(page: Page, label: string): Promise<GeometryReport> {
    const violations = await page.evaluate((): GeometryViolation[] => {
        const results: GeometryViolation[] = [];
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const isVisible = (el: Element): el is HTMLElement => {
            if (!(el instanceof HTMLElement)) return false;
            const style = window.getComputedStyle(el);
            if (
                style.display === 'none' ||
                style.visibility === 'hidden' ||
                style.opacity === '0'
            ) {
                return false;
            }
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        };

        const describe = (el: Element) => {
            const id = el.id ? `#${el.id}` : '';
            const labelAttr = el.getAttribute('aria-label');
            const aria = labelAttr ? `[aria-label="${labelAttr}"]` : '';
            const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24);
            return `${el.tagName.toLowerCase()}${id}${aria}${text ? `("${text}")` : ''}`;
        };

        const rectsOverlap = (a: DOMRect, b: DOMRect, tol = 2) => {
            return (
                a.left < b.right - tol &&
                a.right > b.left + tol &&
                a.top < b.bottom - tol &&
                a.bottom > b.top + tol
            );
        };

        // 1. Horizontal overflow check
        const scrollWidth = document.documentElement.scrollWidth;
        if (scrollWidth > vw + 1) {
            results.push({
                detail: `document.scrollWidth=${scrollWidth} > viewportWidth=${vw}`,
                kind: 'overflow-x',
                selector: 'documentElement',
            });
        }

        // 2. Shell region geometry check
        const sidebar = document.getElementById('left-sidebar');
        const mainContent = document.getElementById('main-content');
        const mainBody = document.querySelector('[class*="mainContentBody"]');
        const playerBar = document.getElementById('player-bar');
        const fullscreenOpen = Boolean(document.querySelector('[data-state="open"]'));

        if (!fullscreenOpen && sidebar && mainBody && isVisible(sidebar) && isVisible(mainBody)) {
            const sRect = sidebar.getBoundingClientRect();
            const bRect = mainBody.getBoundingClientRect();
            if (sRect.right > bRect.left + 2) {
                results.push({
                    detail: `sidebar.right=${Math.round(sRect.right)} > mainBody.left=${Math.round(bRect.left)}`,
                    kind: 'shell-overlap',
                    selector: '#left-sidebar / mainContentBody',
                });
            }
        }

        if (
            !fullscreenOpen &&
            mainContent &&
            playerBar &&
            isVisible(mainContent) &&
            isVisible(playerBar)
        ) {
            const mRect = mainContent.getBoundingClientRect();
            const pRect = playerBar.getBoundingClientRect();
            if (mRect.bottom > pRect.top + 2) {
                results.push({
                    detail: `mainContent.bottom=${Math.round(mRect.bottom)} > playerBar.top=${Math.round(pRect.top)}`,
                    kind: 'shell-overlap',
                    selector: '#main-content / #player-bar',
                });
            }
        }

        // 3. Interactive button checks inside toolbars / chrome
        const groupSelectors = fullscreenOpen
            ? ['.full-screen-player-controls-container']
            : ['#global-search-container', '#player-bar'];

        for (const groupSelector of groupSelectors) {
            const group = document.querySelector(groupSelector);
            if (!group || !isVisible(group)) continue;

            const buttons = Array.from(group.querySelectorAll('button')).filter((btn) => {
                if (!isVisible(btn)) return false;
                if (btn.closest('[aria-hidden="true"]')) return false;
                return true;
            });

            for (const btn of buttons) {
                const rect = btn.getBoundingClientRect();
                if (rect.width < 16 || rect.height < 16) {
                    results.push({
                        detail: `size=${Math.round(rect.width)}x${Math.round(rect.height)}`,
                        kind: 'button-tiny',
                        selector: `${groupSelector} > ${describe(btn)}`,
                    });
                }
                if (
                    rect.left < -1 ||
                    rect.right > vw + 1 ||
                    rect.top < -1 ||
                    rect.bottom > vh + 1
                ) {
                    results.push({
                        detail: `rect=[${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.right)},${Math.round(rect.bottom)}] vs ${vw}x${vh}`,
                        kind: 'button-clip',
                        selector: `${groupSelector} > ${describe(btn)}`,
                    });
                }
            }

            for (let i = 0; i < buttons.length; i += 1) {
                const a = buttons[i];
                const aRect = a.getBoundingClientRect();
                for (let j = i + 1; j < buttons.length; j += 1) {
                    const b = buttons[j];
                    if (a.contains(b) || b.contains(a)) continue;
                    const bRect = b.getBoundingClientRect();
                    if (rectsOverlap(aRect, bRect, 3)) {
                        results.push({
                            detail: `${describe(a)} overlaps ${describe(b)}`,
                            kind: 'button-overlap',
                            selector: groupSelector,
                        });
                    }
                }
            }
        }

        // 4. Visible image integrity check
        const imgs = Array.from(document.querySelectorAll('img')).filter(isVisible);
        for (const img of imgs) {
            if (!img.complete || img.naturalWidth === 0) {
                results.push({
                    detail: `src=${img.currentSrc || img.src || '(empty)'} complete=${img.complete} naturalWidth=${img.naturalWidth}`,
                    kind: 'broken-image',
                    selector: describe(img),
                });
            }
        }

        return results;
    });

    return { label, violations };
}

export function formatGeometryReport(report: GeometryReport): string {
    return report.violations
        .map((v) => `[${report.label}] ${v.kind}: ${v.selector} — ${v.detail}`)
        .join('\n');
}
