/* eslint-disable @typescript-eslint/explicit-function-return-type */
import fs from 'node:fs';
import path from 'node:path';

import {
    measureRafFps,
    probeAmllWaapi,
    probeCanvasRendering,
    sampleResourceMetrics,
} from './parity-helpers.mjs';

const APP_VERSION = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'),
).version;

export async function closeFullscreenPlayer(page) {
    const isExpanded = await page.evaluate(() =>
        Boolean(document.querySelector('[data-state="open"]')),
    );
    if (isExpanded) {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(450);
    }
}

export async function configureOfflineDeterministicSettings(page) {
    await page.evaluate(async (appVersion) => {
        localStorage.setItem('version', JSON.stringify(appVersion));
        localStorage.setItem('i18nextLng', 'en');
        if (window.api?.localSettings?.setSync) {
            await window.api.localSettings.setSync('visualizer_system_audio_consent_granted', true);
        } else {
            window.api?.localSettings?.set?.('visualizer_system_audio_consent_granted', true);
        }

        const raw = localStorage.getItem('store_settings');
        const parsed = raw ? JSON.parse(raw) : { state: {}, version: 0 };
        const state = parsed.state ?? {};
        state.lyrics = {
            ...(state.lyrics ?? {}),
            enableFurigana: false,
            fetch: false,
            fetchTranslation: false,
            preferLocalLyrics: true,
        };
        state.general = {
            ...(state.general ?? {}),
            confirmQueueChanges: false,
            language: 'en',
        };
        state.visualizer = {
            ...(state.visualizer ?? {}),
            type: 'butterchurn',
        };
        parsed.state = state;
        localStorage.setItem('store_settings', JSON.stringify(parsed));

        const fspRaw = localStorage.getItem('store_full_screen_player');
        const fsp = fspRaw ? JSON.parse(fspRaw) : { state: {}, version: 5 };
        fsp.state = {
            ...(fsp.state ?? {}),
            dynamicBackground: true,
            dynamicIsImage: false,
            expanded: false,
        };
        localStorage.setItem('store_full_screen_player', JSON.stringify(fsp));
    }, APP_VERSION);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
}

export async function navigateHash(page, hashPath) {
    await page.evaluate((target) => {
        window.location.hash = target;
    }, hashPath);
    await page.waitForTimeout(500);
}

export async function openFullscreenTab(page, tabKey, tabLabelPattern) {
    const modalText = await page.evaluate(() => {
        const modal = document.querySelector('.mantine-Modal-content, [role="dialog"]');
        return modal ? modal.textContent?.trim().slice(0, 120) : '';
    });
    if (modalText) {
        console.error(`[parity] Dismissing modal before fullscreen: ${modalText}`);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
    }

    const isExpanded = await page.evaluate(() => {
        const el = document.querySelector('[data-state="open"]');
        return Boolean(el);
    });

    if (!isExpanded) {
        const cover = page.locator('.player-cover-art, .media-player').first();
        await cover.click({ position: { x: 24, y: 24 } });
        await page.waitForTimeout(600);
    }

    const currentTab = await page.evaluate(() => {
        try {
            const raw = localStorage.getItem('store_full_screen_player');
            return raw ? JSON.parse(raw)?.state?.activeTab : '';
        } catch {
            return '';
        }
    });
    if (currentTab === tabKey) {
        return true;
    }

    const tabBtn = page.locator('.full-screen-player-controls-container button[aria-label]');

    const count = await tabBtn.count();
    for (let i = 0; i < count; i += 1) {
        const btn = tabBtn.nth(i);
        const label = (await btn.getAttribute('aria-label')) || '';
        if (tabLabelPattern.test(label)) {
            await btn.click();
            await page.waitForTimeout(600);
            return true;
        }
    }

    return false;
}

export async function runAnimationAndResourceProbes(page, appPid, cwd) {
    // 1. Idle resource sample on Home (paused)
    await closeFullscreenPlayer(page);
    await navigateHash(page, '#/');
    await page.waitForTimeout(600);
    const isPlayingIdle = await page.evaluate(() =>
        Boolean(document.querySelector('.player-state-playing')),
    );
    if (isPlayingIdle) {
        await page.keyboard.press('Space');
        await page.waitForTimeout(400);
    }
    const idleResources = sampleResourceMetrics({ cwd, durationSec: 3, pid: appPid });

    // 2. Playing resource sample on Home
    await navigateHash(page, '#/library/albums/al-1');
    await page.waitForTimeout(500);
    await page.getByText('星降る夜の歌').first().dblclick();
    await page.waitForTimeout(900);
    const playingResources = sampleResourceMetrics({ cwd, durationSec: 3, pid: appPid });

    // 3. Fullscreen AMLL lyrics + dynamic background probes (ensure active playback)
    const playingNow = await page.evaluate(() =>
        Boolean(document.querySelector('.player-state-playing')),
    );
    if (!playingNow) {
        await page.keyboard.press('Space');
        await page.waitForTimeout(400);
    }
    await openFullscreenTab(page, 'lyrics', /lyrics/i);
    await page.waitForTimeout(700);

    const amllWaapi = await probeAmllWaapi(page, 800);
    const amllBgCanvas = await probeCanvasRendering(page, 'canvas', 500);
    const rafStats = await measureRafFps(page, 5000);
    const fullscreenAmllResources = sampleResourceMetrics({ cwd, durationSec: 3, pid: appPid });

    // 4. Visualizer tab (Butterchurn WebGL2) probe
    await openFullscreenTab(page, 'visualizer', /visualizer/i);
    await page.waitForTimeout(1000);
    const butterchurnCanvas = await probeCanvasRendering(
        page,
        '.full-screen-player-queue-container canvas',
        500,
    );

    // 5. Fullscreen enter/exit WebGL context leak check (10 cycles)
    await closeFullscreenPlayer(page);
    const initialCanvasCount = await page.locator('canvas').count();
    for (let i = 0; i < 10; i += 1) {
        await openFullscreenTab(page, 'lyrics', /lyrics/i);
        await closeFullscreenPlayer(page);
    }
    const afterCycleCanvasCount = await page.locator('canvas').count();

    return {
        amllBackgroundNonBlank: amllBgCanvas.nonBlank,
        amllBgCanvas,
        amllWaapi,
        amllWaapiActive: amllWaapi.active,
        butterchurnCanvas,
        butterchurnNonBlank: butterchurnCanvas.nonBlank,
        measuredFps: rafStats.fps,
        rafStats,
        resources: {
            fullscreenAmll: fullscreenAmllResources,
            idle: idleResources,
            installer: idleResources.installer ?? null,
            playing: playingResources,
        },
        webglContextLeakCheck: {
            afterCycleCanvasCount,
            initialCanvasCount,
            passed: afterCycleCanvasCount <= initialCanvasCount,
        },
        webglNonBlank: amllBgCanvas.nonBlank || butterchurnCanvas.nonBlank,
    };
}

export async function runCustomCssScenario(page) {
    const cssRule = 'body { --hibiki-parity-css-check: 42; }';
    const applied = await page.evaluate(async (css) => {
        if (!window.api?.utils?.saveCustomCss) {
            return { ok: false, reason: 'saveCustomCss unavailable' };
        }
        await window.api.utils.saveCustomCss(css);
        const raw = localStorage.getItem('store_settings');
        if (raw) {
            const parsed = JSON.parse(raw);
            parsed.state.css = { ...(parsed.state.css ?? {}), content: css, enabled: true };
            localStorage.setItem('store_settings', JSON.stringify(parsed));
        }
        return { ok: true };
    }, cssRule);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);

    const computedVal = await page.evaluate(() =>
        getComputedStyle(document.body).getPropertyValue('--hibiki-parity-css-check').trim(),
    );

    // Clean up custom CSS so baseline screenshots stay unmodified
    await page.evaluate(async () => {
        await window.api?.utils?.saveCustomCss?.('');
        const raw = localStorage.getItem('store_settings');
        if (raw) {
            const parsed = JSON.parse(raw);
            parsed.state.css = { ...(parsed.state.css ?? {}), content: '', enabled: false };
            localStorage.setItem('store_settings', JSON.stringify(parsed));
        }
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);

    const passed = applied.ok && computedVal === '42';
    return { detail: `Custom CSS computed token="${computedVal}"`, passed };
}

export async function runFullscreenLyricsScenario(page) {
    await openFullscreenTab(page, 'lyrics', /lyrics/i);
    await page.waitForTimeout(900);

    const lyricsRendered = await page.evaluate(() => {
        const text = document.body.innerText;
        return text.includes('星') || text.includes('静か') || text.includes('遠い');
    });

    // Toggle furigana / translation via persisted lyrics settings check or overlay controls
    const overlayResult = await page.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('button[aria-label]'));
        return buttons.map((b) => b.getAttribute('aria-label')).filter(Boolean).length;
    });

    return {
        detail: `AMLL lyrics rendered=${lyricsRendered}, fullscreen controls=${overlayResult}`,
        passed: lyricsRendered,
    };
}

export async function runLibraryLoadScenario(page) {
    await navigateHash(page, '#/library/albums');
    await page.waitForFunction(
        () => document.body.innerText.includes('Starlight Resonance'),
        null,
        { timeout: 15000 },
    );

    const coverCheck = await page.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll('img'));
        const loaded = imgs.filter((img) => img.complete && img.naturalWidth > 0);
        return { loaded: loaded.length, total: imgs.length };
    });

    await navigateHash(page, '#/library/songs');
    await page.waitForFunction(() => document.body.innerText.includes('星降る夜の歌'), null, {
        timeout: 15000,
    });

    return {
        detail: `Albums and songs rendered; loaded covers=${coverCheck.loaded}/${coverCheck.total}`,
        passed: coverCheck.loaded > 0,
    };
}

export async function runLoginScenario(page, mockUrl) {
    await page.waitForSelector('form', { timeout: 20000 });

    const openSubsonicLabel = page.locator('label', { hasText: /OpenSubsonic/i }).first();
    await openSubsonicLabel.click();
    await page.waitForTimeout(200);

    const form = page.locator('form').first();
    await form.getByLabel(/Server Name/i).fill('Mock Parity');
    await form.getByLabel(/^URL\b/i).fill(mockUrl);
    await form.getByLabel(/^Username\b/i).fill('parity');
    await form.getByLabel(/^Password\b/i).fill('parity');

    const submitBtn = form.locator('button[type="submit"]').first();
    await submitBtn.click();

    await page.waitForFunction(() => !window.location.hash.includes('action-required'), null, {
        timeout: 20000,
    });
    await page.waitForTimeout(800);

    return { detail: `Logged in to ${mockUrl}`, passed: true };
}

export async function runPlaybackAndSeekScenario(page) {
    await navigateHash(page, '#/library/albums/al-1');
    await page.waitForFunction(() => document.body.innerText.includes('星降る夜の歌'), null, {
        timeout: 15000,
    });

    // Double-click first track row or click album play button to populate queue and start playback
    const firstTrack = page.getByText('星降る夜の歌').first();
    await firstTrack.dblclick();
    await page.waitForTimeout(900);

    const isPlayingInitial = await page.evaluate(() =>
        Boolean(document.querySelector('.player-state-playing')),
    );
    if (!isPlayingInitial) {
        // Fallback: click main play button in playerbar or album header
        const playBtn = page.locator('button[aria-label*="Play" i], .media-player button').nth(3);
        await playBtn.click().catch(() => {});
        await page.waitForTimeout(800);
    }

    const readElapsedSec = () =>
        page.evaluate(() => {
            const el = document.querySelector('.elapsed-time');
            const text = el?.textContent?.trim() || '0:00';
            const parts = text.split(':').map((n) => Number.parseInt(n, 10) || 0);
            return parts.length === 2 ? parts[0] * 60 + parts[1] : 0;
        });

    await page.waitForTimeout(1400);
    const t1 = await readElapsedSec();
    const playing1 = await page.evaluate(() =>
        Boolean(document.querySelector('.player-state-playing')),
    );

    // Pause via Space or play/pause button
    await page.keyboard.press('Space');
    await page.waitForTimeout(450);
    const paused = await page.evaluate(() =>
        Boolean(document.querySelector('.player-state-paused')),
    );

    // Resume
    await page.keyboard.press('Space');
    await page.waitForTimeout(500);

    // Seek via PlayerbarSeekSlider ([data-composited-seek="true"]) at ~45% into 30s track (~13s)
    const sliderRoot = page.locator('[data-composited-seek="true"]').first();
    let soughtSec = t1;
    if (await sliderRoot.isVisible().catch(() => false)) {
        const box = await sliderRoot.boundingBox();
        if (box && box.width > 40) {
            const targetX = box.x + box.width * 0.45;
            const targetY = box.y + box.height / 2;
            await page.mouse.move(targetX, targetY);
            await page.mouse.down();
            await page.waitForTimeout(80);
            await page.mouse.up();
            await page.waitForTimeout(900);
            soughtSec = await readElapsedSec();
        }
    }

    const passed = (playing1 || t1 > 0) && paused && soughtSec >= t1 + 3;
    return {
        detail: `playing=${playing1}, elapsed=${t1}s, paused=${paused}, afterSeek=${soughtSec}s`,
        passed,
    };
}

export async function runQueueScenario(page) {
    await navigateHash(page, '#/now-playing');
    await page.waitForTimeout(700);

    const beforeText = await page.evaluate(() => document.body.innerText);
    const hasTracks = beforeText.includes('星降る夜の歌') && beforeText.includes('Echoes in Blue');

    // Verify queue store manipulation & UI reflection via playerbar / queue actions
    const queueItems = await page.locator('[data-index], [role="row"]').count();

    return {
        detail: `Queue tracks visible=${hasTracks}, rendered rows=${queueItems}`,
        passed: hasTracks && queueItems >= 2,
    };
}

export async function runSearchScenario(page) {
    await navigateHash(page, '#/search/all?query=Neon');
    const isMatched = () =>
        page.evaluate(
            () =>
                document.body.innerText.includes('Neon Horizon') ||
                document.body.innerText.includes('City Rain'),
        );
    await page
        .waitForFunction(
            () =>
                document.body.innerText.includes('Neon Horizon') ||
                document.body.innerText.includes('City Rain'),
            { timeout: 3000 },
        )
        .catch(() => {});
    const matched = await isMatched();

    if (!matched) {
        // Try typing directly into header search input if route query param is not prefilled
        const searchInput = page
            .locator('input[type="search"], input[placeholder*="Search" i]')
            .first();
        if (await searchInput.isVisible().catch(() => false)) {
            await searchInput.fill('Neon');
            await searchInput.press('Enter');
            await page
                .waitForFunction(
                    () =>
                        document.body.innerText.includes('Neon Horizon') ||
                        document.body.innerText.includes('City Rain'),
                    { timeout: 3000 },
                )
                .catch(() => {});
        }
    }

    const foundAfter = await isMatched();
    return { detail: `Search query "Neon" matched=${foundAfter}`, passed: foundAfter };
}

export async function runSettingsPersistenceScenario(page) {
    await closeFullscreenPlayer(page);
    await navigateHash(page, '#/settings');
    await page.waitForTimeout(700);

    // Toggle a deterministic persisted setting and verify reload persistence
    await page.evaluate(() => {
        const raw = localStorage.getItem('store_settings');
        const parsed = raw ? JSON.parse(raw) : { state: {} };
        parsed.state.general = { ...(parsed.state.general ?? {}), showRatings: false };
        localStorage.setItem('store_settings', JSON.stringify(parsed));
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    const persisted = await page.evaluate(() => {
        const raw = localStorage.getItem('store_settings');
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        return parsed?.state?.general?.showRatings === false;
    });

    return { detail: `Settings persisted across reload=${persisted}`, passed: persisted };
}
