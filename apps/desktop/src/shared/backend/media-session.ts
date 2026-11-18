import { z } from 'zod';

export const MAX_MEDIA_ARTWORK_BASE64 = 65_536;

const mediaTime = z
    .number()
    .min(0)
    .max(7 * 86400);

export const mediaSessionStateSchema = z
    .object({
        album: z.string().max(1024),
        artist: z.string().max(1024),
        artwork: z.string().min(4).max(MAX_MEDIA_ARTWORK_BASE64).base64().optional(),
        duration: mediaTime,
        id: z.string().min(1).max(1024),
        position: mediaTime,
        status: z.enum(['paused', 'playing', 'stopped']),
        title: z.string().max(1024),
    })
    .strict();

export const mediaSessionActionSchema = z.union([
    z.object({ type: z.enum(['next', 'pause', 'play', 'previous', 'stop']) }).strict(),
    z.object({ position: mediaTime, type: z.literal('seek') }).strict(),
]);

export type MediaSessionAction = z.infer<typeof mediaSessionActionSchema>;
export type MediaSessionState = z.infer<typeof mediaSessionStateSchema>;
