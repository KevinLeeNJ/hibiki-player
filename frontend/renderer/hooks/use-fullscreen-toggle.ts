import { useEffect } from 'react';

export const useFullscreenToggle = () => {
    useEffect(() => {
        const toggleFullscreen = () => {
            // Already fullscreen: back out, regardless of what was fullscreened.
            if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
                return;
            }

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
