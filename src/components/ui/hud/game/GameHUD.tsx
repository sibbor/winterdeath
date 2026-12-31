import React, { useCallback, useEffect } from 'react';
import { WeaponID } from '../../../../entities/player/CombatTypes';
import { GameSettings } from '../../../../types/StateTypes';
import { HudStore } from '../../../../store/HudStore';
import { useUIEventBridge } from '../../../../hooks/useUIEventBridge';
import { UIEventType } from '../../../../systems/ui/UIEventRingBuffer';

// ============================================================================
// HIGH-PERFORMANCE 2D <canvas> HUD (Zero DOM layout/paint churn in combat!)
// ============================================================================
import { CanvasGameHUD } from './CanvasGameHUD';

// ============================================================================
// DECOUPLED EVENT-ONLY WIDGET OVERLAYS (Idle = hidden / zero DOM cost)
// ============================================================================
import ScreenEffect from './ScreenEffect';
import DiscoveryPopup from './DiscoveryPopup';
import ChallengePopup from './ChallengePopup';
import ChatBubble from './ChatBubble';
import CombatLog from './CombatLog';
import LevelUpBanner from './LevelUpBanner';
import SideBanner from './SideBanner';
import PoiLetterboxOverlay from './PoiLetterboxOverlay';
import { FloatingReloadBar } from './FloatingReloadBar';
import { FloatingDurabilityBars } from './FloatingDurabilityBars';
import NpcDialogueModal from './NpcDialogueModal';
import WaypointIndicator from './WaypointIndicator';

interface GameHUDProps {
    loadout: { primary: WeaponID; secondary: WeaponID; throwable: WeaponID; special: WeaponID };
    weaponLevels?: Record<WeaponID, number>;
    debugMode?: boolean;
    isBossIntro?: boolean;
    isMobileDevice?: boolean;
    onTogglePause?: () => void;
    onToggleMap?: () => void;
    onSelectWeapon?: (slot: string) => void;
    onRotateCamera?: (dir: number) => void;
    onOpenAdventureLog?: (tab?: any, itemId?: string) => void;
    isSideBannerActive?: boolean;
    onSideBannerComplete?: () => void;
    settings?: GameSettings;
}

const NOOP = () => {};

const GameHUD: React.FC<GameHUDProps> = React.memo(({
    loadout,
    isBossIntro = false,
    isMobileDevice = false,
    onSelectWeapon,
    onOpenAdventureLog,
    isSideBannerActive = false,
    onSideBannerComplete,
    settings
}) => {
    useUIEventBridge(useCallback((type, p1) => {
        if (type === UIEventType.HUD_VISIBILITY) {
            HudStore.setHudVisible(p1 === 1);
        }
    }, []));

    useEffect(() => {
        HudStore.setHudVisible(!isSideBannerActive);
    }, [isSideBannerActive]);

    return (
        <div className="absolute inset-0 pointer-events-none">
            {/* SCREEN EFFECTS */}
            <ScreenEffect />

            {/* UNIFIED 2D <canvas> GAMEPLAY HUD (Vitals, Perks, Kills, Currency, Boss, Wave, ActionBar/Vehicle, [E]/[TAP]) */}
            <CanvasGameHUD
                loadout={loadout}
                isMobileDevice={isMobileDevice}
                isBossIntro={isBossIntro}
                isSideBannerActive={isSideBannerActive}
                onSelectWeapon={onSelectWeapon}
            />

            {/* EVENT-DRIVEN OVERLAYS */}
            <ChatBubble />
            <CombatLog />
            <LevelUpBanner />
            <FloatingReloadBar />
            <FloatingDurabilityBars />
            <DiscoveryPopup onOpenAdventureLog={onOpenAdventureLog} settings={settings} />
            <ChallengePopup onOpenAdventureLog={onOpenAdventureLog} settings={settings} />

            {/* SIDE BANNERS (sector intro only — BossIntro uses unified letterbox overlay) */}
            <SideBanner
                active={isSideBannerActive && !isBossIntro}
                onComplete={onSideBannerComplete || NOOP}
                isBossIntro={false}
                isMobileDevice={isMobileDevice}
            />

            {/* UNIFIED CUTSCENE LETTERBOX OVERLAY (POI Discovery + Boss Intro) */}
            <PoiLetterboxOverlay isBossIntro={isBossIntro} />

            {/* NPC DIALOGUE & DIRECTIONAL WAYPOINTS */}
            <WaypointIndicator />
            <NpcDialogueModal />
        </div>
    );
});

export default GameHUD;
