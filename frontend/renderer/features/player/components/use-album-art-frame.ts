import type { Variants } from 'motion/react';

import { useEffect, useState } from 'react';

export const imageVariants: Variants = {
    closed: { opacity: 0, transition: { duration: 0.8, ease: 'linear' } },
    open: { opacity: 1, transition: { duration: 0.4, ease: 'linear' } },
};

// AnimatePresence retains the exiting image. Keep its source and explicit flag
// together until the queue entry changes, even if the next preview resolves first.
export function useAlbumArtFrame(
    songId: string | undefined,
    url: string | undefined,
    explicit = false,
) {
    const [frame, setFrame] = useState({ explicit, songId, top: true, url });
    useEffect(() => {
        if (frame.songId !== songId) {
            setFrame({ explicit, songId, top: !frame.top, url });
        } else if (frame.url !== url || frame.explicit !== explicit) {
            setFrame((prev) => ({ ...prev, explicit, url }));
        }
    }, [frame.explicit, frame.songId, frame.top, frame.url, songId, url, explicit]);
    return {
        explicit: frame.explicit,
        key: `${frame.top ? 'top' : 'bottom'}-${songId || 'none'}`,
        url: frame.url,
    };
}
