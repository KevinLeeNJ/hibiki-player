import isElectron from 'is-electron';
import { useEffect, useRef } from 'react';

import i18n from '/@/i18n/i18n';
import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';
import {
    createSilentAudioContext,
    supportsSilentAudioContext,
} from '/@/renderer/features/visualizer/native-visualizer-input';
import { logger } from '/@/renderer/utils/logger';
import { toast } from '/@/shared/components/toast/toast';

export function useVisualizerSystemAudio({
    onSystemAudioCaptureSuccess,
    shouldAttemptConnection,
}: {
    onSystemAudioCaptureSuccess: () => void;
    shouldAttemptConnection: boolean;
}) {
    const { setWebAudio, webAudio } = useWebAudio();
    const currentContext = useRef(webAudio?.context);
    currentContext.current = webAudio?.context;
    const onSuccess = useRef(onSystemAudioCaptureSuccess);
    onSuccess.current = onSystemAudioCaptureSuccess;

    useEffect(() => {
        if (!isElectron() || !shouldAttemptConnection || !setWebAudio) return;
        let cancelled = false;
        let stream: MediaStream | undefined;
        let context: AudioContext | undefined;
        const releaseCapture = () => {
            stopCapture(stream);
            stream = undefined;
            if (!context) return;
            void context
                .close()
                .catch((error: unknown) =>
                    logger.warn('System audio visualizer close failed', { error }),
                );
            if (currentContext.current === context) setWebAudio(undefined);
            context = undefined;
        };
        const connect = async () => {
            // Ensure main-process permission check allows display-media capture immediately
            // when toggling from exclusive -> shared mode before parent effects flush.
            window.api?.visualizer?.setLocalSurfaceVisible?.(true);
            const capture = await requestSystemAudio();
            capture.getVideoTracks?.().forEach((track) => track.stop());
            if (cancelled || !capture.getAudioTracks().length) {
                stopCapture(capture);
                return;
            }

            stream = capture;
            context = supportsSilentAudioContext()
                ? createSilentAudioContext('playback')
                : new AudioContext({ latencyHint: 'playback' });
            const source = context.createMediaStreamSource(capture);
            currentContext.current = context;
            setWebAudio({ context, dsp: null, gains: [], visualizerInputs: [source] });
            await context.resume();
            if (!cancelled) {
                logger.debug('System audio visualizer capture started');
                onSuccess.current();
            }
        };
        void connect().catch((error: unknown) => {
            if (cancelled) return;
            releaseCapture();
            reportCaptureError(error);
        });
        return () => {
            cancelled = true;
            if (stream) logger.debug('System audio visualizer capture stopped');
            releaseCapture();
        };
    }, [setWebAudio, shouldAttemptConnection]);
}

function reportCaptureError(error: unknown): void {
    const name = (error as DOMException)?.name;
    if (name === 'NotAllowedError' || name === 'AbortError') {
        logger.debug('Visualizer system audio capture declined', { name });
        return;
    }
    toast.error({
        message: i18n.t('visualizer.systemAudioCaptureFailed', {
            message: (error as Error).message,
        }),
    });
}

function requestSystemAudio(): Promise<MediaStream> {
    return navigator.mediaDevices.getDisplayMedia({
        audio: {
            autoGainControl: false,
            channelCount: 2,
            echoCancellation: false,
            noiseSuppression: false,
        },
        video: window.api?.utils?.isMacOS?.()
            ? {
                  frameRate: { ideal: 1, max: 1 },
                  height: { ideal: 1, max: 16 },
                  width: { ideal: 1, max: 16 },
              }
            : false,
    });
}

function stopCapture(stream: MediaStream | undefined): void {
    stream?.getTracks().forEach((track) => track.stop());
}
