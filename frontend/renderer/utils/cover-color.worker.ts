import { extractDominantColorFromPixels } from './cover-color-extractor';

self.onmessage = ({ data }: MessageEvent<Uint8ClampedArray>) => {
    self.postMessage(extractDominantColorFromPixels(data));
};
