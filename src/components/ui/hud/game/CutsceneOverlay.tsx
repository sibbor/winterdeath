import React, { useEffect, useState } from 'react';
import { CutsceneCameraSystem, CutsceneOverlaySnapshot } from '../../../../systems/CutsceneCameraSystem';
import { useHudStore } from '../../../../hooks/useHudStore';
import { DataResolver } from '../../../../core/data/DataResolver';
import { t } from '../../../../utils/i18n';

interface CutsceneOverlayProps {
    isBossIntro?: boolean;
}

/**
 * Unified Cinematic Overlay for all cutscene showcases:
 *  - POI Discovery (letterbox bars, badge, title & character reaction)
 *  - Boss Intro (red-accent letterbox bars & boss title)
 *  - Collectible Pickup Showcase (blue-accent badge + lower-third title & description below floating 3D model)
 */
const CutsceneOverlay: React.FC<CutsceneOverlayProps> = ({ isBossIntro = false }) => {
    const [snap, setSnap] = useState<CutsceneOverlaySnapshot>({
        active: false,
        poiId: null,
        titleKey: '',
        reactionKey: ''
    });
    const currentSector = useHudStore(s => s.currentSector);
    const bossNameKey = useHudStore(s => s.bossName);

    useEffect(() => {
        return CutsceneCameraSystem.subscribeOverlay(setSnap);
    }, []);

    if (!snap.active && !isBossIntro) return null;

    // Collectible Pickup Showcase Overlay (Clean cyan/blue badge at top + lower-third title & description below 3D model)
    if (snap.active && snap.mode === 'collectible') {
        const title = snap.titleKey ? t(snap.titleKey) : '';
        const description = snap.reactionKey ? t(snap.reactionKey) : '';
        return (
            <div className="fixed inset-0 z-[220] pointer-events-none select-none overflow-hidden">
                <div
                    className="absolute inset-0 transition-opacity duration-700"
                    style={{
                        background: 'radial-gradient(ellipse at 50% 38%, rgba(0,0,0,0) 28%, rgba(0,0,0,0.68) 100%)'
                    }}
                />

                {/* Subtle top bar */}
                <div className="absolute top-0 left-0 right-0 h-[8vh] max-h-16 bg-gradient-to-b from-black/90 to-transparent flex items-center justify-center px-6 animate-in fade-in duration-500">
                    <div className="flex items-center gap-2.5">
                        <span className="w-2 h-2 rounded-full animate-pulse bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.95)]" />
                        <span className="text-[11px] md:text-xs font-black uppercase tracking-[0.35em] text-sky-300/95">
                            {t('ui.collectible_found_badge')}
                        </span>
                    </div>
                </div>

                {/* Lower-third title & description fading in BELOW the floating 3D model */}
                <div
                    className={`absolute bottom-0 left-0 right-0 pb-6 pt-10 px-6 md:px-14 bg-gradient-to-t from-black via-black/92 to-transparent flex flex-col items-center justify-end text-center transition-all duration-700 ${
                        snap.showText ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
                    }`}
                >
                    <h2 className="text-2xl md:text-4xl font-black uppercase tracking-[0.16em] text-white drop-shadow-[0_2px_16px_rgba(56,189,248,0.45)]">
                        {title}
                    </h2>
                    {description && (
                        <p className="mt-2.5 max-w-2xl text-xs md:text-base italic text-sky-100/90 font-light tracking-wide leading-relaxed whitespace-pre-wrap">
                            {description}
                        </p>
                    )}
                    <span className="mt-4 text-[10px] md:text-xs font-mono uppercase tracking-[0.25em] text-sky-300/70 animate-pulse">
                        {t('ui.collectible_continue_hint')}
                    </span>
                </div>
            </div>
        );
    }

    const isBoss = isBossIntro && !snap.active;
    const badge = isBoss ? t('ui.boss_encounter') : t('ui.poi_discovered_badge');
    const resolvedBossKey = bossNameKey && bossNameKey !== 'ui.boss'
        ? bossNameKey
        : DataResolver.getBossName(currentSector);
    const title = isBoss
        ? t(resolvedBossKey)
        : (snap.titleKey ? t(snap.titleKey) : '');
    const reaction = isBoss ? '' : (snap.reactionKey ? t(snap.reactionKey) : '');
    const accentDot = isBoss
        ? 'bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.95)]'
        : 'bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.9)]';
    const accentText = isBoss ? 'text-red-400/95' : 'text-amber-400/90';
    const borderColor = isBoss ? 'border-red-500/25' : 'border-amber-500/20';

    return (
        <div className="fixed inset-0 z-[220] pointer-events-none select-none overflow-hidden">
            {/* Soft dark cinematic vignette framing the DoF/Bloom center */}
            <div
                className="absolute inset-0 transition-opacity duration-700"
                style={{
                    background: 'radial-gradient(ellipse at center, rgba(0,0,0,0) 42%, rgba(0,0,0,0.62) 100%)'
                }}
            />

            {/* Top letterbox bar */}
            <div className={`absolute top-0 left-0 right-0 h-[10vh] max-h-24 bg-gradient-to-b from-black via-black/95 to-black/85 border-b ${borderColor} flex items-center justify-between px-6 md:px-12 animate-in slide-in-from-top duration-500`}>
                <div className="flex items-center gap-3">
                    <span className={`w-2 h-2 rounded-full animate-pulse ${accentDot}`} />
                    <span className={`text-[10px] md:text-xs font-black uppercase tracking-[0.35em] ${accentText}`}>
                        {badge}
                    </span>
                </div>
                <span className="text-[10px] md:text-xs font-mono uppercase tracking-widest text-zinc-400/80">
                    {t('ui.poi_skip_hint')}
                </span>
            </div>

            {/* Bottom letterbox bar */}
            <div className={`absolute bottom-0 left-0 right-0 min-h-[14vh] py-4 px-6 md:px-14 bg-gradient-to-t from-black via-black/95 to-black/85 border-t ${borderColor} flex flex-col items-center justify-center text-center animate-in slide-in-from-bottom duration-500`}>
                <h2 className="text-2xl md:text-4xl font-black uppercase tracking-[0.18em] text-white drop-shadow-[0_2px_14px_rgba(0,0,0,0.8)]">
                    {title}
                </h2>
                {reaction && (
                    <p className="mt-2 max-w-2xl text-xs md:text-base italic text-amber-100/85 font-light tracking-wide leading-relaxed">
                        &ldquo;{reaction}&rdquo;
                    </p>
                )}
            </div>
        </div>
    );
};

export default CutsceneOverlay;
