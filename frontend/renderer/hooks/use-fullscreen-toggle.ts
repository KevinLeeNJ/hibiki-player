import { useEffect } from 'react';

export const useFullscreenToggle = () => {
    useEffect(() => {
        const toggleFullscreen = () => {
            if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
                return;
            }

            // Always fullscreen documentElement so the root LiquidGlassBackdrop stays
            // in the top layer. Visualizer mode hides window/player bars via CSS.
            document.documentElement.requestFullscreen().catch(() => {});
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'F11') return;

            event.preventDefault();
            toggleFullscreen();
        };

        // Capture phase so this still fires while a text input has focus.
        window.addEventListener('keydown', handleKeyDown, true);

        return () => {
            window.removeEventListener('keydown', handleKeyDown, true);
        };
    }, []);
};
