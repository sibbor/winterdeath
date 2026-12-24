import React, { useEffect } from 'react';

interface CustomCursorProps {
    hidden?: boolean;
}

/**
 * Hardware-accelerated native OS SVG cursor controller.
 * Replaces JS mousemove DOM transforms (which lag 1-3 frames behind WebGL)
 * with a zero-latency OS hardware cursor plane via CSS classes on <html>.
 */
const CustomCursor: React.FC<CustomCursorProps> = ({ hidden = false }) => {
    useEffect(() => {
        const root = document.documentElement;
        if (hidden) {
            root.classList.remove('game-cursor-active');
            root.classList.add('game-cursor-hidden');
        } else {
            root.classList.remove('game-cursor-hidden');
            root.classList.add('game-cursor-active');
        }
        return () => {
            root.classList.remove('game-cursor-active', 'game-cursor-hidden');
        };
    }, [hidden]);

    return null;
};

export default React.memo(CustomCursor);
