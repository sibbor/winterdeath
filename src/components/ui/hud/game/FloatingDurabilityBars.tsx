import React, { useRef, useEffect } from 'react';
import { HudStore } from '../../../../store/HudStore';

const MAX_BARS = 8;
const SLOT_INDICES = [0, 1, 2, 3, 4, 5, 6, 7];

/**
 * FloatingDurabilityBars — True Zero-GC, zero-React-rerender durability overlay.
 * Pre-allocates 8 pooled DOM bars and mutates GPU transforms directly (translate3d + scaleX)
 * only when damaged obstacles are actually present.
 */
export const FloatingDurabilityBars: React.FC = React.memo(() => {
    const barRefs = useRef<(HTMLDivElement | null)[]>([]);
    const fillRefs = useRef<(HTMLDivElement | null)[]>([]);
    const prevCountRef = useRef<number>(0);

    useEffect(() => {
        return HudStore.subscribeFastUpdate((data: any) => {
            const list = data.damagedObstacles;
            const count = list ? Math.min(list.length, MAX_BARS) : 0;

            // Fast-path early out: 0 damaged obstacles -> zero DOM writes, zero allocations!
            if (count === 0 && prevCountRef.current === 0) return;

            for (let i = 0; i < count; i++) {
                const bar = list[i];
                const el = barRefs.current[i];
                const fill = fillRefs.current[i];
                if (el) {
                    el.style.display = 'block';
                    el.style.transform = `translate3d(${Math.round(bar.x)}px, ${Math.round(bar.y)}px, 0) translate(-50%, -50%)`;
                    el.style.opacity = bar.progress > 0 && bar.progress < 1 ? '1' : '0';
                }
                if (fill) {
                    fill.style.transform = `scaleX(${bar.progress})`;
                }
            }

            // Hide any previously visible slots that are no longer active
            for (let i = count; i < prevCountRef.current; i++) {
                const el = barRefs.current[i];
                if (el) el.style.display = 'none';
            }

            prevCountRef.current = count;
        });
    }, []);

    return (
        <div className="fixed inset-0 pointer-events-none z-[100] overflow-hidden">
            {SLOT_INDICES.map((idx) => (
                <div
                    key={idx}
                    ref={(el) => { barRefs.current[idx] = el; }}
                    className="absolute top-0 left-0 w-14 h-1.5 overflow-hidden rounded-sm hud-gritty-bar-container"
                    style={{
                        display: 'none',
                        opacity: 0,
                        willChange: 'transform, opacity'
                    }}
                >
                    <div
                        ref={(el) => { fillRefs.current[idx] = el; }}
                        className="h-full w-full origin-left bg-gradient-to-r from-red-600 via-orange-500 to-amber-400 relative"
                        style={{
                            transform: 'scaleX(1)',
                            willChange: 'transform'
                        }}
                    >
                        <div className="absolute inset-0 hud-noise-overlay opacity-20" />
                    </div>
                </div>
            ))}
        </div>
    );
});
