import React, { useCallback, memo } from 'react';
import { GameCanvasProps } from '../../types/CanvasTypes';
import { GameSessionUiState } from './useGameSessionState';
import TouchController from '../../components/ui/hud/game/TouchController';
import DialogueUI from '../../components/ui/hud/game/DialogueUI';

// Zero-GC: Static empty function to prevent allocation and VDOM thrashing on every render
const _NOOP = () => { };

// Zero-GC: Static styles extracted from the render loop to prevent VDOM diffing overhead
const STATIC_STYLES = `
@keyframes fadeIn {
    0% { opacity: 0; }
    100% { opacity: 1; }
}
@keyframes narrative-fade {
    0% { opacity: 0; }
    20% { opacity: 1; }
    80% { opacity: 1; }
    100% { opacity: 0; }
}
@keyframes glitch {
    0% { transform: translate(0) }
    20% { transform: translate(-2px, 2px) }
    40% { transform: translate(-2px, -2px) }
    60% { transform: translate(2px, 2px) }
    80% { transform: translate(2px, -2px) }
    100% { transform: translate(0) }
}
`;

interface GameSessionUIProps {
    refs: any;
    uiState: GameSessionUiState;
    gameProps: GameCanvasProps;
    callbacks: {
        onContinue: () => void;
        onInteract: () => void;
        closeModal: () => void;
        requestPointerLock: () => void;
        triggerCinematicNext: () => void;
        openMap: () => void;
        onPauseToggle: (pause: boolean) => void;
        saveArmory: (newLoadout: any, newLevels: any, newSectorState: any) => void;
        spawnEnemies: (newEnemies: any[]) => void;
        saveSkills: (newStats: any, newSectorState: any) => void;
        changeEnvironment: (weather: any, overrides: any) => void;
    }
}

export const GameSessionUI: React.FC<GameSessionUIProps> = memo(({ refs, uiState, gameProps, callbacks }) => {

    // Zero-GC callback that reads from refs instead of reactive state dependencies
    // This function is only allocated ONCE during the component's lifetime.
    const handleContainerClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
        // Read directly from the mutable ref to avoid dependency re-renders
        const state = refs.stateRef.current;
        const input = refs.engineRef.current?.input;

        if (state?.cinematicActive && (uiState.currentLine || state.currentLine)) {
            e.stopPropagation();
            callbacks.triggerCinematicNext();
            return;
        }

        // Standardized click-to-lock logic.
        if (gameProps.isGameRunning && !gameProps.isMobileDevice && input && !input.state.locked && !state?.isDead) {
            callbacks.requestPointerLock();
        }
    }, [gameProps.isGameRunning, gameProps.isMobileDevice, callbacks, refs, uiState.currentLine]);

    const handlePauseTouch = useCallback(() => {
        callbacks.onPauseToggle(true);
    }, [callbacks]);

    const handleOpenMapTouch = useCallback(() => {
        callbacks.openMap();
    }, [callbacks]);

    return (
        <div className="absolute inset-0 w-full h-full pointer-events-none">
            <style>{STATIC_STYLES}</style>

            {/* Engine canvas mount target + desktop pointer-lock click catcher.
                CRITICAL: containerRef must ALWAYS be rendered — even on mobile.
                If this is inside a mobile conditional, containerRef.current is null
                and initSector() never runs (black screen on iPhone). */}
            <div
                ref={refs.containerRef}
                className={`absolute inset-0 ${gameProps.isMobileDevice ? 'pointer-events-none' : 'pointer-events-auto'}`}
                onClick={!gameProps.isMobileDevice ? handleContainerClick : undefined}
            />

            {/* Mobile Touch Controls 
                VINTERDÖD FIX: Corrected prop name mismatch (isRushing -> isGameRunning).
                Also ensured inputState is safely derived from either the store or the engine ref. */}
            {/* Mobile Controls Overlay (hidden during all cutscenes) */}
            {gameProps.isMobileDevice && gameProps.isGameRunning && !gameProps.isPaused && !uiState.bossIntroActive && !uiState.cinematicActive && !gameProps.isSideBannerActive && (
                <div className="absolute inset-0 pointer-events-none z-[120] animate-hudFadeIn">
                    <TouchController
                        inputState={refs.engineRef.current?.input.state}
                        debugMode={gameProps.debugMode}
                        onPause={() => callbacks.onPauseToggle(true)}
                    />
                </div>
            )}<div ref={refs.chatOverlayRef} className="absolute inset-0 pointer-events-none overflow-hidden z-50" />

            {/* Unified Dialogue Letterboxing + Vignette */}
            {uiState.cinematicActive && (
                <div
                    className="absolute inset-0 z-30 pointer-events-none transition-opacity duration-500"
                    style={{ background: 'radial-gradient(ellipse at center, rgba(0,0,0,0) 42%, rgba(0,0,0,0.62) 100%)' }}
                />
            )}
            <div
                className="absolute top-0 left-0 right-0 bg-black z-40 transition-all duration-700 ease-in-out pointer-events-none border-b border-white/10"
                style={{ height: uiState.cinematicActive ? '10%' : '0%' }}
            />
            <div
                className="absolute bottom-0 left-0 right-0 bg-black z-40 transition-all duration-700 ease-in-out pointer-events-none border-t border-white/10"
                style={{ height: uiState.cinematicActive ? '12%' : '0%' }}
            />

            <DialogueUI
                ref={refs.dialogueRef}
                isMobileDevice={gameProps.isMobileDevice}
                onComplete={callbacks.triggerCinematicNext}
            />
        </div>
    );
});

export default GameSessionUI;
