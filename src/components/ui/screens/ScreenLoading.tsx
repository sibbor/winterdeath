import React, { useState, useEffect, useMemo, useRef } from 'react';
import { t } from '../../../utils/i18n';
import { DataResolver } from '../../../core/data/DataResolver';
import { LoadingProgressStore } from '../../../store/LoadingProgressStore';

interface ScreenLoadingProps {
    sectorIndex: number;
    isCamp?: boolean;
    isInitialBoot?: boolean;
    isPrologue?: boolean;
    isMobileDevice?: boolean;
    isDone?: boolean;
    debugInfo?: any;
}

const ScreenLoading: React.FC<ScreenLoadingProps> = ({ sectorIndex, isCamp, isInitialBoot, isPrologue, isMobileDevice, isDone }) => {
    const tips = useMemo(() => t('tips') as string[], []);
    const [randomTip, setRandomTip] = useState('');

    // Synchronously freeze the active target info while fading out (isDone=true),
    // and IMMEDIATELY reflect the new target on the first frame when a new load begins (!isDone).
    const lastActiveInfoRef = useRef({
        sectorKey: isCamp ? 'sectors.camp_name' : DataResolver.getSectorName(sectorIndex),
        isCamp: !!isCamp,
        isInitialBoot: !!isInitialBoot,
        isPrologue: !!isPrologue
    });

    if (!isDone) {
        lastActiveInfoRef.current = {
            sectorKey: isCamp ? 'sectors.camp_name' : DataResolver.getSectorName(sectorIndex),
            isCamp: !!isCamp,
            isInitialBoot: !!isInitialBoot,
            isPrologue: !!isPrologue
        };
    }

    const displayInfo = lastActiveInfoRef.current;

    // Pick a fresh survivor tip each time a new loading transition begins
    useEffect(() => {
        if (!isDone && tips && Array.isArray(tips) && tips.length > 0) {
            const index = Math.floor(Math.random() * tips.length);
            setRandomTip(tips[index]);
        }
    }, [tips, isDone, sectorIndex, isCamp]);

    // Zero-GC direct DOM updates for the real 0-100% progress bar (never loops)
    const barFillRef = useRef<HTMLDivElement>(null);
    const pctTextRef = useRef<HTMLSpanElement>(null);

    useEffect(() => {
        const applyProgress = (p: number) => {
            if (barFillRef.current) {
                barFillRef.current.style.width = `${p}%`;
            }
            if (pctTextRef.current) {
                pctTextRef.current.textContent = `${p}%`;
            }
        };
        return LoadingProgressStore.subscribe(applyProgress);
    }, []);

    // Sticky "done" state to prevent "double-fade" flickers if flags overlap momentarily
    const [isActuallyDone, setIsActuallyDone] = useState(false);

    useEffect(() => {
        if (isDone) {
            setIsActuallyDone(true);
        } else {
            setIsActuallyDone(false);
        }
    }, [isDone]);

    const isStarting = displayInfo.isInitialBoot || displayInfo.isPrologue;

    return (
        <div
            className={`fixed inset-0 z-[1000] flex flex-col items-center justify-center bg-black text-white font-sans overflow-hidden select-none ease-in-out ${isActuallyDone ? 'opacity-0 scale-105 transition-all duration-1000' : 'opacity-100 scale-100 transition-none'} ${isDone ? 'pointer-events-none' : ''}`}
        >
            {/* Background Aesthetic */}
            <div className="absolute inset-0 opacity-20">
                <div className="w-full h-full bg-[radial-gradient(circle_at_center,_rgba(255,0,0,0.1)_0%,_transparent_70%)]" />
                <div className="absolute bottom-0 left-0 w-full h-1/2 bg-gradient-to-t from-red-900/20 to-transparent" />
            </div>

            <div className={`relative z-10 max-w-2xl w-full px-8 flex flex-col items-center ${isMobileDevice ? 'gap-8' : 'gap-12'}`}>
                {/* Sector Info */}
                <div className="flex flex-col items-center gap-4 text-center">
                    <h4 className="text-red-600 font-mono tracking-[0.2em] uppercase text-sm animate-pulse">
                        {isStarting ? t('ui.starting') : t('ui.loading')}
                    </h4>
                    <h2 className={`${isMobileDevice ? 'text-3xl' : 'text-5xl md:text-6xl'} font-mono tracking-[0.2em] uppercase`}>
                        {isStarting ? (
                            <div className="flex flex-col items-center">
                                <span className="block leading-none">{t('ui.game_title_1')}</span>
                                <span className="block leading-none text-red-600">{t('ui.game_title_2')}</span>
                            </div>
                        ) : (
                            t(displayInfo.sectorKey)
                        )}
                    </h2>
                    <div className="h-1 w-32 bg-red-600 rounded-full mt-2" />

                    {!isStarting && (
                        <p className="text-gray-400 text font-mono max-w-md mt-2">
                            <span className="text-red-500 uppercase tracking-[0.2em] block mb-2">
                                {t('ui.survivor_tip')}
                            </span>
                            <span className="italic">"{randomTip}"</span>
                        </p>
                    )}
                </div>

                {/* Real 0-100% Loading Progress Bar - Döljs helt under Prolog-starten */}
                {!isStarting && (
                    <div className="w-full flex flex-col items-center gap-2">
                        <div className="w-full h-3 bg-gray-900 border border-red-950/60 rounded-full overflow-hidden relative">
                            <div
                                ref={barFillRef}
                                style={{ width: `${LoadingProgressStore.get()}%` }}
                                className="h-full bg-red-600 transition-[width] duration-200 ease-out shadow-[0_0_10px_rgba(220,38,38,0.6)]"
                            />
                        </div>
                        <span
                            ref={pctTextRef}
                            className="text-xs font-mono tracking-[0.25em] text-red-400/90 tabular-nums"
                        >
                            {LoadingProgressStore.get()}%
                        </span>
                    </div>
                )}
            </div>
        </div>
    );
};

export default React.memo(ScreenLoading);
