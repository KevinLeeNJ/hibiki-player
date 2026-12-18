/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { startMockSubsonicServer } from './mock-subsonic-server.mjs';
import {
    analyzePngNonBlank,
    comparePngBuffers,
    findFreePort,
    terminateProcessTree,
} from './parity-helpers.mjs';

const APP_VERSION = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'),
).version;

function buildDriverScript({ appVersion, coordUrl, mockUrl }) {
    return `(() => {
  if (window.__hibikiMacParityStarted) return;
  window.__hibikiMacParityStarted = true;

  const COORD = ${JSON.stringify(coordUrl)};
  const MOCK_URL = ${JSON.stringify(mockUrl)};
  const APP_VERSION = ${JSON.stringify(appVersion)};

  // Ensure WebGL/WebGL2 canvases preserve drawing buffer for frame pixel sampling
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, attrs) {
    if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
      return origGetContext.call(this, type, { ...(attrs || {}), preserveDrawingBuffer: true });
    }
    return origGetContext.call(this, type, attrs);
  };

  const post = async (endpoint, body) => {
    try {
      const res = await fetch(COORD + endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
      return await res.json().catch(() => ({}));
    } catch {
      return {};
    }
  };

  const origConsoleError = console.error.bind(console);
  const shouldReportError = () => Number(sessionStorage.getItem('hibiki_parity_stage') || '0') >= 1;
  console.error = (...args) => {
    origConsoleError(...args);
    if (!shouldReportError()) return;
    const msg = args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ');
    void post('/error', { kind: 'console', message: msg });
  };
  window.addEventListener('error', (e) => {
    if (!shouldReportError()) return;
    void post('/error', { kind: 'pageerror', message: e.message || String(e.error) });
  });
  window.addEventListener('unhandledrejection', (e) => {
    if (!shouldReportError()) return;
    void post('/error', { kind: 'rejection', message: String(e.reason) });
  });
  document.addEventListener('securitypolicyviolation', (e) => {
    if (!shouldReportError()) return;
    void post('/error', {
      kind: 'csp',
      blockedURI: e.blockedURI,
      violatedDirective: e.violatedDirective,
    });
  });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeoutMs = 15000, stepMs = 150) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      try {
        const val = fn();
        if (val) return val;
      } catch {}
      await sleep(stepMs);
    }
    return null;
  };

  const setInputValue = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  const pressKey = (key, code = key) => {
    const target = document.body || document.documentElement;
    const opts = { key, code, bubbles: true, cancelable: true };
    target.dispatchEvent(new KeyboardEvent('keydown', opts));
    target.dispatchEvent(new KeyboardEvent('keyup', opts));
  };

  const dblClickEl = (el) => {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 }));
    }
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 2 }));
    }
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 }));
  };

  const findInputByLabel = (form, pattern) => {
    const labels = Array.from(form.querySelectorAll('label'));
    for (const label of labels) {
      if (pattern.test((label.textContent || '').trim())) {
        const forId = label.getAttribute('for');
        if (forId) {
          const target = document.getElementById(forId);
          if (target) return target;
        }
        const nested = label.querySelector('input');
        if (nested) return nested;
      }
    }
    return null;
  };

  const closeFullscreen = async () => {
    if (document.querySelector('[data-state="open"]')) {
      pressKey('Escape', 'Escape');
      await sleep(450);
    }
  };

  const openFullscreenTab = async (tabKey, labelRe) => {
    if (document.querySelector('.mantine-Modal-content, [role="dialog"]')) {
      pressKey('Escape', 'Escape');
      await sleep(300);
    }
    if (!document.querySelector('[data-state="open"]')) {
      const cover = document.querySelector('.player-cover-art, .media-player [role="button"], .media-player');
      if (cover) {
        const rect = cover.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + Math.min(24, rect.width / 2), rect.top + Math.min(24, rect.height / 2)) || cover;
        hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
        await sleep(800);
      }
    }
    try {
      const raw = localStorage.getItem('store_full_screen_player');
      if (raw && JSON.parse(raw)?.state?.activeTab === tabKey) return true;
    } catch {}
    const btns = Array.from(document.querySelectorAll('.full-screen-player-controls-container button[aria-label]'));
    for (const btn of btns) {
      const label = btn.getAttribute('aria-label') || '';
      if (labelRe.test(label)) {
        btn.click();
        await sleep(650);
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

  const captureCanvasPng = (selector) => {
    const canvas = document.querySelector(selector);
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 16 || rect.height < 16) return null;
    try {
      const dataUrl = canvas.toDataURL('image/png');
      return dataUrl.startsWith('data:image/png;base64,') ? dataUrl.slice('data:image/png;base64,'.length) : null;
    } catch {
      return null;
    }
  };

  const probeCanvas = async (name, selector, waitMs = 500) => {
    const f1 = captureCanvasPng(selector);
    await sleep(waitMs);
    const f2 = captureCanvasPng(selector);
    if (!f1 || !f2) {
      return { visible: false, nonBlank: false, frameDeltaPixels: 0 };
    }
    return await post('/analyze-canvas', { name, frame1Base64: f1, frame2Base64: f2 });
  };

  const probeAmllWaapi = async (delayMs = 800) => {
    const collect = () => {
      const anims = document.getAnimations ? document.getAnimations({ subtree: true }) : [];
      const matched = [];
      let sum = 0;
      for (const a of anims) {
        const id = a.id || '';
        if (id.startsWith('fade-word-') || id === 'float-word' || id.startsWith('emphasize-word-')) {
          const ct = Number(a.currentTime ?? 0);
          if (Number.isFinite(ct)) sum += ct;
          matched.push({ id, currentTime: ct, playState: a.playState });
        }
      }
      return { matchedCount: matched.length, samples: matched.slice(0, 80), sumCurrentTime: Number(sum.toFixed(2)), totalAnimations: anims.length };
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

  const measureRafFps = (ms = 5000) => new Promise((resolve) => {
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

  const run = async () => {
    await sleep(1200);
    const stage = Number(sessionStorage.getItem('hibiki_parity_stage') || '0');
    await post('/log', { stage, url: location.href });

    if (stage === 0) {
      // Clear WKWebView localStorage + IndexedDB cleanly via Tauri clear_all_browsing_data
      localStorage.clear();
      try {
        await window.api?.browser?.clearCache?.();
      } catch {}
      sessionStorage.setItem('hibiki_parity_stage', '0.5');
      location.hash = '#/action-required';
      location.reload();
      return;
    }

    if (stage === 0.5) {
      localStorage.setItem('version', JSON.stringify(APP_VERSION));
      localStorage.setItem('i18nextLng', 'en');
      if (window.api?.localSettings?.setSync) {
        await window.api.localSettings.setSync('visualizer_system_audio_consent_granted', true);
      }
      // Wait for Zustand to persist current store_settings schema version before merging
      let raw = localStorage.getItem('store_settings');
      if (!raw) {
        // Trigger a benign settings persist by navigating to settings and toggling back, or fallback to current schema v38
        location.hash = '#/settings';
        await sleep(500);
        raw = localStorage.getItem('store_settings');
      }
      if (raw) {
        const parsed = JSON.parse(raw);
        const st = parsed.state ?? {};
        st.lyrics = { ...(st.lyrics ?? {}), enableFurigana: true, fetch: false, fetchTranslation: false, preferLocalLyrics: true };
        st.general = { ...(st.general ?? {}), confirmQueueChanges: false, language: 'en' };
        st.visualizer = { ...(st.visualizer ?? {}), type: 'butterchurn' };
        parsed.state = st;
        localStorage.setItem('store_settings', JSON.stringify(parsed));
      } else {
        localStorage.setItem(
          'store_settings',
          JSON.stringify({
            state: {
              general: { confirmQueueChanges: false, language: 'en' },
              lyrics: { enableFurigana: true, fetch: false, fetchTranslation: false, preferLocalLyrics: true },
              visualizer: { type: 'butterchurn' },
            },
            version: 38,
          }),
        );
      }

      const fspRaw = localStorage.getItem('store_full_screen_player');
      const fsp = fspRaw ? JSON.parse(fspRaw) : { state: {}, version: 5 };
      fsp.state = { ...(fsp.state ?? {}), dynamicBackground: true, dynamicIsImage: false, expanded: false };
      localStorage.setItem('store_full_screen_player', JSON.stringify(fsp));

      sessionStorage.setItem('hibiki_parity_stage', '1');
      location.hash = '#/action-required';
      location.reload();
      return;
    }

    if (stage === 1) {
      // 1. Login
      const form = await waitFor(() => document.querySelector('form'), 20000);
      if (!form) {
        await post('/done', { fatal: 'Login form not found' });
        return;
      }
      const openSubsonicLabel = Array.from(document.querySelectorAll('label')).find((l) => /OpenSubsonic/i.test(l.textContent || ''));
      if (openSubsonicLabel) openSubsonicLabel.click();
      await sleep(250);
      setInputValue(findInputByLabel(form, /Server Name/i), 'Mock Parity');
      setInputValue(findInputByLabel(form, /^URL\\b/i), MOCK_URL);
      setInputValue(findInputByLabel(form, /^Username\\b/i), 'parity');
      setInputValue(findInputByLabel(form, /^Password\\b/i), 'parity');
      await sleep(150);
      form.querySelector('button[type="submit"]')?.click();
      const loggedIn = await waitFor(() => !location.hash.includes('action-required'), 20000);
      await sleep(900);
      await post('/step', { key: 'login', passed: Boolean(loggedIn), detail: 'Logged in to ' + MOCK_URL });

      // 2. Library load & hibiki-cover:// images
      location.hash = '#/library/albums';
      const albumsOk = await waitFor(() => document.body.innerText.includes('Starlight Resonance'), 15000);
      await sleep(800);
      const imgs = Array.from(document.querySelectorAll('img'));
      const coverImgs = imgs.filter((i) => i.src.startsWith('hibiki-cover://'));
      const loadedImgs = imgs.filter((i) => i.complete && i.naturalWidth > 0);
      location.hash = '#/library/songs';
      const songsOk = await waitFor(() => document.body.innerText.includes('星降る夜の歌'), 15000);
      await post('/step', {
        key: 'libraryLoad',
        passed: Boolean(albumsOk && songsOk && loadedImgs.length > 0),
        detail: 'albums=' + Boolean(albumsOk) + ', songs=' + Boolean(songsOk) + ', covers=' + loadedImgs.length + '/' + imgs.length + ' (hibiki-cover=' + coverImgs.length + ')',
      });

      // 3. Search
      location.hash = '#/search/all?query=Neon';
      let searchMatched = Boolean(await waitFor(() => document.body.innerText.includes('Neon Horizon') || document.body.innerText.includes('City Rain'), 4000));
      if (!searchMatched) {
        const searchInput = document.querySelector('input[type="search"], input[placeholder*="Search" i]');
        if (searchInput) {
          setInputValue(searchInput, 'Neon');
          searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
          searchMatched = Boolean(await waitFor(() => document.body.innerText.includes('Neon Horizon') || document.body.innerText.includes('City Rain'), 4000));
        }
      }
      await post('/step', { key: 'search', passed: searchMatched, detail: 'Search "Neon" matched=' + searchMatched });

      // 4. Playback, Pause, Seek
      location.hash = '#/library/albums/al-1';
      await waitFor(() => document.body.innerText.includes('星降る夜の歌'), 15000);
      await sleep(600);
      const findAlbumTrack = () => {
        const root = document.getElementById('main-content') || document.body;
        return Array.from(root.querySelectorAll('*')).find(
          (el) => el.childElementCount === 0 && (el.textContent || '').trim() === '星降る夜の歌',
        );
      };
      const trackEl = findAlbumTrack();
      if (trackEl) dblClickEl(trackEl);
      const startedPlaying = Boolean(await waitFor(() => document.querySelector('.player-state-playing'), 5000));
      if (!startedPlaying) {
        const playBtn = document.querySelector('button[aria-label*="Play" i]');
        playBtn?.click();
        await waitFor(() => document.querySelector('.player-state-playing'), 3000);
      }
      await sleep(1400);
      const t1 = readElapsedSec();
      const playing1 = Boolean(document.querySelector('.player-state-playing'));
      pressKey(' ', 'Space');
      const paused = Boolean(await waitFor(() => document.querySelector('.player-state-paused'), 2500));
      pressKey(' ', 'Space');
      await waitFor(() => document.querySelector('.player-state-playing'), 2500);
      await sleep(300);

      let soughtSec = t1;
      const sliderRoot = document.querySelector('[data-composited-seek="true"]');
      const sliderTrack = sliderRoot?.querySelector('.mantine-Slider-trackContainer, .mantine-Slider-track') || sliderRoot;
      if (sliderTrack) {
        const rect = sliderTrack.getBoundingClientRect();
        if (rect.width > 40) {
          const clientX = rect.left + rect.width * 0.4;
          const clientY = rect.top + rect.height / 2;
          sliderTrack.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: 1 }));
          await sleep(60);
          document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: clientX + 2, clientY, button: 0, buttons: 1 }));
          await sleep(60);
          document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: clientX + 2, clientY, button: 0 }));
          await sleep(1000);
          soughtSec = readElapsedSec();
        }
      }
      const playbackPassed = (playing1 || t1 > 0) && paused && soughtSec >= t1 + 3;
      await post('/step', {
        key: 'playbackAndSeek',
        passed: playbackPassed,
        detail: 'playing=' + playing1 + ', elapsed=' + t1 + 's, paused=' + paused + ', afterSeek=' + soughtSec + 's',
      });

      // 5. Queue
      location.hash = '#/now-playing';
      await waitFor(() => document.body.innerText.includes('Echoes in Blue'), 5000);
      await sleep(500);
      const qText = document.body.innerText;
      const hasTracks = qText.includes('星降る夜の歌') && qText.includes('Echoes in Blue');
      const queueRows = document.querySelectorAll('[data-index], [role="row"]').length;
      await post('/step', {
        key: 'queue',
        passed: hasTracks && queueRows >= 2,
        detail: 'Queue tracks visible=' + hasTracks + ', rows=' + queueRows,
      });

      // 6. Fullscreen AMLL lyrics + CFStringTokenizer furigana + macOS chrome invariants
      await openFullscreenTab('lyrics', /lyrics/i);
      await sleep(1100);
      const fsOpen = Boolean(document.querySelector('[data-state="open"]'));
      const lyricsText = document.body.innerText;
      const lyricsRendered = fsOpen && (lyricsText.includes('星') || lyricsText.includes('静か') || lyricsText.includes('遠い'));
      const rubyCount = document.querySelectorAll('ruby').length;
      const controlsCount = document.querySelectorAll('.full-screen-player-controls-container button[aria-label]').length;
      const isMacFlag = Boolean(window.api?.utils?.isMacOS?.());
      const windowsBtnCount = document.querySelectorAll('[class*="windows-button"]').length;
      const hasDiscrepancyToast = document.body.innerText.includes('Discrepancies were found');
      const fsRect = document.querySelector('[data-state="open"]')?.getBoundingClientRect();
      const belowWindowBar = Boolean(fsRect && fsRect.top >= 29);
      const macChromeOk = isMacFlag && windowsBtnCount === 0 && !hasDiscrepancyToast && belowWindowBar;
      await post('/step', {
        key: 'fullscreenLyrics',
        passed: lyricsRendered && macChromeOk,
        detail: 'expanded=' + fsOpen + ', AMLL=' + lyricsRendered + ', ruby=' + rubyCount + ', controls=' + controlsCount + ', isMacOS=' + isMacFlag + ', winBtns=' + windowsBtnCount + ', discrepancyToast=' + hasDiscrepancyToast + ', fsTop=' + (fsRect ? Math.round(fsRect.top) : -1),
      });

      // --- Resource & Animation Probes (D4) ---
      // A. Idle memory on Home (paused)
      await closeFullscreen();
      location.hash = '#/';
      await sleep(700);
      if (document.querySelector('.player-state-playing')) {
        pressKey(' ', 'Space');
        await sleep(500);
      }
      const idleRes = await post('/sample-memory', { phase: 'idle' });

      // B. Playing memory (fresh playback from 0s)
      location.hash = '#/library/albums/al-1';
      await sleep(700);
      const trackEl2 = findAlbumTrack();
      if (trackEl2) dblClickEl(trackEl2);
      await waitFor(() => document.querySelector('.player-state-playing'), 4000);
      await sleep(800);
      const playingRes = await post('/sample-memory', { phase: 'playing' });

      // C. Fullscreen AMLL + WAAPI + Fluid BG Canvas + 5s FPS + Memory
      if (!document.querySelector('.player-state-playing')) {
        pressKey(' ', 'Space');
        await waitFor(() => document.querySelector('.player-state-playing'), 2500);
      }
      await openFullscreenTab('lyrics', /lyrics/i);
      await sleep(1200);
      const amllWaapi = await probeAmllWaapi(1000);
      const amllBgCanvas = await probeCanvas('amll-bg', 'canvas[class*="backdrop-canvas"], [data-state="open"] canvas', 600);
      const rafStats = await measureRafFps(5000);
      const fullscreenRes = await post('/sample-memory', { phase: 'fullscreenAmll' });

      // D. Butterchurn WebGL2 probe
      const tabLabels = Array.from(document.querySelectorAll('.full-screen-player-controls-container button[aria-label]')).map((b) => ({
        label: b.getAttribute('aria-label'),
        disabled: b.disabled,
      }));
      await post('/log', { stage: 'fs-tabs', url: JSON.stringify(tabLabels) });
      await openFullscreenTab('visualizer', /visualizer/i);
      await waitFor(() => {
        const c = document.querySelector('.full-screen-player-queue-container canvas');
        return c && c.getBoundingClientRect().width >= 16;
      }, 8000);
      await sleep(1200);
      const butterchurnCanvas = await probeCanvas('butterchurn', '.full-screen-player-queue-container canvas', 700);

      // E. 10x Fullscreen enter/exit WebGL context leak check
      await closeFullscreen();
      await sleep(300);
      const initialCanvasCount = document.querySelectorAll('canvas').length;
      for (let i = 0; i < 10; i += 1) {
        await openFullscreenTab('lyrics', /lyrics/i);
        await closeFullscreen();
      }
      const afterCycleCanvasCount = document.querySelectorAll('canvas').length;

      await post('/probes', {
        amllWaapi,
        amllWaapiActive: amllWaapi.active,
        amllBgCanvas,
        amllBackgroundNonBlank: Boolean(amllBgCanvas?.nonBlank),
        butterchurnCanvas,
        butterchurnNonBlank: Boolean(butterchurnCanvas?.nonBlank),
        measuredFps: rafStats.fps,
        rafStats,
        webglContextLeakCheck: {
          initialCanvasCount,
          afterCycleCanvasCount,
          passed: afterCycleCanvasCount <= initialCanvasCount,
        },
        webglNonBlank: Boolean(amllBgCanvas?.nonBlank || butterchurnCanvas?.nonBlank),
        resources: { idle: idleRes, playing: playingRes, fullscreenAmll: fullscreenRes },
      });

      // 7. Settings persistence prep -> reload
      location.hash = '#/settings';
      await sleep(500);
      const sRaw = localStorage.getItem('store_settings');
      const sParsed = sRaw ? JSON.parse(sRaw) : { state: {} };
      sParsed.state.general = { ...(sParsed.state.general ?? {}), showRatings: false };
      localStorage.setItem('store_settings', JSON.stringify(sParsed));
      sessionStorage.setItem('hibiki_parity_stage', '2');
      location.reload();
      return;
    }

    if (stage === 2) {
      const sRaw = localStorage.getItem('store_settings');
      const persisted = Boolean(sRaw && JSON.parse(sRaw)?.state?.general?.showRatings === false);
      await post('/step', {
        key: 'settingsPersistence',
        passed: persisted,
        detail: 'Settings persisted across reload=' + persisted,
      });

      // 8. Custom CSS prep -> reload
      const cssRule = 'body { --hibiki-parity-css-check: 42; }';
      let ok = false;
      if (window.api?.utils?.saveCustomCss) {
        await window.api.utils.saveCustomCss(cssRule);
        const raw = localStorage.getItem('store_settings');
        if (raw) {
          const parsed = JSON.parse(raw);
          parsed.state.css = { ...(parsed.state.css ?? {}), content: cssRule, enabled: true };
          localStorage.setItem('store_settings', JSON.stringify(parsed));
        }
        ok = true;
      }
      sessionStorage.setItem('hibiki_parity_css_ok', ok ? '1' : '0');
      sessionStorage.setItem('hibiki_parity_stage', '3');
      location.reload();
      return;
    }

    if (stage === 3) {
      const ok = sessionStorage.getItem('hibiki_parity_css_ok') === '1';
      const val = getComputedStyle(document.body).getPropertyValue('--hibiki-parity-css-check').trim();
      await window.api?.utils?.saveCustomCss?.('');
      await post('/step', {
        key: 'customCss',
        passed: ok && val === '42',
        detail: 'Custom CSS computed token="' + val + '"',
      });
      localStorage.clear();
      try {
        await window.api?.browser?.clearCache?.();
      } catch {}
      await post('/done', { completed: true });
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { void run(); }, { once: true });
  } else {
    void run();
  }
})();
`;
}

function listWebkitXpcPids() {
    const res = spawnSync('ps', ['-axo', 'pid=,args='], { encoding: 'utf8' });
    const pids = new Set();
    if (res.status !== 0) return pids;
    for (const line of res.stdout.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.toLowerCase().includes('com.apple.webkit.')) continue;
        const pid = Number.parseInt(trimmed.split(/\s+/, 1)[0], 10);
        if (Number.isFinite(pid)) pids.add(pid);
    }
    return pids;
}

async function main() {
    if (process.platform !== 'darwin') {
        throw new Error('verify-macos.mjs must be run on macOS');
    }
    const cwd = process.cwd();
    const parityRoot = path.join(cwd, 'tmp', 'parity');
    fs.mkdirSync(parityRoot, { recursive: true });
    const profileDir = path.join(parityRoot, `profile-macos-${Date.now()}`);
    const driverPath = path.join(parityRoot, `macos-driver-${Date.now()}.js`);
    const binPath = path.join(cwd, 'target', 'debug', 'hibiki');
    if (!fs.existsSync(binPath)) {
        throw new Error(`Debug Tauri binary not found at ${binPath}. Run cargo build -p hibiki.`);
    }

    const preWebkitPids = listWebkitXpcPids();
    const mockServer = await startMockSubsonicServer();
    const coordPort = await findFreePort();
    const report = {
        consoleErrors: 0,
        consoleErrorSamples: [],
        cspViolations: 0,
        cspViolationSamples: [],
        functional: {},
        platform: 'macos',
        probes: null,
        timestamp: new Date().toISOString(),
    };

    let appChild = null;
    let resolveDone = null;
    const donePromise = new Promise((resolve) => {
        resolveDone = resolve;
    });

    const server = http.createServer(async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
        }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};

        if (req.url === '/error') {
            if (body.kind === 'csp') {
                report.cspViolations += 1;
                report.cspViolationSamples.push(body);
            } else {
                report.consoleErrors += 1;
                report.consoleErrorSamples.push(body);
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            return;
        }
        if (req.url === '/log') {
            process.stdout.write(`[macos-parity] stage=${body.stage} url=${body.url}\n`);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            return;
        }
        if (req.url === '/step') {
            report.functional[body.key] = { detail: body.detail, passed: Boolean(body.passed) };
            process.stdout.write(
                `[macos-parity] ${body.passed ? 'PASS' : 'FAIL'} ${body.key}: ${body.detail}\n`,
            );
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            return;
        }
        if (req.url === '/analyze-canvas') {
            const b1 = Buffer.from(body.frame1Base64, 'base64');
            const b2 = Buffer.from(body.frame2Base64, 'base64');
            if (process.env.HIBIKI_PARITY_SAVE_CANVAS_DIR) {
                fs.mkdirSync(process.env.HIBIKI_PARITY_SAVE_CANVAS_DIR, { recursive: true });
                fs.writeFileSync(
                    path.join(process.env.HIBIKI_PARITY_SAVE_CANVAS_DIR, `${body.name}-f1.png`),
                    b1,
                );
                fs.writeFileSync(
                    path.join(process.env.HIBIKI_PARITY_SAVE_CANVAS_DIR, `${body.name}-f2.png`),
                    b2,
                );
            }
            const stats1 = analyzePngNonBlank(b1);
            const stats2 = analyzePngNonBlank(b2);
            const delta = comparePngBuffers(b1, b2);
            const result = {
                frame1: stats1,
                frame2: stats2,
                frameDeltaPercent: delta.diffPercent,
                frameDeltaPixels: delta.diffPixels,
                nonBlank: stats1.nonBlackRatio > 0.02 || stats2.nonBlackRatio > 0.02,
                visible: true,
            };
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
            return;
        }
        if (req.url === '/sample-memory') {
            const extraPids = [...listWebkitXpcPids()].filter((p) => !preWebkitPids.has(p));
            const sample = sampleMacMemory(cwd, appChild.pid, extraPids);
            process.stdout.write(
                `[macos-parity] memory(${body.phase}): avg=${sample.avgPrivateWorkingSetMb} MB, procs=${sample.avgProcessCount} (webkitXpc=${extraPids.length}), cpu=${sample.avgCpuPercent}%, gpu=${sample.avgGpuPercent}%\n`,
            );
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(sample));
            return;
        }
        if (req.url === '/probes') {
            report.probes = body;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            return;
        }
        if (req.url === '/done') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            resolveDone(body);
            return;
        }
        res.writeHead(404);
        res.end();
    });

    await new Promise((resolve) => server.listen(coordPort, '127.0.0.1', resolve));
    const driverJs = buildDriverScript({
        appVersion: APP_VERSION,
        coordUrl: `http://127.0.0.1:${coordPort}`,
        mockUrl: mockServer.url,
    });
    fs.writeFileSync(driverPath, driverJs, 'utf8');

    try {
        fs.mkdirSync(profileDir, { recursive: true });
        appChild = spawn(binPath, [], {
            cwd,
            env: {
                ...process.env,
                HIBIKI_PARITY_SCRIPT: driverPath,
                HIBIKI_USER_DATA_DIR: profileDir,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        const timeout = setTimeout(() => resolveDone({ fatal: 'Timed out after 150s' }), 150_000);
        const outcome = await donePromise;
        clearTimeout(timeout);

        const entries = Object.values(report.functional);
        report.functionalPassed = entries.filter((e) => e.passed).length;
        report.functionalTotal = entries.length;
        report.outcome = outcome;

        const outPath = path.join(parityRoot, 'macos-report.json');
        fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
        process.stdout.write(`\n[macos-parity] Report written to ${outPath}\n`);
        process.stdout.write(JSON.stringify(report, null, 2) + '\n');

        const ok =
            !outcome?.fatal &&
            report.functionalTotal === 8 &&
            report.functionalPassed === 8 &&
            report.consoleErrors === 0 &&
            report.cspViolations === 0 &&
            Boolean(report.probes?.amllWaapiActive) &&
            Boolean(report.probes?.amllBackgroundNonBlank) &&
            Boolean(report.probes?.butterchurnNonBlank) &&
            Boolean(report.probes?.webglContextLeakCheck?.passed);

        if (!ok) {
            process.exitCode = 1;
        }
    } finally {
        await terminateProcessTree(appChild);
        await new Promise((resolve) => server.close(resolve));
        await mockServer.close();
        fs.rmSync(driverPath, { force: true });
        fs.rmSync(profileDir, { force: true, recursive: true });
    }
}

function sampleMacMemory(cwd, pid, extraPids = []) {
    const args = [
        path.join(cwd, 'scripts', 'monitor-app.py'),
        '--pid',
        String(pid),
        '-d',
        '4',
        '-i',
        '1',
        '--installer-dir',
        'dist/macos/arm64',
        '--json',
    ];
    if (extraPids.length > 0) {
        args.push('--extra-pids', extraPids.join(','));
    }
    const res = spawnSync('python3', args, { cwd, encoding: 'utf8', timeout: 30_000 });
    if (res.status !== 0) {
        return { error: (res.stderr || res.stdout || 'monitor-app.py failed').trim() };
    }
    try {
        return JSON.parse(res.stdout.trim());
    } catch {
        return { error: 'Failed to parse monitor-app.py JSON', raw: res.stdout };
    }
}

await main();
