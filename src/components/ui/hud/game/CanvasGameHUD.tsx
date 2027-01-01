import React, { useEffect, useRef } from 'react';
import { WeaponID, ToolID } from '../../../../entities/player/CombatTypes';
import { WeaponCategoryColors, WeaponCategory } from '../../../../content/weapons';
import { StatusEffectID } from '../../../../types/StatusEffects';
import { PerkCategory, PerkColor } from '../../../../content/perks';
import { HudStore } from '../../../../store/HudStore';
import { DataResolver } from '../../../../core/data/DataResolver';
import { InteractionPromptId, UIEventBridge } from '../../../../systems/ui/UIEventBridge';
import { CutsceneCameraSystem } from '../../../../systems/CutsceneCameraSystem';
import { t } from '../../../../utils/i18n';
import { UISounds } from '../../../../utils/audio/AudioLib';
import { COLORS } from '../../../../utils/ui/ColorUtils';
import { MAX_PASSIVES, MAX_BUFFS, MAX_DEBUFFS } from './HudTypes';

interface CanvasGameHUDProps {
    loadout: { primary: WeaponID; secondary: WeaponID; throwable: WeaponID; special: WeaponID };
    isMobileDevice: boolean;
    isBossIntro: boolean;
    isSideBannerActive: boolean;
    onSelectWeapon?: (slot: string) => void;
}

interface HitRect {
    id: string;
    kind: 'slot' | 'perk' | 'interact';
    x: number;
    y: number;
    w: number;
    h: number;
    slot?: string;
    tooltip?: string;
}

// ============================================================================
// WEAPON ICON IMAGE CACHE (Zero-GC: SVG/PNG strings rasterized once to Image)
// ============================================================================
const _iconImgCache: Map<number, HTMLCanvasElement | HTMLImageElement> = new Map();
const _iconLoading: Set<number> = new Set();

function getWeaponIconImage(weaponId: number): HTMLCanvasElement | HTMLImageElement | null {
    const cached = _iconImgCache.get(weaponId);
    if (cached) return cached;
    if (_iconLoading.has(weaponId)) return null;

    const wData = DataResolver.getWeapons()[weaponId];
    if (!wData || !wData.icon) return null;

    _iconLoading.add(weaponId);
    const img = new Image();
    img.onload = () => {
        // Rasterize once to a pure-white silhouette canvas (matches CSS brightness(0) invert(1)!)
        const w = Math.max(1, img.naturalWidth || 64);
        const h = Math.max(1, img.naturalHeight || 64);
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const octx = off.getContext('2d');
        if (octx) {
            octx.drawImage(img, 0, 0, w, h);
            octx.globalCompositeOperation = 'source-in';
            octx.fillStyle = '#ffffff';
            octx.fillRect(0, 0, w, h);
            _iconImgCache.set(weaponId, off);
        } else {
            _iconImgCache.set(weaponId, img);
        }
        _iconLoading.delete(weaponId);
    };
    img.onerror = () => { _iconLoading.delete(weaponId); };

    if (wData.iconIsPng) {
        img.src = wData.icon;
    } else {
        let svg = wData.icon.trim();
        if (!svg.includes('xmlns=')) {
            svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
        }
        svg = svg.replace(/currentColor/g, '#ffffff');
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    }
    return null;
}

const _perkIconCache = new Map<string, HTMLCanvasElement | HTMLImageElement>();
const _perkIconLoading = new Set<string>();

function getPerkIconImage(src: string): HTMLCanvasElement | HTMLImageElement | null {
    const cached = _perkIconCache.get(src);
    if (cached) return cached;
    if (_perkIconLoading.has(src)) return null;

    _perkIconLoading.add(src);
    const img = new Image();
    img.onload = () => {
        const size = 48;
        const off = document.createElement('canvas');
        off.width = size;
        off.height = size;
        const octx = off.getContext('2d');
        if (octx) {
            octx.drawImage(img, 0, 0, size, size);
            _perkIconCache.set(src, off);
        } else {
            _perkIconCache.set(src, img);
        }
        _perkIconLoading.delete(src);
    };
    img.onerror = () => { _perkIconLoading.delete(src); };
    img.src = src;
    return null;
}

// ============================================================================
// INTERACTION PROMPT LOOKUP (SMI -> Color & Locale Key, Zero-GC)
// ============================================================================
const PROMPT_STYLE: Record<number, { key: string; color: string; border: string; pulse?: boolean }> = {
    [InteractionPromptId.NONE]: { key: 'ui.interact', color: '#ffffff', border: 'rgba(255,255,255,0.35)' },
    [InteractionPromptId.INTERACT]: { key: 'ui.interact', color: '#ffffff', border: 'rgba(255,255,255,0.35)' },
    [InteractionPromptId.ENTER_VEHICLE]: { key: 'ui.enter_vehicle', color: '#60a5fa', border: 'rgba(59,130,246,0.5)' },
    [InteractionPromptId.EXIT_VEHICLE]: { key: 'ui.exit_vehicle', color: '#60a5fa', border: 'rgba(59,130,246,0.5)' },
    [InteractionPromptId.PICKUP_COLLECTIBLE]: { key: 'ui.interact_pickup_collectible', color: '#facc15', border: 'rgba(234,179,8,0.5)' },
    [InteractionPromptId.OPEN_CHEST]: { key: 'ui.interact_open_chest', color: '#fb923c', border: 'rgba(249,115,22,0.5)' },
    [InteractionPromptId.PLANT_EXPLOSIVE]: { key: 'ui.plant_explosives', color: '#ef4444', border: 'rgba(239,68,68,0.6)' },
    [InteractionPromptId.KNOCK_ON_PORT]: { key: 'ui.interact_knock_on_port', color: '#ffffff', border: 'rgba(255,255,255,0.35)' },
    [InteractionPromptId.SKIN_ANIMAL]: { key: 'ui.interact_skin_animal', color: '#fbbf24', border: 'rgba(245,158,11,0.55)' },
    [InteractionPromptId.FISH]: { key: 'ui.interact_fish', color: '#38bdf8', border: 'rgba(56,189,248,0.55)' },
    [InteractionPromptId.FISHING_BITE]: { key: 'ui.interact_fishing_bite', color: '#34d399', border: 'rgba(52,211,153,0.75)', pulse: true },
    [InteractionPromptId.TALK_NPC]: { key: 'ui.interact_talk_npc', color: '#ffffff', border: 'rgba(255,255,255,0.45)' },
    [InteractionPromptId.NPC_QUEST]: { key: 'ui.interact_npc_quest', color: '#c084fc', border: 'rgba(168,85,247,0.65)' },
    [InteractionPromptId.PICKUP_QUEST_ITEM]: { key: 'ui.interact_pickup_quest_item', color: '#c084fc', border: 'rgba(168,85,247,0.65)' },
    [InteractionPromptId.PICKUP_SPECIAL_WEAPON]: { key: 'ui.interact_pickup_special_weapon', color: '#c084fc', border: 'rgba(168,85,247,0.75)', pulse: true },
    [InteractionPromptId.UPGRADE_WEAPONS]: { key: 'ui.interact_upgrade_weapons', color: '#facc15', border: 'rgba(234,179,8,0.65)' },
    [InteractionPromptId.UPGRADE_SKILLS]: { key: 'ui.interact_upgrade_skills', color: '#c084fc', border: 'rgba(168,85,247,0.65)' },
};

function drawRoundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

export const CanvasGameHUD: React.FC<CanvasGameHUDProps> = React.memo(({
    loadout,
    isMobileDevice,
    isBossIntro,
    isSideBannerActive,
    onSelectWeapon
}) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    // Props synced to refs so the rAF loop never tears down on prop updates
    const propsRef = useRef({ loadout, isMobileDevice, isBossIntro, isSideBannerActive, onSelectWeapon });
    propsRef.current = { loadout, isMobileDevice, isBossIntro, isSideBannerActive, onSelectWeapon };

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d', { alpha: true });
        if (!ctx) return;

        // Pre-warm weapon icons
        const warmIcons = () => {
            const lo = propsRef.current.loadout;
            getWeaponIconImage(lo.primary);
            getWeaponIconImage(lo.secondary);
            getWeaponIconImage(lo.throwable);
            getWeaponIconImage(lo.special);
            getWeaponIconImage(ToolID.RADIO);
        };
        warmIcons();

        // Live state refs
        let poiCinematic = false;
        const unsubPoi = CutsceneCameraSystem.subscribePoiOverlay(s => { poiCinematic = s.active; });

        // Fast-stream telemetry mirror (Zero-GC)
        const live = {
            hp: 100, maxHp: 100, hpTrail: 1,
            stamina: 100, maxStamina: 100,
            xp: 0, nextXp: 1000,
            ammo: 0, reloadProgress: 1,
            hasCriticalHp: false,
            kills: 0,
            scrap: 0, scrapPulse: 0,
            sp: 0, spPulse: 0,
            ammoLowPulse: 0,
            xpShimmer: 0,
            bossHpP: 1, bossTrailP: 1, bossAlpha: 0,
            waveActive: false, waveName: '', waveProgress: 0, waveTrail: 1, waveKills: 0, waveTarget: 0, waveAlpha: 0, waveKilledTimer: 0,
            waveIndicatorActive: false, waveIndicatorAngle: 0,
            isDriving: false, vehicleSpeed: 0, throttleState: 0, isSkidding: false,
            interactionActive: false, interactionId: InteractionPromptId.NONE, interactionLabel: '',
            hudAlpha: 1,
            activeWeaponPrev: -1 as number,
            slotShimmer: new Float32Array(5),
        };

        // Sync initial values from HudStore
        const initState = HudStore.getState();
        live.hp = initState.hp;
        live.maxHp = Math.max(1, initState.maxHp);
        live.stamina = initState.stamina;
        live.maxStamina = Math.max(1, initState.maxStamina);
        live.xp = initState.currentXp;
        live.nextXp = Math.max(1, initState.nextLevelXp);
        live.kills = initState.kills;
        live.scrap = initState.scrap;
        live.sp = initState.spEarned;
        live.isDriving = initState.isDriving;
        live.activeWeaponPrev = initState.activeWeapon;

        const unsubFast = HudStore.subscribeFastUpdate((data: any) => {
            if (data.hp !== undefined) live.hp = data.hp;
            if (data.maxHp !== undefined) live.maxHp = Math.max(1, data.maxHp);
            if (data.hasCriticalHp !== undefined) live.hasCriticalHp = !!data.hasCriticalHp;
            if (data.stamina !== undefined) live.stamina = data.stamina;
            if (data.maxStamina !== undefined) live.maxStamina = Math.max(1, data.maxStamina);
            if (data.currentXp !== undefined) live.xp = data.currentXp;
            if (data.nextLevelXp !== undefined) live.nextXp = Math.max(1, data.nextLevelXp);
            if (data.ammo !== undefined && data.ammo !== null) live.ammo = data.ammo;
            if (data.reloadProgress !== undefined) live.reloadProgress = data.reloadProgress;
            if (data.bossHpP !== undefined && data.bossHpP >= 0) live.bossHpP = Math.max(0, Math.min(1, data.bossHpP));
            if (data.kills !== undefined) live.kills = data.kills;
            if (data.scrap !== undefined) {
                if (data.scrap > live.scrap && live.scrap > 0) {
                    live.scrapPulse = 1.0;
                    UISounds.playPickUp();
                }
                live.scrap = data.scrap;
            }
            if (data.spEarned !== undefined) {
                if (data.spEarned > live.sp && live.sp >= 0) {
                    live.spPulse = 1.0;
                    UISounds.playPickUp();
                }
                live.sp = data.spEarned;
            }
            if (data.isDriving !== undefined) live.isDriving = !!data.isDriving;
            if (data.vehicleSpeed !== undefined) live.vehicleSpeed = data.vehicleSpeed;
            if (data.throttleState !== undefined) live.throttleState = data.throttleState;
            if (data.isSkidding !== undefined) live.isSkidding = !!data.isSkidding;

            if (data.waveActive !== undefined) {
                if (data.waveActive) {
                    live.waveActive = true;
                    live.waveKilledTimer = 0;
                    if (data.waveName !== undefined) live.waveName = data.waveName;
                    if (data.waveProgress !== undefined) live.waveProgress = data.waveProgress;
                    if (data.waveKills !== undefined) live.waveKills = data.waveKills;
                    if (data.waveTarget !== undefined) live.waveTarget = data.waveTarget;
                } else if (data.forceReset) {
                    live.waveActive = false;
                    live.waveAlpha = 0;
                    live.waveKilledTimer = 0;
                } else if (live.waveActive) {
                    live.waveActive = false;
                    live.waveKilledTimer = 1.5;
                }
            }
            if (data.waveIndicatorActive !== undefined) live.waveIndicatorActive = !!data.waveIndicatorActive;
            if (data.waveIndicatorAngle !== undefined) live.waveIndicatorAngle = data.waveIndicatorAngle;

            if (data.interactionActive !== undefined) live.interactionActive = !!data.interactionActive;
            if (data.interactionId !== undefined) live.interactionId = data.interactionId;
            if (data.interactionLabel !== undefined) live.interactionLabel = data.interactionLabel;
        });

        // Interactive hitboxes rebuilt each frame using a fixed Zero-GC pool (0 object allocs/frame!)
        const MAX_HIT_RECTS = 32;
        const hitRects: HitRect[] = new Array(MAX_HIT_RECTS);
        for (let i = 0; i < MAX_HIT_RECTS; i++) {
            hitRects[i] = { id: '', kind: 'slot', x: 0, y: 0, w: 0, h: 0, slot: undefined, tooltip: undefined };
        }
        let hitRectCount = 0;
        const pushHitRect = (id: string, kind: 'slot' | 'perk' | 'interact', x: number, y: number, w: number, h: number, slot?: string, tooltip?: string) => {
            if (hitRectCount >= MAX_HIT_RECTS) return;
            const r = hitRects[hitRectCount++];
            r.id = id; r.kind = kind; r.x = x; r.y = y; r.w = w; r.h = h; r.slot = slot; r.tooltip = tooltip;
        };

        // Pre-allocated 5-slot array (Zero-GC)
        const slotEntries = [
            { slot: '1', type: 0 as number },
            { slot: '2', type: 0 as number },
            { slot: '3', type: 0 as number },
            { slot: '4', type: 0 as number },
            { slot: '5', type: ToolID.RADIO as number }
        ];

        // Cached static uppercase strings & numeric string caches (0 t()/String() churn at 60Hz!)
        const lblKills = t('ui.kills').toUpperCase();
        const lblSp = t('ui.sp').toUpperCase();
        const lblScrap = t('ui.scrap').toUpperCase();
        const lblSpeedUnit = t('ui.speed_unit').toUpperCase();
        const lblLocated = t('ui.located').toUpperCase();
        const lblTap = t('ui.tap').toUpperCase();
        const lblWaveCleared = (t('ui.wave_cleared') || 'WAVE CLEARED').toUpperCase();
        const perkTipCache = new Map<number, string>();
        const weaponTipCache = new Map<number, string>();

        let cHpVal = -1, cMaxHpVal = -1, cHpText = '';
        let cStVal = -1, cMaxStVal = -1, cStText = '';
        let cKillsVal = -1, cKillsText = '0';
        let cScrapVal = -1, cScrapText = '0';
        let cSpVal = -1, cSpText = '0';
        let cTipKey = '', cTipViewW = 0, cTipTitle = '', cTipLines: string[] = [], cTipWidest = 0;

        let hoveredId: string | null = null;
        let hoveredKind: 'slot' | 'perk' | 'interact' | null = null;
        let hoveredTooltip: string | null = null;
        let hoveredX = 0;
        let hoveredY = 0;
        let hoveredBottom = 0;
        let pressedId: string | null = null;
        let mobileTooltipTimer = 0;

        const findHit = (cx: number, cy: number): HitRect | null => {
            for (let i = hitRectCount - 1; i >= 0; i--) {
                const r = hitRects[i];
                if (cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h) return r;
            }
            return null;
        };

        // Ignore pointer events if a modal overlay (z >= 150) is covering the canvas
        const isPointerOnHudLayer = (e: Event): boolean => {
            const target = e.target as HTMLElement | null;
            if (!target) return true;
            // Allow if clicking on the game canvas or body/root, block if clicking inside a modal/button overlay
            if (target.closest('button, input, select, textarea, [data-modal-root="true"]')) return false;
            return true;
        };

        const onPointerMove = (e: PointerEvent) => {
            if (propsRef.current.isMobileDevice) return;
            if (live.hudAlpha < 0.2 && !live.interactionActive) {
                if (hoveredId) { hoveredId = null; hoveredTooltip = null; document.body.style.cursor = ''; }
                return;
            }
            const hit = findHit(e.clientX, e.clientY);
            if (hit && isPointerOnHudLayer(e)) {
                hoveredId = hit.id;
                hoveredKind = hit.kind;
                hoveredTooltip = hit.tooltip || null;
                hoveredX = hit.x + hit.w * 0.5;
                hoveredY = hit.y;
                hoveredBottom = hit.y + hit.h;
                document.body.style.cursor = hit.kind === 'perk' ? 'help' : 'pointer';
            } else if (hoveredId !== null) {
                hoveredId = null;
                hoveredKind = null;
                hoveredTooltip = null;
                document.body.style.cursor = '';
            }
        };

        const onPointerDown = (e: PointerEvent) => {
            if (!isPointerOnHudLayer(e)) return;
            const hit = findHit(e.clientX, e.clientY);
            if (!hit) return;

            e.stopPropagation();
            if (e.cancelable) e.preventDefault();
            pressedId = hit.id;

            if (hit.kind === 'slot' && hit.slot) {
                const slotIdx = Number(hit.slot) - 1;
                if (slotIdx >= 0 && slotIdx < 5) live.slotShimmer[slotIdx] = 1.0;
                propsRef.current.onSelectWeapon?.(hit.slot);
                UISounds.playClick();
            } else if (hit.kind === 'interact') {
                UIEventBridge.setInteractionTrigger(true);
                UISounds.playClick();
            } else if (hit.kind === 'perk' && hit.tooltip) {
                hoveredId = hit.id;
                hoveredKind = hit.kind;
                hoveredTooltip = hit.tooltip;
                hoveredX = hit.x + hit.w * 0.5;
                hoveredY = hit.y;
                hoveredBottom = hit.y + hit.h;
                mobileTooltipTimer = 2.2;
            }
        };

        const onPointerUp = () => {
            if (pressedId === 'interact') {
                UIEventBridge.setInteractionTrigger(false);
            }
            pressedId = null;
        };

        window.addEventListener('pointermove', onPointerMove, { passive: true });
        window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: false });
        window.addEventListener('pointerup', onPointerUp, { passive: true });
        window.addEventListener('pointercancel', onPointerUp, { passive: true });

        // Resize handler + cached linear gradients (0 createLinearGradient() calls per frame!)
        let viewW = window.innerWidth;
        let viewH = window.innerHeight;
        let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        let topG: CanvasGradient | null = null;
        let botG: CanvasGradient | null = null;
        let bossG: CanvasGradient | null = null;
        let topGH = 120;
        let botGH = 165;
        let wasCleared = false;

        const rebuildGradients = () => {
            const mobile = propsRef.current.isMobileDevice;
            topGH = mobile ? 80 : 120;
            botGH = mobile ? 110 : 165;
            topG = ctx.createLinearGradient(0, 0, 0, topGH);
            topG.addColorStop(0, 'rgba(0,0,0,0.72)');
            topG.addColorStop(1, 'rgba(0,0,0,0)');

            botG = ctx.createLinearGradient(0, viewH - botGH, 0, viewH);
            botG.addColorStop(0, 'rgba(0,0,0,0)');
            botG.addColorStop(1, 'rgba(0,0,0,0.82)');

            const bW = mobile ? 250 : 500;
            const bX = (viewW - bW) * 0.5;
            bossG = ctx.createLinearGradient(bX, 0, bX + bW, 0);
            bossG.addColorStop(0, '#b91c1c');
            bossG.addColorStop(1, '#ef4444');
        };

        const resize = () => {
            viewW = window.innerWidth;
            viewH = window.innerHeight;
            dpr = Math.min(window.devicePixelRatio || 1, 1.5);
            canvas.width = Math.max(1, Math.floor(viewW * dpr));
            canvas.height = Math.max(1, Math.floor(viewH * dpr));
            rebuildGradients();
            wasCleared = false;
        };
        resize();
        window.addEventListener('resize', resize);

        // Main 2D Canvas Render Loop
        let rafId = 0;
        let lastTs = performance.now();

        const render = (ts: number) => {
            rafId = requestAnimationFrame(render);
            const dt = Math.min(0.05, (ts - lastTs) * 0.001);
            lastTs = ts;
            const tSec = ts * 0.001;

            const state = HudStore.getState();
            const { loadout: lo, isMobileDevice: mobile, isBossIntro: bossIntro, isSideBannerActive: sideBanner } = propsRef.current;

            // Detect weapon switch via keyboard [1-5] for slot shimmer
            if (state.activeWeapon !== live.activeWeaponPrev) {
                live.activeWeaponPrev = state.activeWeapon;
                const slots = [lo.primary, lo.secondary, lo.throwable, lo.special, ToolID.RADIO];
                const idx = slots.indexOf(state.activeWeapon);
                if (idx >= 0) live.slotShimmer[idx] = 1.0;
            }

            // Smooth timers & trails
            const hpRatio = live.maxHp > 0 ? Math.max(0, Math.min(1, live.hp / live.maxHp)) : 0;
            live.hpTrail += (hpRatio - live.hpTrail) * Math.min(1, dt * 4.5);
            live.bossTrailP += (live.bossHpP - live.bossTrailP) * Math.min(1, dt * 3.2);
            const waveRem = Math.max(0, Math.min(1, 1.0 - live.waveProgress));
            live.waveTrail += (waveRem - live.waveTrail) * Math.min(1, dt * 3.5);

            if (live.scrapPulse > 0) live.scrapPulse = Math.max(0, live.scrapPulse - dt * 2.2);
            if (live.spPulse > 0) live.spPulse = Math.max(0, live.spPulse - dt * 2.2);
            if (live.ammoLowPulse > 0) live.ammoLowPulse = Math.max(0, live.ammoLowPulse - dt * 2.5);
            if (live.xpShimmer > 0) live.xpShimmer = Math.max(0, live.xpShimmer - dt * 1.5);
            if (mobileTooltipTimer > 0) {
                mobileTooltipTimer -= dt;
                if (mobileTooltipTimer <= 0) { hoveredId = null; hoveredTooltip = null; }
            }
            for (let i = 0; i < 5; i++) {
                if (live.slotShimmer[i] > 0) live.slotShimmer[i] = Math.max(0, live.slotShimmer[i] - dt * 2.4);
            }

            // Cutscene / Visibility fade
            const showMain = state.hudVisible && !sideBanner && !state.dialogueCinematicActive && !bossIntro && !poiCinematic && !state.isDead && !state.isDisoriented;
            const targetAlpha = showMain ? 1.0 : 0.0;
            live.hudAlpha += (targetAlpha - live.hudAlpha) * Math.min(1, dt * 7.5);

            // Boss & Wave alpha
            const showBoss = !bossIntro && state.bossActive && !state.bossDefeated;
            live.bossAlpha += ((showBoss ? 1 : 0) - live.bossAlpha) * Math.min(1, dt * (showBoss ? 5.0 : 2.5));
            if (live.waveKilledTimer > 0) live.waveKilledTimer = Math.max(0, live.waveKilledTimer - dt);
            const showWave = live.waveActive || live.waveKilledTimer > 0;
            live.waveAlpha += ((showWave ? 1 : 0) - live.waveAlpha) * Math.min(1, dt * (showWave ? 6.0 : 2.8));

            // Fast skip when HUD is completely hidden (cutscenes/menus/death -> 0% canvas fill-rate!)
            const anythingVisible = live.hudAlpha > 0.01 || live.bossAlpha > 0.01 || (live.interactionActive && !state.dialogueCinematicActive && !poiCinematic);
            if (!anythingVisible) {
                hitRectCount = 0;
                if (!wasCleared) {
                    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                    ctx.clearRect(0, 0, viewW, viewH);
                    wasCleared = true;
                }
                return;
            }
            wasCleared = false;

            // Clear frame
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, viewW, viewH);
            hitRectCount = 0;

            if (live.hudAlpha > 0.01) {
                ctx.save();
                ctx.globalAlpha = live.hudAlpha;

                // Subtle top & bottom readability vignettes (pre-cached gradients)
                if (topG) {
                    ctx.fillStyle = topG;
                    ctx.fillRect(0, 0, viewW, topGH);
                }
                if (botG) {
                    ctx.fillStyle = botG;
                    ctx.fillRect(0, viewH - botGH, viewW, botGH);
                }

                // ============================================================
                // 1. TOP-LEFT: VITALS (HP, Stamina, XP)
                // ============================================================
                const padX = mobile ? 16 : 32;
                const padY = mobile ? 16 : 32;
                const vitalsW = mobile ? 160 : 320;
                const hpH = mobile ? 16 : 24;
                const stH = mobile ? 11 : 15;
                const xpH = 4;

                // HP bar background
                ctx.fillStyle = 'rgba(0,0,0,0.68)';
                ctx.fillRect(padX, padY, vitalsW, hpH);
                // HP damage trail
                if (live.hpTrail > hpRatio) {
                    ctx.fillStyle = 'rgba(251,146,60,0.55)';
                    ctx.fillRect(padX, padY, vitalsW * live.hpTrail, hpH);
                }
                // HP fill
                const critPulse = live.hasCriticalHp ? (0.65 + 0.35 * Math.sin(tSec * 10)) : 1.0;
                ctx.fillStyle = live.hasCriticalHp ? `rgba(239,68,68,${critPulse})` : '#dc2626';
                ctx.fillRect(padX, padY, vitalsW * hpRatio, hpH);
                ctx.strokeStyle = 'rgba(255,255,255,0.22)';
                ctx.lineWidth = 1;
                ctx.strokeRect(padX + 0.5, padY + 0.5, vitalsW - 1, hpH - 1);

                // HP value only (cached string — 0 allocs when unchanged!)
                const curHpInt = Math.ceil(live.hp);
                if (curHpInt !== cHpVal || live.maxHp !== cMaxHpVal) {
                    cHpVal = curHpInt; cMaxHpVal = live.maxHp;
                    cHpText = `${curHpInt} / ${live.maxHp}`;
                }
                ctx.font = mobile ? '700 10px monospace' : '700 12px monospace';
                ctx.fillStyle = '#ffffff';
                ctx.textBaseline = 'middle';
                ctx.textAlign = 'right';
                ctx.fillText(cHpText, padX + vitalsW - 6, padY + hpH * 0.5);

                // Stamina bar
                const stY = padY + hpH + 4;
                const stRatio = live.maxStamina > 0 ? Math.max(0, Math.min(1, live.stamina / live.maxStamina)) : 0;
                ctx.fillStyle = 'rgba(0,0,0,0.68)';
                ctx.fillRect(padX, stY, vitalsW, stH);
                ctx.fillStyle = live.stamina < 30 ? '#f59e0b' : '#3b82f6';
                ctx.fillRect(padX, stY, vitalsW * stRatio, stH);
                ctx.strokeStyle = 'rgba(255,255,255,0.18)';
                ctx.strokeRect(padX + 0.5, stY + 0.5, vitalsW - 1, stH - 1);

                // Stamina value only (cached string — 0 allocs when unchanged!)
                const curStInt = Math.ceil(live.stamina);
                const curMaxStInt = Math.round(live.maxStamina);
                if (curStInt !== cStVal || curMaxStInt !== cMaxStVal) {
                    cStVal = curStInt; cMaxStVal = curMaxStInt;
                    cStText = `${curStInt} / ${curMaxStInt}`;
                }
                ctx.font = mobile ? '700 8px monospace' : '700 10px monospace';
                ctx.fillStyle = 'rgba(255,255,255,0.92)';
                ctx.textAlign = 'right';
                ctx.fillText(cStText, padX + vitalsW - 6, stY + stH * 0.5);

                // XP bar
                const xpY = stY + stH + 4;
                const xpRatio = live.nextXp > 0 ? Math.max(0, Math.min(1, live.xp / live.nextXp)) : 0;
                ctx.fillStyle = 'rgba(0,0,0,0.6)';
                ctx.fillRect(padX, xpY, vitalsW, xpH);
                ctx.fillStyle = '#a855f7';
                ctx.fillRect(padX, xpY, vitalsW * xpRatio, xpH);

                // ============================================================
                // 2. TOP-LEFT (BELOW VITALS): PERKS / BUFFS / DEBUFFS
                // ============================================================
                let perkX = padX;
                const perkY = xpY + xpH + 10;
                const perkSize = mobile ? 30 : 38;
                const perkGap = 6;

                const drawPerkBadge = (id: StatusEffectID, isPassive: boolean, progress: number, color: string) => {
                    const key = `perk_${id}_${isPassive ? 'p' : 'a'}`;
                    const isHov = hoveredId === key;
                    const perksMap = DataResolver.getPerks();
                    const iconSrc = perksMap[id]?.icon || `${import.meta.env.BASE_URL}assets/icons/ui/popup_perk.svg`;
                    let tip = perkTipCache.get(id);
                    if (tip === undefined) {
                        const nameKey = DataResolver.getPerkName(id);
                        const descKey = DataResolver.getPerkDescription(id);
                        tip = nameKey ? `${t(nameKey)}\n${t(descKey)}` : String(id);
                        perkTipCache.set(id, tip);
                    }

                    ctx.save();
                    ctx.fillStyle = 'rgba(0,0,0,0.82)';
                    ctx.strokeStyle = isHov ? '#fb923c' : color;
                    ctx.lineWidth = isHov ? 2.5 : 2;
                    if (isPassive) {
                        ctx.beginPath();
                        ctx.arc(perkX + perkSize * 0.5, perkY + perkSize * 0.5, perkSize * 0.5, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.stroke();
                    } else {
                        drawRoundRect(ctx, perkX, perkY, perkSize, perkSize, 4);
                        ctx.fill();
                        ctx.stroke();
                        // Duration bar below square badge
                        ctx.fillStyle = 'rgba(0,0,0,0.5)';
                        ctx.fillRect(perkX, perkY + perkSize + 2, perkSize, 3);
                        ctx.fillStyle = color;
                        ctx.fillRect(perkX, perkY + perkSize + 2, perkSize * Math.max(0, Math.min(1, progress)), 3);
                    }
                    const iconImg = getPerkIconImage(iconSrc);
                    if (iconImg) {
                        const pad = mobile ? 6 : 8;
                        const drawSz = perkSize - pad * 2;
                        ctx.drawImage(iconImg, perkX + pad, perkY + pad, drawSz, drawSz);
                    }
                    ctx.restore();

                    pushHitRect(key, 'perk', perkX, perkY, perkSize, perkSize, undefined, tip);
                    perkX += perkSize + perkGap;
                };

                const pCount = Math.min(state.activePassivesCount, MAX_PASSIVES);
                for (let i = 0; i < pCount; i++) {
                    drawPerkBadge(state.activePassives[i] as StatusEffectID, true, 1, PerkColor[PerkCategory.PASSIVE]?.str || '#38bdf8');
                }
                const sCount = state.statusEffectsCount;
                for (let i = 0; i < sCount && i < MAX_BUFFS + MAX_DEBUFFS; i++) {
                    const sid = state.StatusEffectIDs[i] as StatusEffectID;
                    const pDef = DataResolver.getPerks()[sid];
                    const col = pDef ? (PerkColor[pDef.category]?.str || '#4ade80') : '#4ade80';
                    drawPerkBadge(sid, false, state.statusEffectProgress[i] ?? 1, col);
                }

                // ============================================================
                // 3. TOP-RIGHT: KILLS & CURRENCY (Scrap = Gold, SP = Purple)
                // ============================================================
                const rightX = viewW - (mobile ? 16 : 40);
                if (live.kills !== cKillsVal) { cKillsVal = live.kills; cKillsText = String(live.kills); }
                if (live.scrap !== cScrapVal) { cScrapVal = live.scrap; cScrapText = String(live.scrap); }
                if (live.sp !== cSpVal) { cSpVal = live.sp; cSpText = String(live.sp); }

                ctx.textAlign = 'right';
                ctx.textBaseline = 'top';
                ctx.font = mobile ? '900 22px monospace' : '900 34px monospace';
                ctx.fillStyle = '#ffffff';
                ctx.fillText(cKillsText, rightX, padY - 2);
                ctx.font = mobile ? '700 9px monospace' : '700 11px monospace';
                ctx.fillStyle = 'rgba(255,255,255,0.45)';
                ctx.fillText(lblKills, rightX, padY + (mobile ? 22 : 34));

                const boxSz = mobile ? 42 : 52;
                const currY = padY + (mobile ? 42 : 58);

                // SP box (Purple — matches Camp!)
                const spScale = 1 + live.spPulse * 0.12;
                const spX = rightX - boxSz;
                ctx.save();
                ctx.translate(spX + boxSz * 0.5, currY + boxSz * 0.5);
                ctx.scale(spScale, spScale);
                ctx.fillStyle = 'rgba(59,7,100,0.82)';
                ctx.strokeStyle = '#a855f7';
                ctx.lineWidth = 1.5;
                ctx.fillRect(-boxSz * 0.5, -boxSz * 0.5, boxSz, boxSz);
                ctx.strokeRect(-boxSz * 0.5, -boxSz * 0.5, boxSz, boxSz);
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.font = mobile ? '700 8px monospace' : '700 9px monospace';
                ctx.fillStyle = '#c084fc';
                ctx.fillText(lblSp, 0, -boxSz * 0.22);
                ctx.font = mobile ? '900 14px monospace' : '900 18px monospace';
                ctx.fillStyle = '#e9d5ff';
                ctx.fillText(cSpText, 0, boxSz * 0.14);
                ctx.restore();

                // Scrap box (Gold/Yellow — matches Camp!)
                const scScale = 1 + live.scrapPulse * 0.12;
                const scX = spX - boxSz - 8;
                ctx.save();
                ctx.translate(scX + boxSz * 0.5, currY + boxSz * 0.5);
                ctx.scale(scScale, scScale);
                ctx.fillStyle = 'rgba(66,32,6,0.82)';
                ctx.strokeStyle = '#eab308';
                ctx.lineWidth = 1.5;
                ctx.fillRect(-boxSz * 0.5, -boxSz * 0.5, boxSz, boxSz);
                ctx.strokeRect(-boxSz * 0.5, -boxSz * 0.5, boxSz, boxSz);
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.font = mobile ? '700 8px monospace' : '700 9px monospace';
                ctx.fillStyle = '#facc15';
                ctx.fillText(lblScrap, 0, -boxSz * 0.22);
                ctx.font = mobile ? '900 14px monospace' : '900 18px monospace';
                ctx.fillStyle = '#fef08a';
                ctx.fillText(cScrapText, 0, boxSz * 0.14);
                ctx.restore();

                // ============================================================
                // 4. TOP-CENTER: ENEMY WAVE PANEL
                // ============================================================
                if (live.waveAlpha > 0.01) {
                    ctx.save();
                    ctx.globalAlpha = live.hudAlpha * live.waveAlpha;
                    const wW = mobile ? 240 : 440;
                    const wH = mobile ? 10 : 14;
                    const wX = (viewW - wW) * 0.5;
                    const wY = mobile ? 132 : 112;
                    const isCleared = live.waveProgress >= 1.0 || !live.waveActive;

                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'bottom';
                    ctx.font = `900 ${mobile ? 13 : 20}px monospace`;
                    ctx.fillStyle = isCleared ? '#4ade80' : '#f87171';
                    const titleTxt = isCleared ? lblWaveCleared : (live.waveName ? t(live.waveName).toUpperCase() : 'WAVE');
                    ctx.fillText(titleTxt, viewW * 0.5, wY - 6);

                    ctx.fillStyle = 'rgba(0,0,0,0.68)';
                    ctx.fillRect(wX, wY, wW, wH);
                    ctx.fillStyle = 'rgba(251,146,60,0.45)';
                    ctx.fillRect(wX, wY, wW * live.waveTrail, wH);
                    ctx.fillStyle = isCleared ? '#22c55e' : '#dc2626';
                    ctx.fillRect(wX, wY, wW * waveRem, wH);
                    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
                    ctx.strokeRect(wX + 0.5, wY + 0.5, wW - 1, wH - 1);

                    ctx.textBaseline = 'top';
                    ctx.font = `700 ${mobile ? 10 : 12}px monospace`;
                    ctx.fillStyle = isCleared ? '#86efac' : '#fca5a5';
                    ctx.fillText(`${live.waveKills} / ${live.waveTarget}`, viewW * 0.5, wY + wH + 5);
                    ctx.restore();
                }

                // ============================================================
                // 4b. ZOMBIE WAVE DIRECTIONAL ARROW RING (Points to nearest wave enemy)
                // ============================================================
                if (live.waveActive && live.waveIndicatorActive) {
                    const cx = viewW * 0.5;
                    const cy = viewH * 0.5;
                    const ringR = mobile ? 76 : 108;
                    const ang = live.waveIndicatorAngle;
                    const pulse = 0.72 + 0.28 * Math.sin(tSec * 6.5);

                    ctx.save();
                    ctx.globalAlpha = live.hudAlpha * pulse;

                    // Subtle tactical circle ring
                    ctx.beginPath();
                    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
                    ctx.strokeStyle = 'rgba(239, 68, 68, 0.32)';
                    ctx.lineWidth = 2;
                    ctx.setLineDash([8, 8]);
                    ctx.stroke();
                    ctx.setLineDash([]);

                    // Highlight arc centered on enemy direction
                    ctx.beginPath();
                    ctx.arc(cx, cy, ringR, ang - 0.35, ang + 0.35);
                    ctx.strokeStyle = '#ef4444';
                    ctx.lineWidth = 3.5;
                    ctx.stroke();

                    // Directional chevron arrow on the ring perimeter
                    ctx.translate(cx + Math.cos(ang) * (ringR + 8), cy + Math.sin(ang) * (ringR + 8));
                    ctx.rotate(ang);
                    ctx.beginPath();
                    ctx.moveTo(10, 0);
                    ctx.lineTo(-6, -7);
                    ctx.lineTo(-3, 0);
                    ctx.lineTo(-6, 7);
                    ctx.closePath();
                    ctx.fillStyle = '#ef4444';
                    ctx.fill();
                    ctx.strokeStyle = '#fecaca';
                    ctx.lineWidth = 1.2;
                    ctx.stroke();

                    ctx.restore();
                }

                // ============================================================
                // 5. BOTTOM-CENTER: VEHICLE SPEEDOMETER OR ACTION BAR
                // ============================================================
                if (live.isDriving) {
                    const cx = viewW * 0.5;
                    const cy = viewH - (mobile ? 88 : 110);
                    const r = mobile ? 56 : 74;

                    ctx.save();
                    ctx.beginPath();
                    ctx.arc(cx, cy, r + 10, 0, Math.PI * 2);
                    ctx.fillStyle = 'rgba(0,0,0,0.65)';
                    ctx.fill();
                    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
                    ctx.lineWidth = 1.5;
                    ctx.stroke();

                    // Track arc (135 deg -> 405 deg)
                    const startA = Math.PI * 0.75;
                    const sweep = Math.PI * 1.5;
                    ctx.beginPath();
                    ctx.arc(cx, cy, r, startA, startA + sweep);
                    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
                    ctx.lineWidth = 7;
                    ctx.lineCap = 'round';
                    ctx.stroke();

                    // Speed arc
                    const spdFrac = Math.max(0, Math.min(1, live.vehicleSpeed / 160));
                    if (spdFrac > 0.005) {
                        ctx.beginPath();
                        ctx.arc(cx, cy, r, startA, startA + sweep * spdFrac);
                        ctx.strokeStyle = spdFrac > 0.7 ? '#ef4444' : (spdFrac > 0.35 ? '#22c55e' : '#3b82f6');
                        ctx.lineWidth = 7;
                        ctx.lineCap = 'round';
                        ctx.stroke();
                    }

                    // Speed text
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.font = `900 ${mobile ? 26 : 36}px monospace`;
                    ctx.fillStyle = '#ffffff';
                    ctx.fillText(String(Math.round(live.vehicleSpeed)), cx, cy - 4);
                    ctx.font = `700 10px monospace`;
                    ctx.fillStyle = 'rgba(255,255,255,0.45)';
                    ctx.fillText(lblSpeedUnit, cx, cy + 20);

                    // Pedals (Gas / Skid / Brake)
                    const py = cy + 36;
                    const drawLed = (ox: number, active: boolean, col: string) => {
                        ctx.beginPath();
                        ctx.arc(cx + ox, py, 4.5, 0, Math.PI * 2);
                        ctx.fillStyle = active ? col : 'rgba(0,0,0,0.65)';
                        ctx.fill();
                        ctx.strokeStyle = active ? col : 'rgba(255,255,255,0.18)';
                        ctx.lineWidth = 1.5;
                        ctx.stroke();
                    };
                    drawLed(-14, live.throttleState > 0, '#3b82f6');
                    drawLed(0, live.isSkidding, '#f97316');
                    drawLed(14, live.throttleState < 0, '#ef4444');
                    ctx.restore();
                } else {
                    slotEntries[0].type = lo.primary;
                    slotEntries[1].type = lo.secondary;
                    slotEntries[2].type = lo.throwable;
                    slotEntries[3].type = lo.special;
                    slotEntries[4].type = ToolID.RADIO;
                    const slotSz = mobile ? 58 : 76;
                    const gap = mobile ? 6 : 12;
                    // Count only populated slots (e.g. hide Slot 4 until a Special Weapon is unlocked & equipped!)
                    let visibleSlots = 0;
                    const allWeps = DataResolver.getWeapons();
                    for (let i = 0; i < 5; i++) {
                        const tId = slotEntries[i].type;
                        if (tId && tId !== WeaponID.NONE && allWeps[tId]) visibleSlots++;
                    }
                    const totalW = visibleSlots * slotSz + Math.max(0, visibleSlots - 1) * gap;
                    const startX = (viewW - totalW) * 0.5;
                    const baseY = viewH - slotSz - (mobile ? 18 : 26);

                    // Ammo readout above slots
                    const activeWep = DataResolver.getWeapons()[state.activeWeapon];
                    if (activeWep && state.activeWeapon !== ToolID.RADIO) {
                        const ammoStr = state.unlimitedAmmo
                            ? '∞'
                            : (activeWep.isEnergy ? `${Math.floor(live.ammo)}%` : String(live.ammo));
                        const magStr = !activeWep.isEnergy ? ` / ${activeWep.magSize || 0}` : '';

                        ctx.save();
                        ctx.textBaseline = 'alphabetic';
                        ctx.font = `700 ${mobile ? 24 : 36}px monospace`;
                        const ammoW = ctx.measureText(ammoStr).width;
                        ctx.font = `700 ${mobile ? 11 : 18}px monospace`;
                        const magW = magStr ? ctx.measureText(magStr).width : 0;
                        const tx = (viewW - (ammoW + magW)) * 0.5;
                        const ty = baseY - (mobile ? 12 : 16);

                        ctx.textAlign = 'left';
                        ctx.font = `700 ${mobile ? 24 : 36}px monospace`;
                        ctx.fillStyle = live.ammoLowPulse > 0 ? '#ef4444' : '#ffffff';
                        ctx.fillText(ammoStr, tx, ty);
                        if (magStr) {
                            ctx.font = `700 ${mobile ? 11 : 18}px monospace`;
                            ctx.fillStyle = 'rgba(255,255,255,0.35)';
                            ctx.fillText(magStr, tx + ammoW, ty);
                        }
                        ctx.restore();
                    }

                    // Render populated weapon slots cleanly centered (Zero-GC)
                    let visIdx = 0;
                    for (let i = 0; i < 5; i++) {
                        const { slot, type } = slotEntries[i];
                        if (!type || type === WeaponID.NONE) continue;
                        const wData = allWeps[type];
                        if (!wData) continue;

                        const sx = startX + (visIdx++) * (slotSz + gap);
                        const sy = baseY;
                        const hitId = `slot_${slot}`;
                        const isActive = state.activeWeapon === type;
                        const isHov = hoveredId === hitId;
                        const isPressed = pressedId === hitId;
                        const cColor = WeaponCategoryColors[wData.category] || COLORS.WHITE;
                        let tipText = weaponTipCache.get(type);
                        if (tipText === undefined) {
                            tipText = wData.displayName ? t(wData.displayName) : String(wData.id);
                            weaponTipCache.set(type, tipText);
                        }

                        pushHitRect(hitId, 'slot', sx, sy, slotSz, slotSz, slot, tipText);

                        const scale = isPressed ? 0.92 : (isActive ? 1.10 : (isHov ? 1.04 : 1.0));
                        ctx.save();
                        ctx.translate(sx + slotSz * 0.5, sy + slotSz * 0.5);
                        ctx.scale(scale, scale);
                        ctx.globalAlpha = live.hudAlpha * (isActive || isHov ? 1.0 : 0.72);

                        // Slot background
                        drawRoundRect(ctx, -slotSz * 0.5, -slotSz * 0.5, slotSz, slotSz, 4);
                        ctx.fillStyle = isActive ? 'rgba(15,18,24,0.85)' : 'rgba(10,12,16,0.65)';
                        ctx.fill();

                        // Hover / active outline
                        if (isHov || isActive) {
                            ctx.strokeStyle = isHov ? 'rgba(251,146,60,0.85)' : 'rgba(255,255,255,0.28)';
                            ctx.lineWidth = isHov ? 2 : 1.2;
                            ctx.stroke();
                        }

                        // Selection shimmer sweep
                        if (live.slotShimmer[i] > 0) {
                            const prog = 1 - live.slotShimmer[i];
                            const gx = -slotSz + prog * slotSz * 2.2;
                            ctx.save();
                            ctx.clip();
                            ctx.fillStyle = 'rgba(255,255,255,0.25)';
                            ctx.fillRect(gx, -slotSz * 0.5, slotSz * 0.35, slotSz);
                            ctx.restore();
                        }

                        // Weapon icon (aspect-ratio preserving pure white silhouette)
                        const img = getWeaponIconImage(Number(type));
                        const icoSz = mobile ? 32 : 42;
                        if (img) {
                            const iw = (img as HTMLCanvasElement).width || icoSz;
                            const ih = (img as HTMLCanvasElement).height || icoSz;
                            const scaleFit = Math.min(icoSz / iw, icoSz / ih);
                            const dw = iw * scaleFit;
                            const dh = ih * scaleFit;
                            ctx.drawImage(img, -dw * 0.5, -dh * 0.5 - 4, dw, dh);
                        }

                        // Bottom color / reload bar
                        const barH = isActive ? 5 : 2;
                        ctx.fillStyle = 'rgba(255,255,255,0.12)';
                        ctx.fillRect(-slotSz * 0.5, slotSz * 0.5 - barH, slotSz, barH);
                        const fillFrac = isActive ? Math.max(0, Math.min(1, live.reloadProgress)) : 1;
                        ctx.fillStyle = cColor.str;
                        ctx.fillRect(-slotSz * 0.5, slotSz * 0.5 - barH, slotSz * fillFrac, barH);

                        // Key number (PC)
                        if (!mobile) {
                            ctx.font = '700 10px monospace';
                            ctx.fillStyle = 'rgba(255,255,255,0.35)';
                            ctx.textAlign = 'right';
                            ctx.textBaseline = 'bottom';
                            ctx.fillText(slot, slotSz * 0.5 - 5, slotSz * 0.5 - 7);
                        }

                        // Throwable pips
                        if (wData.category === WeaponCategory.THROWABLE && (wData.magSize || 0) > 0) {
                            const cnt = wData.magSize || 0;
                            const pipGap = 2;
                            const pipW = (slotSz - 10 - (cnt - 1) * pipGap) / cnt;
                            for (let p = 0; p < cnt; p++) {
                                const px = -slotSz * 0.5 + 5 + p * (pipW + pipGap);
                                ctx.fillStyle = p < state.throwableAmmo ? cColor.str : 'rgba(255,255,255,0.1)';
                                ctx.fillRect(px, slotSz * 0.5 - 12, pipW, 4);
                            }
                        }

                        // Radio LOCATED label
                        if (type === ToolID.RADIO && state.familyFound) {
                            ctx.font = '900 9px monospace';
                            ctx.fillStyle = '#93c5fd';
                            ctx.textAlign = 'center';
                            ctx.textBaseline = 'bottom';
                            ctx.fillText(lblLocated, 0, slotSz * 0.5 - 6);
                        }

                        ctx.restore();
                    }
                }

                // ============================================================
                // 6. HOVER / TAP TOOLTIP (Bold title + newline + wrapped description, strictly clamped!)
                // ============================================================
                if (hoveredTooltip) {
                    ctx.save();
                    const padXTip = 12;
                    const padYTip = 8;
                    const titleH = 18;
                    const lineH = 15;

                    // Cache wrapped lines per (hoveredTooltip, viewW) — 0 split()/array allocs while hovering!
                    if (hoveredTooltip !== cTipKey || viewW !== cTipViewW) {
                        cTipKey = hoveredTooltip;
                        cTipViewW = viewW;
                        const maxTextW = Math.min(340, viewW - 48);
                        const nlIdx = hoveredTooltip.indexOf('\n');
                        if (nlIdx !== -1) {
                            cTipTitle = hoveredTooltip.slice(0, nlIdx);
                            const bodyTxt = hoveredTooltip.slice(nlIdx + 1);
                            ctx.font = '500 12px monospace';
                            const words = bodyTxt.split(' ');
                            cTipLines = [];
                            let cur = '';
                            for (let wi = 0; wi < words.length; wi++) {
                                const test = cur ? `${cur} ${words[wi]}` : words[wi];
                                if (ctx.measureText(test).width > maxTextW && cur) {
                                    cTipLines.push(cur);
                                    cur = words[wi];
                                } else {
                                    cur = test;
                                }
                            }
                            if (cur) cTipLines.push(cur);
                        } else {
                            cTipTitle = hoveredTooltip;
                            cTipLines = [];
                        }
                        ctx.font = '900 12.5px monospace';
                        cTipWidest = ctx.measureText(cTipTitle).width;
                        ctx.font = '500 12px monospace';
                        for (let li = 0; li < cTipLines.length; li++) {
                            const w = ctx.measureText(cTipLines[li]).width;
                            if (w > cTipWidest) cTipWidest = w;
                        }
                    }

                    const tw = Math.min(viewW - 24, cTipWidest + padXTip * 2);
                    const th = (cTipTitle ? titleH : 0) + (cTipLines.length > 0 ? 3 + cTipLines.length * lineH : 0) + padYTip * 2;
                    const bx = Math.max(12, Math.min(viewW - tw - 12, hoveredX - tw * 0.5));
                    const rawBy = hoveredKind === 'perk' ? (hoveredBottom + 10) : (hoveredY - th - 10);
                    const by = Math.max(12, Math.min(viewH - th - 12, rawBy));

                    drawRoundRect(ctx, bx, by, tw, th, 5);
                    ctx.fillStyle = 'rgba(9,9,11,0.96)';
                    ctx.fill();
                    ctx.strokeStyle = 'rgba(251,146,60,0.75)';
                    ctx.lineWidth = 1.2;
                    ctx.stroke();

                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'middle';
                    let curY = by + padYTip;
                    if (cTipTitle) {
                        ctx.font = '900 12.5px monospace';
                        ctx.fillStyle = '#fb923c';
                        ctx.fillText(cTipTitle, bx + padXTip, curY + titleH * 0.5);
                        curY += titleH + 3;
                    }
                    if (cTipLines.length > 0) {
                        ctx.font = '500 12px monospace';
                        ctx.fillStyle = '#e2e8f0';
                        for (let li = 0; li < cTipLines.length; li++) {
                            ctx.fillText(cTipLines[li], bx + padXTip, curY + li * lineH + lineH * 0.5);
                        }
                    }
                    ctx.restore();
                }

                ctx.restore();
            }

            // ================================================================
            // 7. BOSS HP PANEL (Renders cleanly outside main hudAlpha!)
            // ================================================================
            if (live.bossAlpha > 0.01) {
                ctx.save();
                ctx.globalAlpha = live.bossAlpha;
                const bW = mobile ? 250 : 500;
                const bH = mobile ? 10 : 16;
                const bX = (viewW - bW) * 0.5;
                const bY = mobile ? 136 : 124;

                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                ctx.font = `900 ${mobile ? 14 : 26}px monospace`;
                ctx.fillStyle = '#ffffff';
                ctx.fillText((state.bossName ? t(state.bossName) : 'BOSS').toUpperCase(), viewW * 0.5, bY - 8);

                ctx.fillStyle = 'rgba(0,0,0,0.72)';
                ctx.fillRect(bX, bY, bW, bH);
                ctx.fillStyle = 'rgba(251,146,60,0.5)';
                ctx.fillRect(bX, bY, bW * live.bossTrailP, bH);
                ctx.fillStyle = bossG || '#dc2626';
                ctx.fillRect(bX, bY, bW * live.bossHpP, bH);

                // 25% / 50% / 75% ticks
                ctx.fillStyle = 'rgba(255,255,255,0.4)';
                ctx.fillRect(bX + bW * 0.25, bY, 1, bH);
                ctx.fillRect(bX + bW * 0.50, bY, 1, bH);
                ctx.fillRect(bX + bW * 0.75, bY, 1, bH);

                ctx.strokeStyle = 'rgba(255,255,255,0.25)';
                ctx.lineWidth = 1;
                ctx.strokeRect(bX + 0.5, bY + 0.5, bW - 1, bH - 1);
                ctx.restore();
            }

            // ================================================================
            // 8. INTERACTION PROMPT [E] / [TAP] (Clickable & Tappable!)
            // ================================================================
            if (live.interactionActive && !state.dialogueCinematicActive && !poiCinematic) {
                const cfg = PROMPT_STYLE[live.interactionId] || PROMPT_STYLE[InteractionPromptId.NONE];
                const rawKey = (live.interactionLabel && live.interactionId === InteractionPromptId.NONE)
                    ? live.interactionLabel
                    : cfg.key;
                const labelTxt = (t(rawKey) || rawKey).toUpperCase();
                const keyTxt = mobile ? lblTap : 'E';

                const scale = (mobile ? 1.25 : 1.0) * (pressedId === 'interact' ? 0.92 : (hoveredId === 'interact' ? 1.04 : 1.0));
                const pulseA = cfg.pulse ? (0.7 + 0.3 * Math.sin(tSec * 8)) : 1.0;

                ctx.save();
                ctx.font = '700 13px monospace';
                const keyW = Math.max(26, ctx.measureText(keyTxt).width + 12);
                const lblW = ctx.measureText(labelTxt).width;
                const boxW = keyW + lblW + 36;
                const boxH = 38;
                const cx = viewW * 0.5;
                const cy = live.isDriving
                    ? (viewH - (mobile ? 198 : 236))
                    : (viewH - (mobile ? 168 : 196));

                const hitW = boxW * scale;
                const hitH = boxH * scale;
                pushHitRect('interact', 'interact', cx - hitW * 0.5, cy - hitH * 0.5, hitW, hitH);

                ctx.translate(cx, cy);
                ctx.scale(scale, scale);
                ctx.globalAlpha = pulseA;

                drawRoundRect(ctx, -boxW * 0.5, -boxH * 0.5, boxW, boxH, 5);
                ctx.fillStyle = 'rgba(0,0,0,0.84)';
                ctx.fill();
                ctx.strokeStyle = cfg.border;
                ctx.lineWidth = 1.5;
                ctx.stroke();

                // Key badge
                const kx = -boxW * 0.5 + 10;
                drawRoundRect(ctx, kx, -12, keyW, 24, 3);
                ctx.fillStyle = 'rgba(0,0,0,0.6)';
                ctx.fill();
                ctx.strokeStyle = cfg.border;
                ctx.lineWidth = 1;
                ctx.stroke();

                ctx.fillStyle = cfg.color;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.font = '700 11px monospace';
                ctx.fillText(keyTxt, kx + keyW * 0.5, 1);

                // Label text
                ctx.textAlign = 'left';
                ctx.font = '700 13px monospace';
                ctx.fillText(labelTxt, kx + keyW + 10, 1);

                ctx.restore();
            }
        };

        rafId = requestAnimationFrame(render);

        return () => {
            cancelAnimationFrame(rafId);
            unsubFast();
            unsubPoi();
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerdown', onPointerDown, true);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerUp);
            window.removeEventListener('resize', resize);
            document.body.style.cursor = '';
        };
    }, []);

    return (
        <canvas
            ref={canvasRef}
            className="absolute inset-0 w-full h-full pointer-events-none z-[110]"
        />
    );
});

export default CanvasGameHUD;
