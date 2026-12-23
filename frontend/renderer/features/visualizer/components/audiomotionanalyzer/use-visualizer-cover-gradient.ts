import { buildCoverGradientConfig, type CoverGradientConfig } from './cover-gradient';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { useFastAverageColor } from '/@/renderer/hooks/use-fast-average-color';
import { usePlayerSong } from '/@/renderer/store';
import { deriveAdaptiveAccents } from '/@/renderer/themes/adaptive-accent';
import { useAppTheme } from '/@/renderer/themes/use-app-theme';
import { LibraryItem } from '/@/shared/types/domain-types';

export const COVER_GRADIENT_NAME = 'hibiki-cover';

export function useVisualizerCoverGradient(): CoverGradientConfig {
    const currentSong = usePlayerSong();
    const { mode: themeMode } = useAppTheme();
    const isLight = themeMode === 'light';

    // Share the exact same itemCard image URL and color cache as LiquidGlassBackdrop
    // so global UI accents and visualizer colors always match 100%.
    const imageUrl = useItemImageUrl({
        id: currentSong?.imageId || undefined,
        imageUrl: currentSong?.imageId ? undefined : currentSong?.imageUrl || undefined,
        itemType: LibraryItem.SONG,
        serverId: currentSong?.imageId ? currentSong._serverId : undefined,
        type: 'itemCard',
    });

    const { background: dominantColor, secondaryHex } = useFastAverageColor({
        algorithm: 'dominant',
        default: '',
        src: imageUrl || null,
        srcLoaded: Boolean(imageUrl),
    });

    const accentHex = dominantColor
        ? (() => {
              const pair = deriveAdaptiveAccents(dominantColor, secondaryHex);
              return isLight ? pair.light : pair.dark;
          })()
        : null;

    return buildCoverGradientConfig(accentHex, isLight);
}
