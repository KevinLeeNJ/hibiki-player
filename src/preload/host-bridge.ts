import type { HostBridge } from '/@/shared/backend/protocol';

import { ipcRenderer } from 'electron';

import { lyrics } from './lyrics';

import { AUDIO_CHANNEL, BACKEND_CHANNEL, MEDIA_SESSION_CHANNEL } from '/@/shared/backend/constants';

export const hostBridge: HostBridge = {
    audio: {
        command: (command) => ipcRenderer.invoke(AUDIO_CHANNEL, command),
        snapshot: () => ipcRenderer.invoke(AUDIO_CHANNEL, { method: 'snapshot' }),
        visualizerSamples: () => ipcRenderer.invoke(AUDIO_CHANNEL, { method: 'visualizerSamples' }),
    },
    backend: {
        health: () => ipcRenderer.invoke(BACKEND_CHANNEL, 'health'),
        listOutputDevices: () => ipcRenderer.invoke(BACKEND_CHANNEL, 'listOutputDevices'),
    },
    lyrics,
    mediaSession: { sync: (state) => ipcRenderer.invoke(MEDIA_SESSION_CHANNEL, state) },
};
