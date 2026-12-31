import React, { useEffect, useRef } from 'react';
import { WinterEngine } from '../../../core/engine/WinterEngine';

/**
 * Lightweight standalone FPS counter rendered when `settings.showFps` is enabled
 * without mounting the heavy `DebugDisplay` overlay.
 * Zero React re-renders: computes real rAF FPS directly and writes to DOM refs at 4Hz
 * (works even when debugMode = false and PerformanceMonitor is disabled!).
 */
const FpsCounter: React.FC = React.memo(() => {
    const fpsRef = useRef<HTMLSpanElement>(null);
    const logicFpsRef = useRef<HTMLSpanElement>(null);

    useEffect(() => {
        let rafId = 0;
        let lastUpdate = performance.now();
        let frameCount = 0;

        const tick = (now: number) => {
            frameCount++;
            const elapsed = now - lastUpdate;
            if (elapsed >= 250) {
                const fps = Math.round((frameCount * 1000) / elapsed);
                frameCount = 0;
                lastUpdate = now;
                if (fpsRef.current) fpsRef.current.textContent = String(fps);
                const monitor = WinterEngine.getInstance()?.systems?.performanceMonitor;
                const logicFps = monitor && monitor.enabled ? Math.round(monitor.getLogicFps()) : 60;
                if (logicFpsRef.current) logicFpsRef.current.textContent = String(logicFps);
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
            className="fixed top-0 right-0 z-[9998] bg-black/80 text-white/85 pl-3 pb-1 font-mono text-[11px] select-none border-l border-b border-white/15 rounded-bl-lg pointer-events-none flex items-center gap-3"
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
