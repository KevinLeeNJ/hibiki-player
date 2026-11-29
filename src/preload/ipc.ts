import { ipcRenderer } from 'electron';

export const ALLOWED_IPC_SEND_CHANNELS = new Set([
    'app-restart',
    'dlna-group-member-mute',
    'logger-set-level',
    'set-global-shortcuts',
    'settings-set',
    'update-playback',
    'update-private-mode',
    'update-repeat',
    'update-shuffle',
    'update-sidebar-collapsed',
]);

export const ALLOWED_IPC_LISTENER_CHANNELS = new Set([
    'custom-font-error',
    'mpris-request-toggle-repeat',
    'mpris-request-toggle-shuffle',
    'renderer-hotkey-action',
    'renderer-mpv-reconnect',
    'renderer-open-command-palette',
    'renderer-open-create-playlist',
    'renderer-open-manage-servers',
    'renderer-open-release-notes',
    'renderer-open-settings',
    'renderer-player-auto-next',
    'renderer-player-error',
    'renderer-player-next',
    'renderer-player-next-album',
    'renderer-player-pause',
    'renderer-player-play',
    'renderer-player-play-pause',
    'renderer-player-previous',
    'renderer-player-previous-album',
    'renderer-player-skip-backward',
    'renderer-player-skip-forward',
    'renderer-player-stop',
    'renderer-player-toggle-repeat',
    'renderer-player-toggle-shuffle',
    'renderer-player-track-ended',
    'renderer-player-volume-down',
    'renderer-player-volume-mute',
    'renderer-player-volume-up',
    'renderer-toggle-private-mode',
    'renderer-toggle-sidebar',
    'request-add-to-playlist',
    'request-albums',
    'request-clear-queue',
    'request-favorite',
    'request-play-album',
    'request-play-playlist',
    'request-play-radio',
    'request-play-track',
    'request-play-track-radio',
    'request-playlists',
    'request-position',
    'request-queue-jump',
    'request-radio',
    'request-rating',
    'request-remove-from-queue',
    'request-reorder-queue',
    'request-seek',
    'request-tracks',
    'request-volume',
    'update-available',
]);

const removeAllListeners = (channel: string) => {
    if (!ALLOWED_IPC_LISTENER_CHANNELS.has(channel)) return;
    ipcRenderer.removeAllListeners(channel);
};

const send = (channel: string, ...args: any[]) => {
    if (!ALLOWED_IPC_SEND_CHANNELS.has(channel)) return;
    ipcRenderer.send(channel, ...args);
};

const removeListener = (channel: string, listener: (event: any, ...args: any[]) => void) => {
    if (!ALLOWED_IPC_LISTENER_CHANNELS.has(channel)) return;
    ipcRenderer.removeListener(channel, listener);
};

export const ipc = {
    removeAllListeners,
    removeListener,
    send,
};

export type Ipc = typeof ipc;
