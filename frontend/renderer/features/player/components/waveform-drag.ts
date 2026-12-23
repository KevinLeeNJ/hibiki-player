type Waveform = {
    getDuration: () => number;
    seekTo: (fraction: number) => void;
};

export function bindWaveformDrag(
    container: HTMLElement,
    waveform: Waveform,
    handlers: {
        end: (time: null | number) => void;
        preview: (time: number, x: number, y: number) => void;
        start: () => void;
    },
) {
    let dragging = false;
    // Cached peaks have no media URL. The hidden media element can report
    // zero even after a seek, so commit the position shown by the tooltip.
    let previewTime = 0;
    const update = (event: MouseEvent | TouchEvent) => {
        const start = event.type === 'mousedown' || event.type === 'touchstart';
        if (!start && !dragging) return;
        if (event.type === 'touchmove') event.preventDefault();
        const duration = getFiniteDuration(waveform);
        if (duration <= 0) return;
        if (start) {
            dragging = true;
            handlers.start();
        }
        const { clientX } = 'touches' in event ? event.touches[0] : event;
        const { left, top, width } = container.getBoundingClientRect();
        if (width <= 0) return;
        const ratio = Math.max(0, Math.min(1, (clientX - left) / width));
        previewTime = ratio * duration;
        handlers.preview(previewTime, clientX, top);
        waveform.seekTo(ratio);
    };
    const end = () => {
        if (!dragging) return;
        dragging = false;
        const duration = getFiniteDuration(waveform);
        handlers.end(duration > 0 ? Math.min(duration, previewTime) : null);
    };
    container.addEventListener('mousedown', update);
    document.addEventListener('mousemove', update);
    document.addEventListener('mouseup', end);
    container.addEventListener('touchstart', update, { passive: false });
    container.addEventListener('touchmove', update, { passive: false });
    container.addEventListener('touchend', end);
    return () => {
        container.removeEventListener('mousedown', update);
        document.removeEventListener('mousemove', update);
        document.removeEventListener('mouseup', end);
        container.removeEventListener('touchstart', update);
        container.removeEventListener('touchmove', update);
        container.removeEventListener('touchend', end);
    };
}

// Streams without Content-Length may report Infinity until decoded.
export function getFiniteDuration(waveform: Pick<Waveform, 'getDuration'>) {
    const duration = waveform.getDuration();
    return Number.isFinite(duration) ? duration : 0;
}

export function waveformDelayMs(seconds?: number): number {
    return Math.max(0, seconds ?? 0) * 1000;
}
