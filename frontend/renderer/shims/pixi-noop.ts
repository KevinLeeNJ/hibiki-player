/* eslint-disable @typescript-eslint/no-empty-function */
/**
 * No-op shim for `@pixi/*` packages when building the renderer with Hibiki's
 * native backdrop and DOM/WebGL2 lyric renderers, preventing PixiJS from being
 * bundled or creating unused WebGL contexts via `@applemusic-like-lyrics/core`.
 */
export class Application {
    destroy(): void {}
}

export class BlurFilter {}
export class BulgePinchFilter {}
export class ColorMatrixFilter {}
export class Container {
    addChild(): void {}
    destroy(): void {}
}
export class Sprite {
    destroy(): void {}
}
export const Texture = {
    EMPTY: {},
    from: () => ({ destroy: () => {} }),
};
export const utils = {
    clearTextureCache: () => {},
};
