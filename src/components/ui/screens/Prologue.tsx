import React, { useState, useEffect } from 'react';
import { t, getLocale, setLocale as setGlobalLocale } from '../../../utils/i18n';
import { UISounds } from '../../../utils/audio/AudioLib';
import { audioEngine } from '../../../utils/audio/AudioEngine';
import { MusicID } from '../../../utils/audio/AudioTypes';

interface PrologueProps {
    onComplete: () => void;
    isMobileDevice?: boolean;
}

const Prologue: React.FC<PrologueProps> = ({ onComplete, isMobileDevice }) => {
    const [currentPage, setCurrentIndex] = useState(0);
    // Forces React re-render when locale changes
    const [locale, setLocale] = useState(getLocale());

    useEffect(() => {
        const handleLocaleChange = () => {
            setLocale(getLocale());
        };

        window.addEventListener('locale-changed', handleLocaleChange);
        UISounds.playConfirm();

        audioEngine.playMusic(MusicID.PROLOGUE);

        return () => {
            window.removeEventListener('locale-changed', handleLocaleChange);
            audioEngine.stopMusic();
        };
    }, []);

    const toggleLanguage = () => {
        const current = getLocale();
        const next = current === 'en' ? 'sv' : 'en';

        setGlobalLocale(next);
        UISounds.playClick();
    };

    const prologueData = t('story.prologue') as any[];

    // Safety check if data is missing
    if (!prologueData || !Array.isArray(prologueData)) {
        return (
            <div className="fixed inset-0 bg-black flex items-center justify-center text-white">
                <button onClick={onComplete} className="p-4 bg-red-600 uppercase font-black tracking-widest">
                    {t('ui.skip_prologue_error')}
                </button>
            </div>
        );
    }

    const handleNext = () => {
        if (currentPage < prologueData.length - 1) {
            setCurrentIndex(prev => prev + 1);
            UISounds.playConfirm();
        } else {
            handleFinish();
        }
    };

    const handleFinish = () => {
        UISounds.playConfirm();
        onComplete();
    };

    const currentStep = prologueData[currentPage];
    const bubbles: string[] = Array.isArray(currentStep.bubbles) ? currentStep.bubbles : [];

    // Spontaneous, slightly irregular timing & natural tilts so thoughts feel organic
    const thoughtDelays = [1.1, 3.8, 6.7, 9.4];
    const desktopTilts = [-2.2, 1.8, -1.4, 2.0];

    return (
        <div className="fixed inset-0 h-[100dvh] z-[150] flex flex-col justify-between items-center bg-black px-4 sm:px-8 pt-6 sm:pt-10 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-white font-sans select-none overflow-hidden">
            {/* Background Aesthetic */}
            <div className="absolute inset-0 pointer-events-none opacity-25">
                <div className="w-full h-full bg-[radial-gradient(circle_at_center,_transparent_0%,_black_88%)]" />
            </div>

            {/* ============================================================
                MAIN CONTENT ZONE (Flex-1 so bottom controls NEVER move)
               ============================================================ */}
            <div className="relative z-10 flex-1 min-h-0 w-full max-w-5xl flex flex-col items-center justify-center text-center">
                {/* Game Title Design (Only on first step, compact enough for mobile & PC) */}
                {currentPage === 0 && (
                    <div className="flex flex-col items-center mb-3 sm:mb-6 animate-title-drop select-none pointer-events-none text-5xl sm:text-7xl md:text-8xl font-mono shrink-0">
                        <h1 className="text-white leading-none">
                            {t('ui.game_title_1')}
                        </h1>
                        <h1 className="text-red-600 leading-[0.88]">
                            {t('ui.game_title_2')}
                        </h1>
                    </div>
                )}

                {/* Header / Overlay */}
                <div className="flex flex-col items-center gap-1.5 sm:gap-2 mb-4 sm:mb-6 shrink-0">
                    <h2 className="text-red-600 font-mono font-bold tracking-[0.2em] text-sm sm:text-lg md:text-xl uppercase animate-pulse">
                        {currentStep.overlay}
                    </h2>
                    <div className="h-1 w-20 sm:w-24 bg-red-600 mx-auto rounded-full" />
                </div>

                {/* Narrative Text + Desktop Side Thought Bubbles */}
                <div className="relative w-full flex items-center justify-center px-2 sm:px-6 min-h-[120px] sm:min-h-[180px]">
                    <p
                        key={currentPage}
                        className={`max-w-xl ${isMobileDevice ? 'text-base sm:text-lg' : 'text-lg sm:text-2xl md:text-3xl'} font-light font-mono italic leading-relaxed z-20 animate-narrative-fade text-gray-100`}
                    >
                        "{currentStep.narrative}"
                    </p>

                    {/* DESKTOP THOUGHT BUBBLES (Side-floating spontaneous inner monologue, hidden on mobile) */}
                    {!isMobileDevice && bubbles.length > 0 && (
                        <div className="hidden md:block absolute inset-0 pointer-events-none">
                            {bubbles.map((bubble: string, i: number) => {
                                const isLeft = i % 2 === 0;
                                const topPercent = bubbles.length === 1 ? 25 : (i === 0 ? 4 : Math.min(68, 12 + i * 38));
                                const delay = thoughtDelays[i % thoughtDelays.length];
                                const tilt = desktopTilts[i % desktopTilts.length];
                                return (
                                    <div
                                        key={`desk-${currentPage}-${i}`}
                                        className={`absolute z-30 w-[210px] lg:w-[250px] bg-zinc-950/90 text-gray-100 px-5 py-4 rounded-[1.75rem] border border-white/20 backdrop-blur-md shadow-[0_12px_36px_rgba(0,0,0,0.85)] animate-thought-spontaneous
                                            ${isLeft ? 'left-0 lg:left-2' : 'right-0 lg:right-2'}
                                        `}
                                        style={{
                                            top: `${topPercent}%`,
                                            animationDelay: `${delay}s`,
                                            opacity: 0,
                                            ['--thought-tilt' as any]: `${tilt}deg`,
                                        }}
                                    >
                                        <p className="text-xs lg:text-sm font-mono italic font-semibold tracking-wide leading-snug text-gray-100">
                                            "{bubble}"
                                        </p>
                                        {/* Trailing thought dots */}
                                        <div
                                            className={`absolute -bottom-2.5 w-3.5 h-3.5 bg-zinc-950/90 rounded-full border border-white/20 animate-thought-dot-1 ${isLeft ? 'right-8' : 'left-8'}`}
                                            style={{ animationDelay: `${delay}s` }}
                                        />
                                        <div
                                            className={`absolute -bottom-5 w-2 h-2 bg-zinc-950/75 rounded-full border border-white/15 animate-thought-dot-2 ${isLeft ? 'right-12' : 'left-12'}`}
                                            style={{ animationDelay: `${delay}s` }}
                                        />
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>

            {/* ============================================================
                MOBILE THOUGHT BUBBLES (Rise smoothly from bottom, 100% readable)
               ============================================================ */}
            {bubbles.length > 0 && (
                <div className={`${isMobileDevice ? 'flex' : 'flex md:hidden'} relative z-30 w-full max-w-sm h-[76px] shrink-0 items-end justify-center pointer-events-none mb-2`}>
                    {bubbles.map((bubble: string, i: number) => {
                        const delay = thoughtDelays[i % thoughtDelays.length];
                        return (
                            <div
                                key={`mob-${currentPage}-${i}`}
                                className="absolute bottom-1 left-1/2 -translate-x-1/2 w-[92%] bg-zinc-950/95 text-gray-100 px-4 py-2.5 rounded-2xl border border-white/20 shadow-[0_8px_28px_rgba(0,0,0,0.9)] text-center animate-thought-mobile-rise"
                                style={{
                                    animationDelay: `${delay}s`,
                                    opacity: 0,
                                }}
                            >
                                <p className="text-xs sm:text-sm font-mono italic font-semibold tracking-wide leading-snug text-gray-100">
                                    "{bubble}"
                                </p>
                                {/* Subtle thought dots beneath */}
                                <div className="flex justify-center gap-1.5 mt-1 opacity-60">
                                    <span className="w-1.5 h-1.5 rounded-full bg-white/50" />
                                    <span className="w-1 h-1 rounded-full bg-white/35" />
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* ============================================================
                FIXED BOTTOM FOOTER (Same position on every page, above paging)
               ============================================================ */}
            <div className="relative z-40 shrink-0 w-full max-w-md flex flex-col items-center pt-2">
                {/* Continue / Begin Button */}
                <button
                    onClick={handleNext}
                    className={`group relative ${isMobileDevice ? 'px-10 py-3.5 min-w-[220px]' : 'px-14 py-4 min-w-[260px]'} bg-white text-black border-4 border-black transition-transform duration-200 hover:scale-105 active:scale-95 rounded-full overflow-hidden shadow-[0_0_28px_rgba(255,255,255,0.12)]`}
                >
                    <span className={`${isMobileDevice ? 'text-base' : 'text-lg sm:text-xl'} font-bold tracking-[0.2em] uppercase relative z-10`}>
                        {currentPage === prologueData.length - 1 ? t('ui.begin') : t('ui.continue')}
                    </span>
                </button>

                {/* Language & Skip Row — Always directly under Continue, above Paging */}
                <div className="flex justify-center items-center w-full gap-x-8 sm:gap-x-10 text-gray-400 uppercase text-[11px] sm:text-xs font-bold font-mono mt-4">
                    <button
                        onClick={toggleLanguage}
                        className="flex-1 text-right hover:text-white transition-colors duration-200 tracking-[0.2em] whitespace-nowrap py-1"
                    >
                        {t('ui.language')}: {locale.toUpperCase()}
                    </button>
                    <button
                        onClick={handleFinish}
                        className="flex-1 text-left hover:text-white transition-colors duration-200 tracking-[0.2em] whitespace-nowrap py-1"
                    >
                        {t('ui.skip')}
                    </button>
                </div>

                {/* Paging Indicator — Always anchored at the very bottom */}
                <div className="flex items-center justify-center gap-2.5 sm:gap-3 mt-4 sm:mt-5">
                    {prologueData.map((_, i) => (
                        <button
                            key={i}
                            onClick={() => {
                                UISounds.playConfirm();
                                setCurrentIndex(i);
                            }}
                            className={`h-2 transition-all duration-500 rounded-full cursor-pointer hover:bg-gray-400 ${i === currentPage ? 'w-10 sm:w-12 bg-white' : 'w-3.5 sm:w-4 bg-gray-800'}`}
                            aria-label={t('ui.go_to_story_point', { num: i + 1 })}
                        />
                    ))}
                </div>
            </div>

            <style>{`
                @keyframes title-drop {
                    0% {
                        opacity: 0;
                        transform: translateY(-32px) scale(1.06);
                    }
                    100% {
                        opacity: 1;
                        transform: translateY(0) scale(1);
                    }
                }
                .animate-title-drop {
                    animation: title-drop 1.2s cubic-bezier(0.22, 1, 0.36, 1) forwards;
                }

                @keyframes narrative-fade {
                    0% {
                        opacity: 0;
                        transform: translateY(10px);
                    }
                    100% {
                        opacity: 1;
                        transform: translateY(0);
                    }
                }
                .animate-narrative-fade {
                    animation: narrative-fade 1.4s cubic-bezier(0.22, 1, 0.36, 1) forwards;
                }

                /* Desktop: spontaneous elastic thought pop + gentle inner-monologue float */
                @keyframes thought-spontaneous {
                    0% {
                        opacity: 0;
                        transform: translateY(22px) scale(0.76) rotate(calc(var(--thought-tilt, 0deg) * 2));
                    }
                    10% {
                        opacity: 1;
                        transform: translateY(-4px) scale(1.03) rotate(var(--thought-tilt, 0deg));
                    }
                    16% {
                        opacity: 1;
                        transform: translateY(0px) scale(1.0) rotate(var(--thought-tilt, 0deg));
                    }
                    48% {
                        opacity: 1;
                        transform: translateY(-6px) scale(1.005) rotate(calc(var(--thought-tilt, 0deg) * 0.6));
                    }
                    82% {
                        opacity: 0.96;
                        transform: translateY(-10px) scale(1.0) rotate(var(--thought-tilt, 0deg));
                    }
                    100% {
                        opacity: 0;
                        transform: translateY(-22px) scale(0.94) rotate(calc(var(--thought-tilt, 0deg) * 0.5));
                    }
                }
                .animate-thought-spontaneous {
                    animation: thought-spontaneous 5.8s cubic-bezier(0.16, 1, 0.3, 1) forwards;
                    will-change: transform, opacity;
                }

                /* Mobile: rises smoothly from the bottom above the controls */
                @keyframes thought-mobile-rise {
                    0% {
                        opacity: 0;
                        transform: translate(-50%, 28px) scale(0.9);
                    }
                    14% {
                        opacity: 1;
                        transform: translate(-50%, 0px) scale(1.01);
                    }
                    20% {
                        opacity: 1;
                        transform: translate(-50%, 0px) scale(1);
                    }
                    82% {
                        opacity: 1;
                        transform: translate(-50%, -4px) scale(1);
                    }
                    100% {
                        opacity: 0;
                        transform: translate(-50%, -16px) scale(0.96);
                    }
                }
                .animate-thought-mobile-rise {
                    animation: thought-mobile-rise 3.4s cubic-bezier(0.16, 1, 0.3, 1) forwards;
                    will-change: transform, opacity;
                }
            `}</style>
        </div>
    );
};

export default Prologue;
