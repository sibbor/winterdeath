import React, { useEffect, useRef, useState } from 'react';
import { ActiveWaypoint } from '../../../../types/NpcTypes';
import { NpcSystem } from '../../../../systems/NpcSystem';
import { HudStore } from '../../../../store/HudStore';

/**
 * Directional Waypoint Ring & Arrow (matches Zombie Wave indicator style).
 * Purple (#a855f7) for Quests & Special Weapons, Gold (#facc15) for Tips/Stations.
 * Updates DOM transforms directly via subscribeFastUpdate (Zero React re-renders per frame!).
 */
const WaypointIndicator: React.FC = React.memo(() => {
    const [waypoints, setWaypoints] = useState<ActiveWaypoint[]>([]);
    const arrowRefs = useRef<(HTMLDivElement | null)[]>([]);
    const distRefs = useRef<(HTMLSpanElement | null)[]>([]);
    const waypointsRef = useRef<ActiveWaypoint[]>([]);
    waypointsRef.current = waypoints;

    useEffect(() => {
        return NpcSystem.subscribeWaypoints(setWaypoints);
    }, []);

    useEffect(() => {
        if (waypoints.length === 0) return;

        return HudStore.subscribeFastUpdate((data: any) => {
            const list = waypointsRef.current;
            if (!list.length || !data.playerPos) return;
            const px = data.playerPos.x;
            const pz = data.playerPos.z;

            for (let i = 0; i < list.length; i++) {
                const wp = list[i];
                const dx = wp.x - px;
                const dz = wp.z - pz;
                const dist = Math.hypot(dx, dz);
                const angleRad = Math.atan2(dx, -dz); // screen-space clockwise from north (-Z)
                const arrowEl = arrowRefs.current[i];
                if (arrowEl) {
                    arrowEl.style.transform = `rotate(${angleRad}rad)`;
                }
                const distEl = distRefs.current[i];
                if (distEl) {
                    const m = Math.round(dist);
                    const nextText = `${m}m`;
                    if (distEl.textContent !== nextText) distEl.textContent = nextText;
                }
            }
        });
    }, [waypoints.length]);

    if (waypoints.length === 0) return null;

    return (
        <div className="fixed top-20 right-4 z-[140] flex flex-col gap-2 pointer-events-none select-none">
            {waypoints.map((wp, idx) => {
                const isPurple = wp.color === 'purple';
                const borderCol = isPurple ? 'border-purple-500/70' : 'border-yellow-500/70';
                const textCol = isPurple ? 'text-purple-300' : 'text-yellow-300';
                const arrowColor = isPurple ? '#c084fc' : '#facc15';

                return (
                    <div
                        key={wp.id}
                        className={`flex items-center gap-3 px-3 py-1.5 bg-black/75 border ${borderCol} shadow-lg`}
                    >
                        {/* Circular compass ring with rotating directional arrow */}
                        <div className={`relative w-7 h-7 rounded-full border-2 ${borderCol} flex items-center justify-center shrink-0`}>
                            <div
                                ref={(el) => { arrowRefs.current[idx] = el; }}
                                className="w-full h-full flex items-start justify-center"
                            >
                                <div
                                    style={{
                                        width: 0,
                                        height: 0,
                                        borderLeft: '4px solid transparent',
                                        borderRight: '4px solid transparent',
                                        borderBottom: `8px solid ${arrowColor}`,
                                        marginTop: '1px'
                                    }}
                                />
                            </div>
                        </div>

                        <div className="flex flex-col leading-tight">
                            <span className={`text-[10px] font-mono font-black uppercase tracking-wider ${textCol}`}>
                                ! {wp.label}
                            </span>
                            <span
                                ref={(el) => { distRefs.current[idx] = el; }}
                                className="text-[10px] font-mono text-zinc-400 font-bold"
                            >
                                --m
                            </span>
                        </div>
                    </div>
                );
            })}
        </div>
    );
});

export default WaypointIndicator;
