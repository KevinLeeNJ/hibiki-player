import { useEffect, useRef } from 'react';

import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';
import {
    createSilentAudioContext,
    NativeVisualizerInput,
    supportsSilentAudioContext,
} from '/@/renderer/features/visualizer/native-visualizer-input';
import { setNativeVisualizerFailed } from '/@/renderer/features/visualizer/native-visualizer-status';
import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { usePlayerStatus } from '/@/renderer/store/player.store';
import { logger } from '/@/renderer/utils/logger';
import { VisualizerSamples } from '/@/shared/backend/audio';
import { VISUALIZER_PORT_CHANNEL } from '/@/shared/backend/constants';
import { PlayerStatus } from '/@/shared/types/types';

const POLL_INTERVAL = 30;
let streamSequence = 0;

export function NativeVisualizerBridge() {
    const { setWebAudio, webAudio } = useWebAudio();
    const isDocumentVisible = useDocumentVisible();
    const isPlaying = usePlayerStatus() === PlayerStatus.PLAYING;
    const isActive = isPlaying && isDocumentVisible;
    const currentContext = useRef(webAudio?.context);
    const inputRef = useRef<NativeVisualizerInput | null>(null);
    currentContext.current = webAudio?.context;

    useEffect(() => {
        if (!setWebAudio) return;

        let context: AudioContext;
        const usesSilentSink = supportsSilentAudioContext();
        try {
            context = usesSilentSink
                ? createSilentAudioContext()
                : new AudioContext({ latencyHint: 'interactive' });
        } catch (error) {
            handleFailure(error);
            return;
        }
        const input = new NativeVisualizerInput(context, !usesSilentSink);
        inputRef.current = input;
        currentContext.current = context;
        setWebAudio({ context, dsp: null, gains: [], visualizerInputs: [input.node] });
        return () => {
            inputRef.current = null;
            input.dispose();
            void context
                .close()
                .catch((error: unknown) => logger.warn('Visualizer close failed', { error }));
            if (currentContext.current === context) setWebAudio(undefined);
        };
    }, [setWebAudio]);

    useEffect(() => {
        const context = webAudio?.context;
        const input = inputRef.current;
        if (!context || !input) return;

        if (!isActive) {
            input.reset();
            if (context.state === 'running') {
                void context.suspend().catch(() => undefined);
            }
            return;
        }

        const openStream = getDesktopBridge()!.hostBridge.audio.openVisualizerStream;
        const stop = openStream
            ? subscribeBinaryStream(openStream, (packet) => {
                  input.pushBinary(packet);
              })
            : pollSamples(getDesktopBridge()!.hostBridge.audio.visualizerSamples, (samples) => {
                  if (samples) input.push(samples);
              });
        void context.resume().catch((error: unknown) => {
            if (context.state !== 'closed') handleFailure(error);
        });

        return () => {
            stop();
        };
    }, [isActive, webAudio]);

    return null;
}

function handleFailure(error: unknown): void {
    logger.warn('Native visualizer unavailable', { error });
    setNativeVisualizerFailed(true);
}

function pollSamples(
    read: () => Promise<null | VisualizerSamples>,
    consume: (samples: null | VisualizerSamples) => void,
): () => void {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
        try {
            const samples = await read();
            if (!stopped) {
                consume(samples);
                timer = setTimeout(() => void poll(), POLL_INTERVAL);
            }
        } catch (error) {
            if (!stopped) handleFailure(error);
        }
    }
    void poll();
    return () => {
        stopped = true;
        clearTimeout(timer);
    };
}

function subscribeBinaryStream(
    openStream: (sessionId: string) => () => void,
    consume: (packet: ArrayBuffer | ArrayBufferView) => void,
): () => void {
    const sessionId = `vis-${Date.now()}-${++streamSequence}`;
    let stopped = false;
    let activePort: MessagePort | null = null;

    const onWindowMessage = (event: MessageEvent) => {
        if (stopped || event.source !== window) return;
        const data = event.data as null | { sessionId?: string; type?: string };
        if (data?.type !== VISUALIZER_PORT_CHANNEL || data.sessionId !== sessionId) return;
        const [port] = event.ports;
        if (!port) return;
        window.removeEventListener('message', onWindowMessage);
        activePort = port;
        port.onmessage = (portEvent: MessageEvent) => {
            if (stopped) return;
            const payload = portEvent.data;
            if (payload instanceof ArrayBuffer || ArrayBuffer.isView(payload)) {
                try {
                    consume(payload);
                } catch (error) {
                    handleFailure(error);
                }
            } else if (typeof payload === 'object' && payload !== null && 'error' in payload) {
                handleFailure(new Error(String((payload as { error: unknown }).error)));
            }
        };
        port.start();
    };

    window.addEventListener('message', onWindowMessage);
    const closeStream = openStream(sessionId);

    return () => {
        stopped = true;
        window.removeEventListener('message', onWindowMessage);
        if (activePort) {
            activePort.onmessage = null;
            activePort.close();
            activePort = null;
        }
        closeStream();
    };
}
