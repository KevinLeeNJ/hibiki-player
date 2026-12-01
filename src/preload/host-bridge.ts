import type { MediaSessionAction } from '/@/shared/backend/media-session';
import type { AudioBackendEvent, HostBridge } from '/@/shared/backend/protocol';

import { ipcRenderer } from 'electron';

import { lyrics } from './lyrics';

import {
    AUDIO_CHANNEL,
    AUDIO_EVENT_CHANNEL,
    BACKEND_CHANNEL,
    MEDIA_SESSION_CHANNEL,
    MEDIA_SESSION_EVENT_CHANNEL,
    WAVEFORM_CHANNEL,
} from '/@/shared/backend/constants';

export const hostBridge: HostBridge = {
    audio: {
        command: (command) => ipcRenderer.invoke(AUDIO_CHANNEL, command),
        onEvent: (listener) => {
            const handler = (_event: Electron.IpcRendererEvent, payload: AudioBackendEvent) => {
                listener(payload);
            };
            ipcRenderer.on(AUDIO_EVENT_CHANNEL, handler);
            return () => {
                ipcRenderer.removeListener(AUDIO_EVENT_CHANNEL, handler);
            };
        },
        snapshot: () => ipcRenderer.invoke(AUDIO_CHANNEL, { method: 'snapshot' }),
        visualizerSamples: () => ipcRenderer.invoke(AUDIO_CHANNEL, { method: 'visualizerSamples' }),
    },
    backend: {
        health: () => ipcRenderer.invoke(BACKEND_CHANNEL, 'health'),
        listOutputDevices: () => ipcRenderer.invoke(BACKEND_CHANNEL, 'listOutputDevices'),
    },
    lyrics,
    mediaSession: {
        onAction: (listener) => {
            const handler = (_event: Electron.IpcRendererEvent, action: MediaSessionAction) => {
                listener(action);
            };
            ipcRenderer.on(MEDIA_SESSION_EVENT_CHANNEL, handler);
            return () => {
                ipcRenderer.removeListener(MEDIA_SESSION_EVENT_CHANNEL, handler);
            };
        },
        sync: (state) => ipcRenderer.invoke(MEDIA_SESSION_CHANNEL, state),
    },
    waveform: {
        get: (cacheKey) => ipcRenderer.invoke(WAVEFORM_CHANNEL, { cacheKey, method: 'get' }),
        put: (cacheKey, peaks) =>
            ipcRenderer.invoke(WAVEFORM_CHANNEL, { cacheKey, method: 'put', peaks }),
    },
};
