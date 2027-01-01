import { QueueSong } from '/@/shared/types/domain-types';

export class NativeMediaArtworkPublisher {
    get pending() {
        return this.delivered ? undefined : this.artwork;
    }
    private abort?: AbortController;
    private artwork?: string;
    private delivered = false;

    private id?: string;

    constructor(
        private load: (song: QueueSong, signal: AbortSignal) => Promise<string | undefined>,
        private onError: () => void,
        private onReady?: () => void,
    ) {}

    dispose(): void {
        this.abort?.abort();
    }

    markDelivered(delivered: boolean): void {
        this.delivered = delivered;
    }

    select(id?: string, song?: QueueSong): void {
        if (this.id === id) return;
        this.abort?.abort();
        this.id = id;
        this.artwork = undefined;
        this.delivered = false;
        if (!song || !id) return;

        const controller = new AbortController();
        this.abort = controller;
        void this.load(song, controller.signal)
            .then((artwork) => {
                if (!controller.signal.aborted) {
                    this.artwork = artwork;
                    if (artwork) {
                        this.onReady?.();
                    }
                }
            })
            .catch(() => {
                if (!controller.signal.aborted) this.onError();
            });
    }
}
