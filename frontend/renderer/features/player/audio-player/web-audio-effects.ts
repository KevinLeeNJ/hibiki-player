import { useSettingsStore } from '/@/renderer/store/settings.store';

export function connectWebAudioEffects(context: AudioContext, gains: GainNode[]) {
    const preamp = context.createGain();
    for (const gain of gains) gain.connect(preamp);

    let output: AudioNode = preamp;
    const filters = useSettingsStore.getState().playback.equalizer.bands.map(({ freq }) => {
        const filter = context.createBiquadFilter();
        filter.type = 'peaking';
        filter.frequency.value = freq;
        filter.Q.value = 1.41;
        output.connect(filter);
        output = filter;
        return filter;
    });

    const compressor = context.createDynamicsCompressor();
    const makeup = context.createGain();
    output.connect(compressor);
    compressor.connect(makeup);
    makeup.connect(context.destination);

    // Apply initial settings and live changes to the same nodes, even with the panel closed.
    return useSettingsStore.subscribe(
        (state) => state.playback,
        ({ compressor: comp, equalizer: eq }) => {
            preamp.gain.value = eq.enabled ? 10 ** (eq.preamp / 20) : 1;
            filters.forEach((filter, i) => {
                filter.gain.value = eq.enabled ? (eq.bands[i]?.gain ?? 0) : 0;
            });
            compressor.threshold.value = comp.enabled ? comp.threshold : 0;
            compressor.ratio.value = comp.enabled ? comp.ratio : 1;
            compressor.attack.value = comp.enabled ? comp.attack / 1000 : 0;
            compressor.release.value = comp.enabled ? comp.release / 1000 : 0.25;
            compressor.knee.value = comp.enabled ? comp.knee : 0;
            makeup.gain.value = comp.enabled ? 10 ** ((comp.makeup ?? 0) / 20) : 1;
        },
        { fireImmediately: true },
    );
}
