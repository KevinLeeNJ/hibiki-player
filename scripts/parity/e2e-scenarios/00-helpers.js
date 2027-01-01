/* eslint-disable no-undef, @typescript-eslint/explicit-function-return-type */
// Shared DOM, timing, store, and probe helpers for the Hibiki in-app E2E driver.
// Concatenated inside the driver IIFE by verify-e2e.mjs with CONFIG & E2E injected.

(() => {
    const COORD = CONFIG.coordUrl;
    const MOCK_URL = CONFIG.mockUrl;
    const APP_VERSION = CONFIG.appVersion;
    const ONLY_SET = CONFIG.only && CONFIG.only.length > 0 ? new Set(CONFIG.only) : null;

    // Preserve WebGL drawing buffers so canvas.toDataURL() returns real rendered pixels.
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function patchedGetContext(type, attrs) {
        if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
            return origGetContext.call(this, type, {
                ...(attrs || {}),
                preserveDrawingBuffer: true,
            });
        }
        return origGetContext.call(this, type, attrs);
    };

    const post = async (endpoint, body) => {
        try {
            const res = await fetch(COORD + endpoint, {
                body: JSON.stringify(body ?? {}),
                headers: { 'Content-Type': 'application/json' },
                method: 'POST',
            });
            return await res.json().catch(() => ({}));
        } catch {
            return {};
        }
    };

    const getMockStats = async () => {
        try {
            const res = await fetch(`${MOCK_URL}/__mock_stats`);
            return await res.json();
        } catch {
            return { counts: {}, playlistCount: 0, recentCalls: [], savedQueueSongCount: 0 };
        }
    };

    const origConsoleError = console.error.bind(console);
    const shouldReportError = () => Number(sessionStorage.getItem('hibiki_e2e_stage') || '0') >= 1;
    console.error = (...args) => {
        origConsoleError(...args);
        if (!shouldReportError()) return;
        const msg = args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ');
        void post('/error', { kind: 'console', message: msg });
    };
    window.addEventListener('error', (e) => {
        if (!shouldReportError()) return;
        const msg = e.message || String(e.error);
        if (
            /ResizeObserver loop (limit exceeded|completed with undelivered notifications)/i.test(
                msg,
            )
        ) {
            return;
        }
        void post('/error', { kind: 'pageerror', message: msg });
    });
    window.addEventListener('unhandledrejection', (e) => {
        if (!shouldReportError()) return;
        void post('/error', { kind: 'rejection', message: String(e.reason) });
    });
    document.addEventListener('securitypolicyviolation', (e) => {
        if (!shouldReportError()) return;
        void post('/error', {
            blockedURI: e.blockedURI,
            kind: 'csp',
            violatedDirective: e.violatedDirective,
        });
    });

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    const waitFor = async (fn, timeoutMs = 15000, stepMs = 120) => {
        const end = Date.now() + timeoutMs;
        while (Date.now() < end) {
            try {
                const val = await fn();
                if (val) return val;
            } catch {
                // Retry until deadline
            }
            await sleep(stepMs);
        }
        return null;
    };

    const shouldRunStep = (key, required = false) => {
        if (required || !ONLY_SET) return true;
        return ONLY_SET.has(key);
    };

    const runStep = async (key, fn, { required = false } = {}) => {
        if (!shouldRunStep(key, required)) {
            return null;
        }
        const start = Date.now();
        try {
            const res = await fn();
            const durationMs = Date.now() - start;
            await post('/step', {
                detail: res?.detail ?? '',
                durationMs,
                key,
                passed: Boolean(res?.passed),
            });
            return res;
        } catch (error) {
            const durationMs = Date.now() - start;
            const msg = error instanceof Error ? error.message : String(error);
            await post('/step', {
                detail: `Exception: ${msg}`,
                durationMs,
                key,
                passed: false,
            });
            return { detail: msg, passed: false };
        }
    };

    const isHibikiCoverUrl = (src) =>
        typeof src === 'string' &&
        (src.startsWith('hibiki-cover://') || /^https?:\/\/hibiki-cover\.localhost\//.test(src));

    const isVisible = (el) => {
        if (!el || !el.isConnected) return false;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
            return false;
        }
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    };

    const setInputValue = (input, value) => {
        if (!input) return false;
        const proto =
            input instanceof HTMLTextAreaElement
                ? HTMLTextAreaElement.prototype
                : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(input, value);
        else input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
    };

    const pressKey = (key, code = key, mods = {}) => {
        const target =
            document.activeElement && document.activeElement !== document.body
                ? document.activeElement
                : document.body || document.documentElement;
        const opts = { bubbles: true, cancelable: true, code, key, ...mods };
        target.dispatchEvent(new KeyboardEvent('keydown', opts));
        target.dispatchEvent(new KeyboardEvent('keyup', opts));
    };

    const clickEl = (el) => {
        if (!el) return false;
        el.scrollIntoView?.({ block: 'center', inline: 'nearest' });
        const rect = el.getBoundingClientRect();
        const clientX = rect.left + rect.width / 2;
        const clientY = rect.top + rect.height / 2;
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
            el.dispatchEvent(
                new MouseEvent(type, {
                    bubbles: true,
                    button: 0,
                    cancelable: true,
                    clientX,
                    clientY,
                    detail: 1,
                }),
            );
        }
        return true;
    };

    const hoverEl = (el) => {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        const clientX = rect.left + rect.width / 2;
        const clientY = rect.top + rect.height / 2;
        for (const type of [
            'pointerover',
            'pointerenter',
            'mouseover',
            'mouseenter',
            'pointermove',
            'mousemove',
        ]) {
            el.dispatchEvent(
                new MouseEvent(type, {
                    bubbles: type !== 'mouseenter' && type !== 'pointerenter',
                    cancelable: true,
                    clientX,
                    clientY,
                }),
            );
        }
        return true;
    };

    const openAppMenu = async () => {
        const trigger =
            document.querySelector('#global-search-container button[aria-haspopup="menu"]') ||
            Array.from(document.querySelectorAll('#global-search-container button')).find((b) =>
                isVisible(b),
            );
        if (!trigger) return null;
        trigger.click();
        return await waitFor(
            () => document.querySelector('.mantine-Menu-dropdown, [role="menu"]'),
            2500,
            60,
        );
    };

    const dblClickEl = (el) => {
        if (!el) return false;
        el.scrollIntoView?.({ block: 'center', inline: 'nearest' });
        const rect = el.getBoundingClientRect();
        const clientX = rect.left + rect.width / 2;
        const clientY = rect.top + rect.height / 2;
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
            el.dispatchEvent(
                new MouseEvent(type, {
                    bubbles: true,
                    button: 0,
                    cancelable: true,
                    clientX,
                    clientY,
                    detail: 1,
                }),
            );
        }
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
            el.dispatchEvent(
                new MouseEvent(type, {
                    bubbles: true,
                    button: 0,
                    cancelable: true,
                    clientX,
                    clientY,
                    detail: 2,
                }),
            );
        }
        el.dispatchEvent(
            new MouseEvent('dblclick', {
                bubbles: true,
                button: 0,
                cancelable: true,
                clientX,
                clientY,
                detail: 2,
            }),
        );
        return true;
    };

    const rightClickEl = (el) => {
        if (!el) return false;
        el.scrollIntoView?.({ block: 'center', inline: 'nearest' });
        const rect = el.getBoundingClientRect();
        const clientX = rect.left + Math.min(40, rect.width / 2);
        const clientY = rect.top + rect.height / 2;
        el.dispatchEvent(
            new MouseEvent('mousedown', {
                bubbles: true,
                button: 2,
                buttons: 2,
                cancelable: true,
                clientX,
                clientY,
            }),
        );
        el.dispatchEvent(
            new MouseEvent('contextmenu', {
                bubbles: true,
                button: 2,
                buttons: 2,
                cancelable: true,
                clientX,
                clientY,
            }),
        );
        return true;
    };

    const findInputByLabel = (root, pattern) => {
        const labels = Array.from((root || document).querySelectorAll('label'));
        for (const label of labels) {
            if (pattern.test((label.textContent || '').trim())) {
                const forId = label.getAttribute('for');
                if (forId) {
                    const target = document.getElementById(forId);
                    if (target) return target;
                }
                const nested = label.querySelector('input, textarea');
                if (nested) return nested;
            }
        }
        return null;
    };

    const findLeafByText = (root, exactText) => {
        const scope = root || document.body;
        return (
            Array.from(scope.querySelectorAll('*')).find(
                (el) =>
                    el.childElementCount === 0 &&
                    (el.textContent || '').trim() === exactText &&
                    isVisible(el),
            ) || null
        );
    };

    const findButtonByText = (root, pattern) => {
        const scope = root || document;
        const buttons = Array.from(
            scope.querySelectorAll('button, [role="menuitem"], [role="tab"]'),
        );
        return (
            buttons.find((btn) => isVisible(btn) && pattern.test((btn.textContent || '').trim())) ||
            null
        );
    };

    const findSettingRow = (titlePattern) => {
        const root = document.getElementById('main-content') || document.body;
        const rows = Array.from(root.querySelectorAll('[class*="row"]'));
        for (const row of rows) {
            if (!isVisible(row)) continue;
            const meta = row.querySelector('[class*="meta"]');
            const control = row.querySelector('[class*="control"]');
            if (!meta || !control) continue;
            const firstText = meta.querySelector('p, span, div');
            const text = (firstText?.textContent || meta.textContent || '').trim();
            if (titlePattern.test(text)) {
                return { control, meta, row };
            }
        }
        return null;
    };

    const selectMantineOption = async (inputEl, optionPattern) => {
        if (!inputEl) return false;
        inputEl.click();
        await sleep(250);
        const option = await waitFor(
            () => {
                const opts = Array.from(
                    document.querySelectorAll('[role="option"], .mantine-Select-option'),
                );
                return (
                    opts.find(
                        (o) => isVisible(o) && optionPattern.test((o.textContent || '').trim()),
                    ) || null
                );
            },
            3000,
            80,
        );
        if (!option) {
            pressKey('Escape', 'Escape');
            await sleep(150);
            return false;
        }
        option.click();
        await sleep(300);
        return true;
    };

    const navigateHash = async (hash, settleMs = 450) => {
        location.hash = hash;
        await sleep(settleMs);
    };

    const dismissOverlays = async () => {
        for (let i = 0; i < 4; i += 1) {
            const hasOverlay = document.querySelector(
                '.mantine-Modal-content, [role="dialog"], [role="menu"], .mantine-Popover-dropdown',
            );
            if (!hasOverlay) break;
            pressKey('Escape', 'Escape');
            await sleep(220);
        }
    };

    const closeFullscreen = async () => {
        if (document.querySelector('[data-state="open"]')) {
            pressKey('Escape', 'Escape');
            await sleep(450);
        }
    };

    const openFullscreenTab = async (tabKey, labelRe) => {
        await dismissOverlays();
        if (!document.querySelector('[data-state="open"]')) {
            const cover = document.querySelector(
                '.player-cover-art, .media-player [role="button"], .media-player',
            );
            if (cover) {
                const rect = cover.getBoundingClientRect();
                const hit =
                    document.elementFromPoint(
                        rect.left + Math.min(24, rect.width / 2),
                        rect.top + Math.min(24, rect.height / 2),
                    ) || cover;
                hit.dispatchEvent(
                    new MouseEvent('click', { bubbles: true, button: 0, cancelable: true }),
                );
                await sleep(750);
            }
        }
        try {
            const raw = localStorage.getItem('store_full_screen_player');
            if (raw && JSON.parse(raw)?.state?.activeTab === tabKey) return true;
        } catch {
            // Ignore parse error
        }
        const btns = Array.from(
            document.querySelectorAll('.full-screen-player-controls-container button[aria-label]'),
        );
        for (const btn of btns) {
            const label = btn.getAttribute('aria-label') || '';
            if (labelRe.test(label)) {
                btn.click();
                await sleep(600);
                return true;
            }
        }
        return false;
    };

    const readElapsedSec = () => {
        const text = document.querySelector('.elapsed-time')?.textContent?.trim() || '0:00';
        const parts = text.split(':').map((n) => Number.parseInt(n, 10) || 0);
        return parts.length === 2 ? parts[0] * 60 + parts[1] : 0;
    };

    const readStoreJson = (key) => {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    };

    const getAudioSnapshot = async () => {
        try {
            return (await window.api?.hostBridge?.audio?.snapshot?.()) ?? null;
        } catch {
            return null;
        }
    };

    const captureCanvasPng = (selector) => {
        const canvases = Array.from(document.querySelectorAll(selector));
        const canvas = canvases.find((c) => {
            const r = c.getBoundingClientRect();
            return isVisible(c) && r.width >= 16 && r.height >= 16;
        });
        if (!canvas) return null;
        try {
            const dataUrl = canvas.toDataURL('image/png');
            return dataUrl.startsWith('data:image/png;base64,')
                ? dataUrl.slice('data:image/png;base64,'.length)
                : null;
        } catch {
            return null;
        }
    };

    const probeCanvas = async (name, selector, waitMs = 500) => {
        const f1 = captureCanvasPng(selector);
        await sleep(waitMs);
        const f2 = captureCanvasPng(selector);
        if (!f1 || !f2) {
            return { frameDeltaPixels: 0, nonBlank: false, visible: false };
        }
        return await post('/analyze-canvas', { frame1Base64: f1, frame2Base64: f2, name });
    };

    const probeAmllWaapi = async (delayMs = 800) => {
        const collect = () => {
            const anims = document.getAnimations ? document.getAnimations({ subtree: true }) : [];
            const matched = [];
            let sum = 0;
            for (const a of anims) {
                const id = a.id || '';
                if (
                    id.startsWith('fade-word-') ||
                    id === 'float-word' ||
                    id.startsWith('emphasize-word-')
                ) {
                    const ct = Number(a.currentTime ?? 0);
                    if (Number.isFinite(ct)) sum += ct;
                    matched.push({ currentTime: ct, id, playState: a.playState });
                }
            }
            return {
                matchedCount: matched.length,
                samples: matched.slice(0, 80),
                sumCurrentTime: Number(sum.toFixed(2)),
                totalAnimations: anims.length,
            };
        };
        const first = collect();
        await sleep(delayMs);
        const second = collect();
        let advancedCount = 0;
        const n = Math.min(first.samples.length, second.samples.length);
        for (let i = 0; i < n; i += 1) {
            if (second.samples[i].currentTime > first.samples[i].currentTime) advancedCount += 1;
        }
        const timelineAdvanced = advancedCount > 0 || second.sumCurrentTime > first.sumCurrentTime;
        const anyNonZero = second.samples.some((s) => s.currentTime > 0);
        return {
            active: second.matchedCount > 0 && (timelineAdvanced || anyNonZero),
            advancedCount,
            firstMatchedCount: first.matchedCount,
            firstSumCurrentTime: first.sumCurrentTime,
            secondMatchedCount: second.matchedCount,
            secondSumCurrentTime: second.sumCurrentTime,
            totalAnimations: second.totalAnimations,
        };
    };

    const measureRafFps = (ms = 5000) =>
        new Promise((resolve) => {
            let frames = 0;
            const start = performance.now();
            const tick = (now) => {
                frames += 1;
                if (now - start >= ms) {
                    const elapsed = now - start;
                    resolve({
                        durationMs: Math.round(elapsed),
                        fps: Number(((frames * 1000) / Math.max(1, elapsed)).toFixed(2)),
                        frames,
                    });
                    return;
                }
                requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        });

    const ensureAlbum1Playing = async () => {
        await closeFullscreen();
        await dismissOverlays();
        await navigateHash('#/library/albums/al-1', 500);
        await waitFor(() => document.body.innerText.includes('星降る夜の歌'), 12000);
        await sleep(300);
        const root = document.getElementById('main-content') || document.body;
        const trackEl = findLeafByText(root, '星降る夜の歌');
        if (trackEl) dblClickEl(trackEl);
        let playing = Boolean(
            await waitFor(() => document.querySelector('.player-state-playing'), 5000),
        );
        if (!playing) {
            const playBtn = document.querySelector('button[aria-label*="Play" i]');
            playBtn?.click();
            playing = Boolean(
                await waitFor(() => document.querySelector('.player-state-playing'), 3000),
            );
        }
        return playing;
    };

    Object.assign(E2E, {
        APP_VERSION,
        clickEl,
        closeFullscreen,
        dblClickEl,
        dismissOverlays,
        ensureAlbum1Playing,
        findButtonByText,
        findInputByLabel,
        findLeafByText,
        findSettingRow,
        getAudioSnapshot,
        getMockStats,
        hoverEl,
        isHibikiCoverUrl,
        isVisible,
        measureRafFps,
        MOCK_URL,
        navigateHash,
        openAppMenu,
        openFullscreenTab,
        post,
        pressKey,
        probeAmllWaapi,
        probeCanvas,
        readElapsedSec,
        readStoreJson,
        rightClickEl,
        runStep,
        selectMantineOption,
        setInputValue,
        shouldRunStep,
        sleep,
        waitFor,
    });
})();
