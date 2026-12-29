import React, { useEffect, useRef } from 'react';
import { WinterEngine } from '../../../core/engine/WinterEngine';

/**
 * Lightweight standalone FPS counter rendered when `settings.showFps` is enabled
 * without mounting the heavy `DebugDisplay` overlay.
 * Zero React re-renders: writes directly to DOM refs at 4Hz.
 */
const FpsCounter: React.FC = React.memo(() => {
    const fpsRef = useRef<HTMLSpanElement>(null);
    const logicFpsRef = useRef<HTMLSpanElement>(null);

    useEffect(() => {
        const engine = WinterEngine.getInstance();
        const monitor = engine?.systems?.performanceMonitor;
        if (!monitor) return;

        let rafId = 0;
        let lastUpdate = 0;

        const tick = (now: number) => {
            if (now - lastUpdate >= 250) {
                lastUpdate = now;
                if (fpsRef.current) fpsRef.current.textContent = String(Math.round(monitor.getFps()));
                if (logicFpsRef.current) logicFpsRef.current.textContent = String(Math.round(monitor.getLogicFps()));
            }
            rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);

        return () => cancelAnimationFrame(rafId);
    }, []);

    return (
        <div
            style={{
                paddingTop: 'max(0.25rem, env(safe-area-inset-top))',
                paddingRight: 'max(0.75rem, env(safe-area-inset-right))'
            }}
            className="fixed top-0 right-0 z-[9998] bg-black/75 text-white/85 pl-3 pb-1 font-mono text-[11px] select-none backdrop-blur-md border-l border-b border-white/15 rounded-bl-lg pointer-events-none flex items-center gap-3"
        >
            <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                <span ref={fpsRef} className="font-bold">0</span>
                <span className="opacity-60 text-[9px]">FPS</span>
            </div>
            <div className="flex items-center gap-1.5 opacity-60">
                <span className="w-2 h-2 rounded-full bg-blue-500" />
                <span ref={logicFpsRef} className="font-bold">0</span>
                <span className="opacity-60 text-[9px]">LOGIC</span>
            </div>
        </div>
    );
});

export default FpsCounter;
