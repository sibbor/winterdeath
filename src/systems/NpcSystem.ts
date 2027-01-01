import * as THREE from 'three';
import { System, SystemID } from './System';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import {
    ActiveNpcDialogue,
    ActiveWaypoint,
    LocalizedText,
    NpcBehavior,
    NpcDialogueChoice,
    NpcQuestStatus,
    NpcQuestType,
    NpcRuntimeEntity,
    SectorNpcConfig,
    SpecialWeaponPickupDef,
    UpgradeStationDef,
    UpgradeStationType
} from '../types/NpcTypes';
import { SECTOR_NPC_CONFIGS } from '../content/npcs';
import { CharacterModels } from '../utils/assets/models/CharacterModels';
import { WeaponModels } from '../utils/assets/models/WeaponModels';
import { createWildlifeModel } from '../utils/assets/models/WildlifeModels';
import { WildlifeSpecies } from '../types/WildlifeTypes';
import { WildlifeAnimator } from '../entities/wildlife/WildlifeAnimator';
import { InteractionPromptId, InteractionType } from './ui/UIEventBridge';
import { FXSystem } from './FXSystem';
import { FXParticleType } from '../types/FXTypes';
import { StatID } from '../types/CareerStats';
import { StatsBridge } from '../core/data/StatsBridge';
import { OverlayType } from '../components/ui/hud/game/HudTypes';
import { UISounds, EnemySounds } from '../utils/audio/AudioLib';
import { UIEventRingBuffer, UIEventType } from './ui/UIEventRingBuffer';
import { getLocale, t } from '../utils/i18n';
import { EnemyType, EnemyDeathState, EnemyFlags } from '../entities/enemies/EnemyTypes';
import { DataResolver } from '../core/data/DataResolver';

const _v1 = new THREE.Vector3();

function loc(text: LocalizedText | undefined): string {
    if (!text) return '';
    return getLocale() === 'en' ? text.en : text.sv;
}

// --- SHARED ZERO-GC GEOMETRIES FOR NPC MARKERS, PURPLE WEAPON PICKUPS & MEDKITS ---
let _markerBarGeo: THREE.CylinderGeometry | null = null;
let _markerDotGeo: THREE.SphereGeometry | null = null;
let _purpleRingGeo: THREE.RingGeometry | null = null;
let _purpleBeamGeo: THREE.CylinderGeometry | null = null;
let _medkitBoxGeo: THREE.BoxGeometry | null = null;

function ensureSharedGeos() {
    if (!_markerBarGeo) {
        _markerBarGeo = new THREE.CylinderGeometry(0.06, 0.04, 0.42, 6);
        _markerBarGeo.userData.isSharedAsset = true;
    }
    if (!_markerDotGeo) {
        _markerDotGeo = new THREE.SphereGeometry(0.07, 6, 6);
        _markerDotGeo.userData.isSharedAsset = true;
    }
    if (!_purpleRingGeo) {
        _purpleRingGeo = new THREE.RingGeometry(0.65, 0.88, 24);
        _purpleRingGeo.rotateX(-Math.PI / 2);
        _purpleRingGeo.userData.isSharedAsset = true;
    }
    if (!_purpleBeamGeo) {
        _purpleBeamGeo = new THREE.CylinderGeometry(0.12, 0.45, 5.0, 12, 1, true);
        _purpleBeamGeo.userData.isSharedAsset = true;
    }
    if (!_medkitBoxGeo) {
        _medkitBoxGeo = new THREE.BoxGeometry(0.55, 0.28, 0.42);
        _medkitBoxGeo.userData.isSharedAsset = true;
    }
}

interface RuntimeSpecialWeapon {
    def: SpecialWeaponPickupDef;
    group: THREE.Group;
    weaponMesh: THREE.Group;
    ringMesh: THREE.Mesh;
    glowLight?: any;
    collected: boolean;
}

interface RuntimeQuestItem {
    id: string;
    npcId: string;
    x: number;
    z: number;
    group: THREE.Group;
    collected: boolean;
}

interface RuntimeStation {
    def: UpgradeStationDef;
    lampLight?: any;
    lampBulb?: THREE.Mesh;
    benchGroup?: THREE.Group;
}

type DialogueListener = (dialogue: ActiveNpcDialogue | null) => void;
type WaypointListener = (waypoints: ActiveWaypoint[]) => void;

export interface NpcInteractionHit {
    type: InteractionType;
    promptId: InteractionPromptId;
    id: string;
    x: number;
    y: number;
    z: number;
}

/**
 * Zero-GC NPC, Quest, Upgrade Station & Purple Special Weapon System.
 */
export class NpcSystem implements System {
    readonly systemId = SystemID.NPC;
    id = 'npc_system';
    enabled = true;
    persistent = false;

    private static _instance: NpcSystem | null = null;
    private static _dialogueListeners = new Set<DialogueListener>();
    private static _waypointListeners = new Set<WaypointListener>();
    private static _activeDialogue: ActiveNpcDialogue | null = null;
    private static _activeWaypoints: ActiveWaypoint[] = [];

    private scene: THREE.Scene | null = null;
    private activeSession: GameSessionLogic | null = null;
    private config: SectorNpcConfig | null = null;

    public npcs: NpcRuntimeEntity[] = [];
    public stations: RuntimeStation[] = [];
    public specialWeapon: RuntimeSpecialWeapon | null = null;
    public questItems: RuntimeQuestItem[] = [];
    private ownedQuestItems = new Set<string>();
    private activeDialogueNpc: NpcRuntimeEntity | null = null;
    private petAnimTimer = 0;
    private petToggle = false;

    constructor(private sectorIndex: number) {
        NpcSystem._instance = this;
    }

    public static getInstance(): NpcSystem | null {
        return NpcSystem._instance;
    }

    // --- UI SUBSCRIPTIONS (Zero 60Hz re-renders; only fires on discrete state changes) ---
    public static subscribeDialogue(fn: DialogueListener): () => void {
        NpcSystem._dialogueListeners.add(fn);
        fn(NpcSystem._activeDialogue);
        return () => NpcSystem._dialogueListeners.delete(fn);
    }

    public static subscribeWaypoints(fn: WaypointListener): () => void {
        NpcSystem._waypointListeners.add(fn);
        fn(NpcSystem._activeWaypoints);
        return () => NpcSystem._waypointListeners.delete(fn);
    }

    public static getActiveWaypoints(): readonly ActiveWaypoint[] {
        return NpcSystem._activeWaypoints;
    }

    private static emitDialogue(d: ActiveNpcDialogue | null) {
        NpcSystem._activeDialogue = d;
        NpcSystem._dialogueListeners.forEach(fn => fn(d));
    }

    private static emitWaypoints() {
        const snapshot = NpcSystem._activeWaypoints.slice();
        NpcSystem._waypointListeners.forEach(fn => fn(snapshot));
    }

    public static addWaypoint(wp: ActiveWaypoint) {
        const existingIdx = NpcSystem._activeWaypoints.findIndex(w => w.id === wp.id);
        if (existingIdx >= 0) {
            NpcSystem._activeWaypoints[existingIdx] = wp;
        } else {
            NpcSystem._activeWaypoints.push(wp);
        }
        NpcSystem.emitWaypoints();
    }

    public static removeWaypoint(id: string) {
        const idx = NpcSystem._activeWaypoints.findIndex(w => w.id === id);
        if (idx >= 0) {
            NpcSystem._activeWaypoints.splice(idx, 1);
            NpcSystem.emitWaypoints();
        }
    }

    // =========================================================================
    // INIT & SPAWN
    // =========================================================================
    init(session: GameSessionLogic) {
        this.activeSession = session;
        this.scene = session.engine.scene;
        this.clear();

        // Playground has everything unlocked already; only spawn sector NPCs in Sectors 0-3
        if (session.state?.world?.isPlayground) return;

        const cfg = SECTOR_NPC_CONFIGS[this.sectorIndex];
        if (!cfg || !this.scene) return;
        this.config = cfg;
        ensureSharedGeos();

        const ground = session.engine.systems.ground;
        const getY = (x: number, z: number) => (ground ? ground.getGroundHeight(x, z, session) : 0);

        // 1. Spawn NPCs (fresh & alive on every sector run/replay!)
        for (let i = 0; i < cfg.npcs.length; i++) {
            const def = cfg.npcs[i];
            const mesh = def.isDog
                ? createWildlifeModel(WildlifeSpecies.DOG)
                : CharacterModels.createCivilian({
                    gender: def.gender,
                    ageGroup: def.ageGroup,
                    jacketColor: def.jacketColor,
                    scale: def.scale
                });
            if (def.isDog) mesh.scale.setScalar(1.15);
            mesh.userData.isNpc = true;
            mesh.userData.isDynamic = true;
            const gy = getY(def.x, def.z);
            mesh.position.set(def.x, gy, def.z);
            mesh.rotation.y = def.rotY ?? 0;

            // Floating exclamation mark (!) for quest givers / tip NPCs
            let markerMesh: THREE.Group | undefined;
            const hasQuestOrClue = !!def.quest || def.choices.some(c => c.action === 'REVEAL_WEAPON_CLUE');
            if (hasQuestOrClue) {
                markerMesh = this.createExclamationMarker(def.quest ? 0xa855f7 : 0xfacc15);
                markerMesh.position.set(0, 3.2, 0);
                mesh.add(markerMesh);
            }

            this.scene.add(mesh);

            const maxHp = def.hp ?? 90;
            this.npcs.push({
                def,
                mesh,
                markerMesh,
                x: def.x,
                y: gy,
                z: def.z,
                rotY: def.rotY ?? 0,
                hp: maxHp,
                maxHp,
                behavior: def.behavior,
                questStatus: def.quest ? NpcQuestStatus.AVAILABLE : NpcQuestStatus.COMPLETED,
                scriptTriggered: false,
                hasMetPlayer: false,
                feastTimer: 0,
                barkTimer: 2.0 + Math.random() * 4.0,
                animPhase: Math.random() * 6.28,
                deadSettled: false,
                pursuerCount: 0,
                fleeTargetX: def.x + 18,
                fleeTargetZ: def.z - 12
            });
        }

        // 2. Spawn Upgrade Stations (with optional standalone workbench visual / generator-controlled lamp)
        let addedWorkbenchLight = false;
        for (let i = 0; i < cfg.stations.length; i++) {
            const stDef = cfg.stations[i];
            const st: RuntimeStation = { def: stDef };
            if (stDef.requiresGeneratorLight || stDef.spawnWorkbenchVisual) {
                const gy = getY(stDef.x, stDef.z);
                const benchGroup = this.createFieldWorkbenchVisual();
                benchGroup.userData.isNpc = true;
                benchGroup.userData.isDynamic = true;
                benchGroup.position.set(stDef.x, gy, stDef.z);
                this.scene.add(benchGroup);
                st.benchGroup = benchGroup;
                st.lampBulb = benchGroup.userData.lampBulb as THREE.Mesh;

                // Use LogicalLight (pooled via LightSystem) — NEVER add a real THREE.PointLight to the scene,
                // as extra scene PointLights change NUM_POINT_LIGHTS and trigger full WebGL shader recompiles!
                const initialIntensity = !stDef.requiresGeneratorLight ? 5.5 : 0.0;
                const logicalLamp: any = {
                    isLogicalLight: true,
                    position: new THREE.Vector3(stDef.x, gy + 2.35, stDef.z),
                    color: 0xffd27d,
                    intensity: initialIntensity,
                    distance: 12,
                    decay: 1.6,
                    castShadow: false,
                    active: true
                };
                session.state.world.lights.push(logicalLamp);
                st.lampLight = logicalLamp;
                addedWorkbenchLight = true;

                // Standalone field workbenches without generator dependency stay warmly lit
                if (!stDef.requiresGeneratorLight && st.lampBulb) {
                    (st.lampBulb.material as THREE.MeshStandardMaterial).emissiveIntensity = 2.4;
                }
            }
            this.stations.push(st);
        }
        if (addedWorkbenchLight) {
            session.engine.systems.light?.rebuildBuckets(session.state.world.lights);
        }

        // 3. Spawn Purple Special Weapon Pickup (if not yet unlocked!)
        const sw = cfg.specialWeapon;
        const alreadyUnlocked = StatsBridge.isSpecialWeaponUnlocked(session.state.careerStats, sw.weaponId, false);
        if (!alreadyUnlocked) {
            const gy = getY(sw.x, sw.z);
            const group = new THREE.Group();
            group.userData.isNpc = true;
            group.userData.isDynamic = true;
            group.position.set(sw.x, gy, sw.z);

            const builtWeapon = WeaponModels.createWeapon(sw.weaponId);
            const weaponMesh = builtWeapon.mesh;
            weaponMesh.scale.setScalar(1.65);
            weaponMesh.position.set(0, 1.15, 0);
            group.add(weaponMesh);

            const ringMat = new THREE.MeshBasicMaterial({
                color: 0xa855f7,
                transparent: true,
                opacity: 0.85,
                side: THREE.DoubleSide,
                depthWrite: false
            });
            const ringMesh = new THREE.Mesh(_purpleRingGeo!, ringMat);
            ringMesh.position.y = 0.08;
            group.add(ringMesh);

            const beamMat = new THREE.MeshBasicMaterial({
                color: 0xa855f7,
                transparent: true,
                opacity: 0.22,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
                depthWrite: false
            });
            const beam = new THREE.Mesh(_purpleBeamGeo!, beamMat);
            beam.position.y = 2.5;
            group.add(beam);

            const glowLight: any = {
                isLogicalLight: true,
                position: new THREE.Vector3(sw.x, gy + 1.3, sw.z),
                color: 0xa855f7,
                intensity: 3.2,
                distance: 8.5,
                decay: 1.6,
                castShadow: false,
                active: true
            };
            session.state.world.lights.push(glowLight);
            session.engine.systems.light?.rebuildBuckets(session.state.world.lights);

            this.scene.add(group);
            this.specialWeapon = { def: sw, group, weaponMesh, ringMesh, glowLight, collected: false };
        }
    }

    private createExclamationMarker(colorHex: number): THREE.Group {
        const g = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({ color: colorHex });
        const bar = new THREE.Mesh(_markerBarGeo!, mat);
        bar.position.y = 0.32;
        const dot = new THREE.Mesh(_markerDotGeo!, mat);
        dot.position.y = 0.0;
        g.add(bar, dot);
        return g;
    }

    private createFieldWorkbenchVisual(): THREE.Group {
        const g = new THREE.Group();
        const tableMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.78, metalness: 0.45 });
        const top = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 1.1), tableMat);
        top.position.set(0, 0.95, 0);
        top.castShadow = true;
        top.receiveShadow = true;
        g.add(top);

        // Overhead industrial lamp pole + bulb (controlled by Sector 1 generator!)
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.6, 6), tableMat);
        pole.position.set(-1.1, 1.3, -0.45);
        g.add(pole);

        const bulbMat = new THREE.MeshStandardMaterial({
            color: 0x333333,
            emissive: 0xffd27d,
            emissiveIntensity: 0
        });
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), bulbMat);
        bulb.position.set(0, 2.45, 0);
        g.add(bulb);

        g.userData.lampBulb = bulb;
        return g;
    }

    private spawnQuestMedkit(npcId: string, x: number, z: number) {
        if (!this.scene || !this.activeSession) return;
        const id = `medkit_${npcId}`;
        if (this.questItems.some(q => q.id === id)) return;

        const ground = this.activeSession.engine.systems.ground;
        const gy = ground ? ground.getGroundHeight(x, z, this.activeSession) : 0;

        const g = new THREE.Group();
        g.userData.isNpc = true;
        g.userData.isDynamic = true;
        g.position.set(x, gy, z);

        const box = new THREE.Mesh(
            _medkitBoxGeo!,
            new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 })
        );
        box.position.y = 0.20;
        const crossMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
        const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 0.08), crossMat);
        c1.position.y = 0.35;
        const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 0.24), crossMat);
        c2.position.y = 0.35;

        const ring = new THREE.Mesh(
            _purpleRingGeo!,
            new THREE.MeshBasicMaterial({ color: 0xa855f7, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
        );
        ring.position.y = 0.06;
        g.add(box, c1, c2, ring);
        this.scene.add(g);

        this.questItems.push({ id, npcId, x, z, group: g, collected: false });
    }

    // =========================================================================
    // UNIFIED [E]/[TAP] INTERACTION HOOK (Called by InteractionSystem at 10Hz)
    // =========================================================================
    public static detectNearbyInteraction(px: number, pz: number, out: NpcInteractionHit): boolean {
        const inst = NpcSystem._instance;
        if (!inst) return false;

        // 1. Purple Special Weapon Pickup (highest priority)
        if (inst.specialWeapon && !inst.specialWeapon.collected) {
            const dx = px - inst.specialWeapon.def.x;
            const dz = pz - inst.specialWeapon.def.z;
            if (dx * dx + dz * dz < 3.2 * 3.2) {
                out.type = InteractionType.SPECIAL_WEAPON;
                out.promptId = InteractionPromptId.PICKUP_SPECIAL_WEAPON;
                out.id = inst.specialWeapon.def.id;
                out.x = inst.specialWeapon.def.x;
                out.y = inst.specialWeapon.group.position.y + 1.0;
                out.z = inst.specialWeapon.def.z;
                return true;
            }
        }

        // 2. Quest Medkit / Supplies Pickup
        for (let i = 0; i < inst.questItems.length; i++) {
            const qi = inst.questItems[i];
            if (qi.collected) continue;
            const dx = px - qi.x;
            const dz = pz - qi.z;
            if (dx * dx + dz * dz < 3.0 * 3.0) {
                out.type = InteractionType.QUEST_ITEM;
                out.promptId = InteractionPromptId.PICKUP_QUEST_ITEM;
                out.id = qi.id;
                out.x = qi.x;
                out.y = qi.group.position.y + 0.5;
                out.z = qi.z;
                return true;
            }
        }

        // 3. Living NPCs (Purple prompt if quest available/turn-in, White prompt otherwise)
        let bestNpc: NpcRuntimeEntity | null = null;
        let bestDistSq = 3.4 * 3.4;
        for (let i = 0; i < inst.npcs.length; i++) {
            const n = inst.npcs[i];
            if (n.behavior === NpcBehavior.DEAD) continue;
            const dx = px - n.x;
            const dz = pz - n.z;
            const dSq = dx * dx + dz * dz;
            if (dSq < bestDistSq) {
                bestDistSq = dSq;
                bestNpc = n;
            }
        }
        if (bestNpc) {
            const isQuestPrompt =
                bestNpc.def.quest != null &&
                (bestNpc.questStatus === NpcQuestStatus.AVAILABLE || bestNpc.questStatus === NpcQuestStatus.READY_TO_TURN_IN);
            out.type = InteractionType.NPC;
            out.promptId = isQuestPrompt ? InteractionPromptId.NPC_QUEST : InteractionPromptId.TALK_NPC;
            out.id = bestNpc.def.id;
            out.x = bestNpc.x;
            out.y = bestNpc.y + 1.6;
            out.z = bestNpc.z;
            return true;
        }

        // 4. Upgrade Stations (Gold/Yellow for Weapons, Purple for Skills)
        for (let i = 0; i < inst.stations.length; i++) {
            const st = inst.stations[i].def;
            const dx = px - st.x;
            const dz = pz - st.z;
            if (dx * dx + dz * dz < st.radius * st.radius) {
                out.type = InteractionType.STATION;
                out.promptId = st.type === UpgradeStationType.WEAPONS
                    ? InteractionPromptId.UPGRADE_WEAPONS
                    : InteractionPromptId.UPGRADE_SKILLS;
                out.id = st.id;
                out.x = st.x;
                out.y = 1.2;
                out.z = st.z;
                return true;
            }
        }

        return false;
    }

    public static handleInteraction(session: GameSessionLogic, type: InteractionType, targetId: string): boolean {
        const inst = NpcSystem._instance;
        if (!inst) return false;

        if (type === InteractionType.SPECIAL_WEAPON && inst.specialWeapon && !inst.specialWeapon.collected) {
            const sw = inst.specialWeapon;
            sw.collected = true;
            sw.group.visible = false;
            if (sw.glowLight) {
                sw.glowLight.intensity = 0;
                sw.glowLight.active = false;
            }
            if (inst.scene && sw.group.parent === inst.scene) {
                inst.scene.remove(sw.group);
            }
            NpcSystem.removeWaypoint(`wp_s${inst.sectorIndex}_${sw.def.id}`);
            // Also clear any weapon-clue waypoint matching this location
            for (let i = NpcSystem._activeWaypoints.length - 1; i >= 0; i--) {
                const wp = NpcSystem._activeWaypoints[i];
                if (Math.abs(wp.x - sw.def.x) < 2 && Math.abs(wp.z - sw.def.z) < 2) {
                    NpcSystem._activeWaypoints.splice(i, 1);
                }
            }
            NpcSystem.emitWaypoints();

            StatsBridge.unlockSpecialWeapon(session.state.careerStats, sw.def.weaponId);
            const wDef = DataResolver.getWeapons().find(w => w && w.id === sw.def.weaponId);
            // Auto-equip into Slot 4 if player has no special weapon equipped yet, and ALWAYS notify App
            // so unlockedSpecialWeapons is persisted immediately even if Slot 4 already had another weapon.
            const loadout = session.state.gameState?.loadout;
            const levels = session.state.gameState?.weaponLevels || {};
            if (loadout && (!loadout.special || (loadout.special as number) === 0)) {
                loadout.special = sw.def.weaponId;
                session.state.combat.weaponAmmo[sw.def.weaponId] = wDef?.magSize || 100;
                if (!levels[sw.def.weaponId]) levels[sw.def.weaponId] = 1;
            }
            if (loadout) {
                session.state.callbacks?.onUpdateLoadout?.({ ...loadout }, { ...levels });
            }
            UISounds.playUpgrade();
            const wName = t(wDef?.displayName || 'ui.special_weapon');
            UIEventRingBuffer.pushString(
                UIEventType.CHAT_BUBBLE,
                `${t('ui.special_weapon_unlocked')}: ${wName}`,
                4000,
                session.state.simTime
            );
            return true;
        }

        if (type === InteractionType.QUEST_ITEM) {
            const qi = inst.questItems.find(q => q.id === targetId && !q.collected);
            if (!qi) return false;
            qi.collected = true;
            qi.group.visible = false;
            inst.ownedQuestItems.add(qi.id);
            NpcSystem.removeWaypoint(`wp_quest_${qi.npcId}`);
            UISounds.playConfirm();

            // Mark corresponding NPC quest READY_TO_TURN_IN & guide back to NPC
            const npc = inst.npcs.find(n => n.def.id === qi.npcId);
            if (npc && npc.behavior !== NpcBehavior.DEAD) {
                npc.questStatus = NpcQuestStatus.READY_TO_TURN_IN;
                NpcSystem.addWaypoint({
                    id: `wp_return_${npc.def.id}`,
                    x: npc.x,
                    z: npc.z,
                    label: loc(npc.def.name),
                    color: 'purple'
                });
            }
            return true;
        }

        if (type === InteractionType.STATION) {
            const st = inst.stations.find(s => s.def.id === targetId);
            if (!st) return false;
            UISounds.playClick();
            if (st.def.type === UpgradeStationType.WEAPONS) {
                session.setOverlay?.(OverlayType.TERMINAL_ARMORY);
            } else {
                session.setOverlay?.(OverlayType.TERMINAL_SKILLS);
            }
            return true;
        }

        if (type === InteractionType.NPC) {
            const npc = inst.npcs.find(n => n.def.id === targetId && n.behavior !== NpcBehavior.DEAD);
            if (!npc) return false;
            inst.openDialogue(session, npc);
            return true;
        }

        return false;
    }

    // =========================================================================
    // DIALOGUE & QUEST ACTIONS
    // =========================================================================
    private canTurnInQuest(session: GameSessionLogic, npc: NpcRuntimeEntity): boolean {
        const q = npc.def.quest;
        if (!q || npc.questStatus === NpcQuestStatus.COMPLETED || npc.questStatus === NpcQuestStatus.FAILED) return false;
        if (npc.questStatus === NpcQuestStatus.READY_TO_TURN_IN) return true;
        if (q.type === NpcQuestType.QUEST_FOOD) {
            const buf = session.state.careerStats?.statsBuffer;
            const totalFood = buf ? ((buf[StatID.CAMP_MEAT] || 0) + (buf[StatID.CAMP_FISH] || 0)) : 0;
            return totalFood >= (q.requiredFood ?? 1);
        }
        if (q.type === NpcQuestType.QUEST_MEDKIT) {
            return this.ownedQuestItems.has(`medkit_${npc.def.id}`);
        }
        if (q.type === NpcQuestType.QUEST_RESCUE) {
            return npc.scriptTriggered && npc.pursuerCount <= 0;
        }
        return false;
    }

    private openDialogue(session: GameSessionLogic, npc: NpcRuntimeEntity) {
        this.activeDialogueNpc = npc;
        npc.hasMetPlayer = true;
        UISounds.playClick();

        // Pause gameplay input & unlock cursor while talking
        if (session.state.sectorState) {
            session.state.sectorState.isInputDisabled = true;
            session.state.sectorState.isEnemyUpdateDisabled = true;
        }
        session.engine.input.setExternalCursorFree(true);

        const ready = this.canTurnInQuest(session, npc);
        let text = loc(npc.def.greeting);
        if (npc.questStatus === NpcQuestStatus.COMPLETED && npc.def.completedGreeting) {
            text = loc(npc.def.completedGreeting);
        } else if (ready && npc.def.turnInGreeting) {
            text = loc(npc.def.turnInGreeting);
        } else if (npc.questStatus === NpcQuestStatus.ACTIVE && npc.def.activeQuestGreeting) {
            text = loc(npc.def.activeQuestGreeting);
        }

        const choices = this.buildDialogueChoices(npc, ready);
        NpcSystem.emitDialogue({
            npcId: npc.def.id,
            name: loc(npc.def.name),
            role: npc.def.role,
            text,
            questStatus: npc.questStatus,
            canTurnIn: ready,
            choices
        });
    }

    private buildDialogueChoices(npc: NpcRuntimeEntity, readyToTurnIn: boolean): ActiveNpcDialogue['choices'] {
        const out: ActiveNpcDialogue['choices'] = [];
        for (let i = 0; i < npc.def.choices.length; i++) {
            const c = npc.def.choices[i];
            if (c.action === 'ACCEPT_QUEST' && npc.questStatus !== NpcQuestStatus.AVAILABLE) continue;
            if (c.action === 'TURN_IN_QUEST' && !readyToTurnIn) continue;

            let highlight: 'purple' | 'gold' | 'white' = 'white';
            if (c.action === 'OPEN_ARMORY' || c.action === 'REVEAL_TIP') highlight = 'gold';
            else if (c.action === 'OPEN_SKILLS' || c.action === 'ACCEPT_QUEST' || c.action === 'TURN_IN_QUEST' || c.action === 'REVEAL_WEAPON_CLUE') highlight = 'purple';

            out.push({ id: c.id, label: loc(c.label), action: c.action, highlight });
        }

        // Always allow turning in food quest directly when player already has food!
        if (readyToTurnIn && !out.some(c => c.action === 'TURN_IN_QUEST') && npc.def.quest) {
            out.unshift({
                id: '__turn_in__',
                label: `${t('ui.complete_quest')}: ${loc(npc.def.quest.title)}`,
                action: 'TURN_IN_QUEST',
                highlight: 'purple'
            });
        }

        out.push({ id: '__close__', label: t('ui.leave_conversation'), action: 'CLOSE', highlight: 'white' });
        return out;
    }

    public static selectDialogueChoice(choiceId: string) {
        const inst = NpcSystem._instance;
        if (!inst || !inst.activeDialogueNpc || !inst.activeSession) return;
        const session = inst.activeSession;
        const npc = inst.activeDialogueNpc;

        if (choiceId === '__close__') {
            NpcSystem.closeDialogue();
            return;
        }

        if (choiceId === '__turn_in__') {
            inst.completeQuest(session, npc);
            const replyText = npc.def.turnInGreeting ? loc(npc.def.turnInGreeting) : t('ui.quest_completed');
            NpcSystem.emitDialogue({
                npcId: npc.def.id,
                name: loc(npc.def.name),
                role: npc.def.role,
                text: replyText,
                questStatus: npc.questStatus,
                canTurnIn: false,
                choices: inst.buildDialogueChoices(npc, false)
            });
            return;
        }

        const choice: NpcDialogueChoice | undefined = npc.def.choices.find(c => c.id === choiceId);
        if (!choice) return;
        UISounds.playClick();

        if (choice.waypoint) {
            NpcSystem.addWaypoint({
                id: choice.waypoint.id,
                x: choice.waypoint.x,
                z: choice.waypoint.z,
                label: loc(choice.waypoint.label),
                color: choice.waypoint.color
            });
        }

        if (choice.action === 'OPEN_ARMORY') {
            NpcSystem.closeDialogue();
            session.setOverlay?.(OverlayType.TERMINAL_ARMORY);
            return;
        }
        if (choice.action === 'OPEN_SKILLS') {
            NpcSystem.closeDialogue();
            session.setOverlay?.(OverlayType.TERMINAL_SKILLS);
            return;
        }
        if (choice.action === 'ACCEPT_QUEST' && npc.def.quest && npc.questStatus === NpcQuestStatus.AVAILABLE) {
            npc.questStatus = NpcQuestStatus.ACTIVE;
            const q = npc.def.quest;
            if (q.type === NpcQuestType.QUEST_MEDKIT && q.targetX !== undefined && q.targetZ !== undefined) {
                inst.spawnQuestMedkit(npc.def.id, q.targetX, q.targetZ);
                NpcSystem.addWaypoint({
                    id: `wp_quest_${npc.def.id}`,
                    x: q.targetX,
                    z: q.targetZ,
                    label: loc(q.title),
                    color: 'purple'
                });
            }
        }
        if (choice.action === 'TURN_IN_QUEST') {
            inst.completeQuest(session, npc);
        }
        if (choice.action === 'PET_DOG') {
            NpcSystem.closeDialogue();
            inst.petAnimTimer = 1.15;
            inst.petToggle = !inst.petToggle;
            const isEn = getLocale() === 'en';
            const line = inst.petToggle
                ? (isEn ? 'Good boy!' : 'Duktig vovve!')
                : (isEn ? 'Cozy...' : 'Mysigt...');
            UIEventRingBuffer.pushString(UIEventType.CHAT_BUBBLE, line, 2400, session.state.simTime);
            UISounds.playConfirm();
            return;
        }
        if (choice.action === 'FOLLOW_PLAYER') {
            NpcSystem.closeDialogue();
            npc.behavior = NpcBehavior.FOLLOWING;
            npc.followTimer = 50.0;
            const line = getLocale() === 'en' ? 'Come here!' : 'Kom hit!';
            UIEventRingBuffer.pushString(UIEventType.CHAT_BUBBLE, line, 2400, session.state.simTime);
            UISounds.playConfirm();
            return;
        }
        if (choice.action === 'CLOSE') {
            NpcSystem.closeDialogue();
            return;
        }

        const ready = inst.canTurnInQuest(session, npc);
        NpcSystem.emitDialogue({
            npcId: npc.def.id,
            name: loc(npc.def.name),
            role: npc.def.role,
            text: loc(choice.reply),
            questStatus: npc.questStatus,
            canTurnIn: ready,
            choices: inst.buildDialogueChoices(npc, ready)
        });
    }

    public static closeDialogue() {
        const inst = NpcSystem._instance;
        NpcSystem.emitDialogue(null);
        if (!inst || !inst.activeSession) return;
        inst.activeDialogueNpc = null;
        if (inst.activeSession.state.sectorState) {
            inst.activeSession.state.sectorState.isInputDisabled = false;
            inst.activeSession.state.sectorState.isEnemyUpdateDisabled = false;
        }
        inst.activeSession.engine.input.setExternalCursorFree(false);
    }

    private completeQuest(session: GameSessionLogic, npc: NpcRuntimeEntity) {
        const q = npc.def.quest;
        if (!q || npc.questStatus === NpcQuestStatus.COMPLETED) return;

        // Consume food if QUEST_FOOD
        if (q.type === NpcQuestType.QUEST_FOOD && session.state.careerStats?.statsBuffer) {
            let need = q.requiredFood ?? 1;
            const buf = session.state.careerStats.statsBuffer;
            const takeMeat = Math.min(buf[StatID.CAMP_MEAT] || 0, need);
            buf[StatID.CAMP_MEAT] -= takeMeat;
            need -= takeMeat;
            if (need > 0) {
                const takeFish = Math.min(buf[StatID.CAMP_FISH] || 0, need);
                buf[StatID.CAMP_FISH] -= takeFish;
            }
        }

        npc.questStatus = NpcQuestStatus.COMPLETED;
        if (npc.behavior === NpcBehavior.INJURED) npc.behavior = NpcBehavior.HIDING;
        if (npc.markerMesh) npc.markerMesh.visible = false;
        NpcSystem.removeWaypoint(`wp_return_${npc.def.id}`);
        NpcSystem.removeWaypoint(`wp_quest_${npc.def.id}`);

        // Grant rewards
        const pBuf = session.state.player.statsBuffer;
        if (pBuf) {
            pBuf[StatID.SCRAP] += q.rewardScrap;
            pBuf[StatID.TOTAL_SCRAP_COLLECTED] += q.rewardScrap;
            pBuf[StatID.SKILL_POINTS] += q.rewardSp;
        }
        if (session.state.sessionStats) {
            session.state.sessionStats.scrapLooted += q.rewardScrap;
            session.state.sessionStats.spGained += q.rewardSp;
        }
        session.callbacks?.rewardXP?.(q.rewardXp);
        UISounds.playUpgrade();

        if (q.rewardWaypoint) {
            NpcSystem.addWaypoint({
                id: q.rewardWaypoint.id,
                x: q.rewardWaypoint.x,
                z: q.rewardWaypoint.z,
                label: loc(q.rewardWaypoint.label),
                color: q.rewardWaypoint.color
            });
        }
    }

    // =========================================================================
    // COMBAT DAMAGE, NOISE STARTLE & ZOMBIE FEAST HOOKS
    // =========================================================================
    public static notifyNoise(x: number, z: number, radius: number) {
        const inst = NpcSystem._instance;
        if (!inst) return;
        const rSq = Math.max(radius * radius, 24 * 24);
        for (let i = 0; i < inst.npcs.length; i++) {
            const n = inst.npcs[i];
            if (!n.def.isDog || n.behavior === NpcBehavior.DEAD) continue;
            const dx = n.x - x;
            const dz = n.z - z;
            if (dx * dx + dz * dz <= rSq) {
                n.behavior = NpcBehavior.FLEEING;
                n.followTimer = 0;
                const ang = Math.atan2(dx, dz) + (Math.random() - 0.5) * 0.5;
                n.fleeTargetX = n.x + Math.sin(ang) * 32;
                n.fleeTargetZ = n.z + Math.cos(ang) * 32;
            }
        }
    }

    public static hitPoint(session: GameSessionLogic, x: number, z: number, radius: number, damage: number): boolean {
        const inst = NpcSystem._instance;
        if (!inst || inst.npcs.length === 0) return false;

        let hitAny = false;
        for (let i = 0; i < inst.npcs.length; i++) {
            const n = inst.npcs[i];
            if (n.behavior === NpcBehavior.DEAD) continue;
            const dx = n.x - x;
            const dz = n.z - z;
            const r = radius + 0.65;
            if (dx * dx + dz * dz <= r * r) {
                inst.damageNpc(session, n, damage);
                hitAny = true;
            }
        }
        return hitAny;
    }

    private damageNpc(session: GameSessionLogic, n: NpcRuntimeEntity, damage: number) {
        if (n.behavior === NpcBehavior.DEAD) return;
        n.hp -= damage;

        FXSystem.spawnParticle(
            session.engine.scene,
            session.state.combat.particles,
            n.x, n.y + 1.1, n.z,
            FXParticleType.BLOOD_SPLATTER,
            6
        );

        if (n.hp <= 0) {
            n.hp = 0;
            n.behavior = NpcBehavior.DEAD;
            n.feastTimer = 15.0; // Zombies crouch & feast on the dead NPC for 15 seconds!
            if (n.questStatus !== NpcQuestStatus.COMPLETED) {
                n.questStatus = NpcQuestStatus.FAILED;
            }
            if (n.markerMesh) n.markerMesh.visible = false;
            NpcSystem.removeWaypoint(`wp_return_${n.def.id}`);
            NpcSystem.removeWaypoint(`wp_quest_${n.def.id}`);
            EnemySounds.playDeath(EnemyDeathState.SHOT, n.mesh.position);
        }
    }

    /**
     * Called by EnemyAI to find a freshly fallen NPC corpse within range for AIState.FEAST (15s).
     * Writes target coords into `outPos` (Zero-GC) and returns true if found.
     */
    public static findFeastTarget(ex: number, ez: number, maxDistSq: number, outPos: THREE.Vector3): boolean {
        const inst = NpcSystem._instance;
        if (!inst) return false;
        let bestDistSq = maxDistSq;
        let found = false;
        for (let i = 0; i < inst.npcs.length; i++) {
            const n = inst.npcs[i];
            if (n.behavior !== NpcBehavior.DEAD || n.feastTimer <= 0) continue;
            const dx = n.x - ex;
            const dz = n.z - ez;
            const dSq = dx * dx + dz * dz;
            if (dSq < bestDistSq) {
                bestDistSq = dSq;
                outPos.set(n.x, n.y, n.z);
                found = true;
            }
        }
        return found;
    }

    // =========================================================================
    // MAIN FRAME UPDATE (Zero-GC)
    // =========================================================================
    update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number) {
        this.activeSession = session;
        const playerGroup = session.playerGroup;
        if (!playerGroup) return;

        const px = playerGroup.position.x;
        const pz = playerGroup.position.z;
        const ground = session.engine.systems.ground;
        const tSec = renderTime * 0.001;

        // 0. Short crouch/petting gesture on player when petting a friendly dog
        if (this.petAnimTimer > 0) {
            this.petAnimTimer = Math.max(0, this.petAnimTimer - delta);
            const body = playerGroup.children[0];
            if (body) {
                const dip = this.petAnimTimer > 0 ? Math.sin(Math.min(1, this.petAnimTimer / 1.15) * Math.PI) * 0.38 : 0;
                body.position.y = (body.userData?.baseY ?? 1.375) - dip;
            }
        }

        // 1. Animate Purple Special Weapon Pickup
        if (this.specialWeapon && !this.specialWeapon.collected) {
            const sw = this.specialWeapon;
            sw.weaponMesh.rotation.y += delta * 1.45;
            sw.weaponMesh.position.y = 1.15 + Math.sin(tSec * 2.6) * 0.14;
            const pulse = 1.0 + Math.sin(tSec * 4.0) * 0.12;
            sw.ringMesh.scale.set(pulse, pulse, 1);
        }

        // 2. Sector 1 Generator-Controlled Workbench Lamp
        for (let i = 0; i < this.stations.length; i++) {
            const st = this.stations[i];
            if (st.def.requiresGeneratorLight && st.lampLight && st.lampBulb) {
                const secState = session.state?.sectorState;
                const genOn = !!(secState?.generatorActive || secState?.powerRestored || secState?.eventStates?.[0]?.b1);
                st.lampLight.intensity = genOn ? 4.5 : 0.0;
                (st.lampBulb.material as THREE.MeshStandardMaterial).emissiveIntensity = genOn ? 2.4 : 0.0;
            }
        }

        // 3. Step NPCs
        const enemies = session.state.enemies.pool;
        for (let i = 0; i < this.npcs.length; i++) {
            const n = this.npcs[i];
            const dxP = n.x - px;
            const dzP = n.z - pz;
            const distSqP = dxP * dxP + dzP * dzP;

            // Distance cull far NPCs (> 80m) unless actively following player
            if (distSqP > 6400 && n.behavior !== NpcBehavior.FOLLOWING) {
                if (n.mesh.visible) n.mesh.visible = false;
                continue;
            }
            if (!n.mesh.visible) n.mesh.visible = true;

            if (n.behavior === NpcBehavior.DEAD) {
                if (n.feastTimer > 0) n.feastTimer = Math.max(0, n.feastTimer - delta);
                if (!n.deadSettled) {
                    n.mesh.rotation.x += (-Math.PI * 0.5 - n.mesh.rotation.x) * Math.min(1, delta * 9);
                    n.mesh.position.y = n.y + 0.22;
                    if (Math.abs(n.mesh.rotation.x + Math.PI * 0.5) < 0.02) n.deadSettled = true;
                }
                continue;
            }

            // Bob floating '!' quest/clue marker
            if (n.markerMesh && n.markerMesh.visible) {
                n.markerMesh.position.y = 3.25 + Math.sin(tSec * 3.8 + i) * 0.14;
                n.markerMesh.rotation.y += delta * 1.8;
            }

            // Scripted chase trigger (e.g. Pizzeria family in Sector 0, Rail worker in Sector 1)
            if (n.behavior === NpcBehavior.CHASED && !n.scriptTriggered) {
                const trigR = n.def.scriptTriggerRadius ?? 26;
                if (distSqP <= trigR * trigR) {
                    n.scriptTriggered = true;
                    n.behavior = NpcBehavior.FLEEING;
                    if (n.def.quest && n.questStatus === NpcQuestStatus.AVAILABLE) {
                        n.questStatus = NpcQuestStatus.ACTIVE;
                    }
                    // Shout for help!
                    if (n.def.barks && n.def.barks.length > 0) {
                        UIEventRingBuffer.pushString(UIEventType.CHAT_BUBBLE, loc(n.def.barks[0]), 3500, simTime);
                    }
                    // Spawn 2 pursuing Runners behind the NPC if this NPC owns the rescue quest
                    if (n.def.quest?.type === NpcQuestType.QUEST_RESCUE && session.spawnEnemies) {
                        const spawnArr: any[] = [];
                        for (let p = 0; p < 2; p++) {
                            spawnArr.push({
                                type: EnemyType.RUNNER,
                                x: n.x - 9 - p * 2.5,
                                z: n.z + (p === 0 ? -2.5 : 2.5)
                            });
                        }
                        session.spawnEnemies(spawnArr);
                        n.pursuerCount = 2;
                    }
                }
            }

            // Zombie threat scan & zombie melee damage to NPCs
            let threatX = 0;
            let threatZ = 0;
            let closestEnemySq = 18 * 18;
            let nearbyZombies = 0;
            for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
                const e = enemies[eIdx];
                if (e.deathState !== EnemyDeathState.ALIVE || (e.statusFlags & EnemyFlags.DEAD) !== 0) continue;
                const edx = e.mesh.position.x - n.x;
                const edz = e.mesh.position.z - n.z;
                const edSq = edx * edx + edz * edz;
                if (edSq < closestEnemySq) {
                    closestEnemySq = edSq;
                    threatX = e.mesh.position.x;
                    threatZ = e.mesh.position.z;
                }
                if (edSq < 22 * 22) nearbyZombies++;
                // Zombie melee bite on NPC!
                if (edSq < 2.2 * 2.2) {
                    this.damageNpc(session, n, 24 * delta);
                    if ((n.behavior as NpcBehavior) === NpcBehavior.DEAD) break;
                }
            }
            if ((n.behavior as NpcBehavior) === NpcBehavior.DEAD) continue;

            if (n.scriptTriggered && n.def.quest?.type === NpcQuestType.QUEST_RESCUE) {
                n.pursuerCount = nearbyZombies;
                if (nearbyZombies === 0 && n.questStatus === NpcQuestStatus.ACTIVE) {
                    n.questStatus = NpcQuestStatus.READY_TO_TURN_IN;
                    n.behavior = NpcBehavior.HIDING;
                }
            }

            // Movement for FOLLOWING dog NPC (follows player like a family member; zombies scare it away!)
            if (n.def.isDog && n.behavior === NpcBehavior.FOLLOWING) {
                n.followTimer = (n.followTimer ?? 45.0) - delta;
                if (closestEnemySq < 9.5 * 9.5) {
                    // Zombies nearby scare the dog away!
                    n.behavior = NpcBehavior.FLEEING;
                    n.followTimer = 0;
                    const ang = Math.atan2(n.x - threatX, n.z - threatZ);
                    n.fleeTargetX = n.x + Math.sin(ang) * 32;
                    n.fleeTargetZ = n.z + Math.cos(ang) * 32;
                } else if (n.followTimer <= 0) {
                    n.behavior = NpcBehavior.HIDING;
                } else {
                    const fx = px - n.x;
                    const fz = pz - n.z;
                    const d = Math.hypot(fx, fz);
                    let mode: 'idle' | 'walk' | 'run' = 'idle';
                    if (d > 2.8) {
                        const spd = d > 6.5 ? 7.2 : 4.2;
                        mode = d > 6.5 ? 'run' : 'walk';
                        n.x += (fx / d) * spd * delta;
                        n.z += (fz / d) * spd * delta;
                        n.rotY = Math.atan2(fx, fz);
                        n.y = ground ? ground.getGroundHeight(n.x, n.z, session) : n.y;
                        n.mesh.position.set(n.x, n.y, n.z);
                        n.mesh.rotation.y = n.rotY;
                    }
                    n.animPhase += delta * WildlifeAnimator.getPhaseRate(WildlifeSpecies.DOG, mode);
                    WildlifeAnimator.update(n.mesh, WildlifeSpecies.DOG, mode, n.animPhase, tSec, delta, n.y, true);
                }
                continue;
            }

            // Movement for fleeing NPCs
            if (n.behavior === NpcBehavior.FLEEING) {
                let dirX = 0;
                let dirZ = 0;
                if (closestEnemySq < 18 * 18) {
                    dirX = n.x - threatX;
                    dirZ = n.z - threatZ;
                } else {
                    dirX = n.fleeTargetX - n.x;
                    dirZ = n.fleeTargetZ - n.z;
                }
                const len = Math.hypot(dirX, dirZ);
                if (len > 0.5) {
                    const spd = n.def.isDog ? 8.2 : 4.6;
                    n.x += (dirX / len) * spd * delta;
                    n.z += (dirZ / len) * spd * delta;
                    n.rotY = Math.atan2(dirX, dirZ);
                    n.y = ground ? ground.getGroundHeight(n.x, n.z, session) : n.y;
                    n.mesh.position.set(n.x, n.y, n.z);
                    n.mesh.rotation.y = n.rotY;
                    if (n.def.isDog) {
                        n.animPhase += delta * WildlifeAnimator.getPhaseRate(WildlifeSpecies.DOG, 'run');
                        WildlifeAnimator.update(n.mesh, WildlifeSpecies.DOG, 'run', n.animPhase, tSec, delta, n.y, true);
                    } else {
                        n.animPhase += delta * 11.0;
                        const rig = n.mesh.userData?.rig;
                        if (rig) {
                            const s = Math.sin(n.animPhase) * 0.65;
                            rig.leftHip.rotation.x = s;
                            rig.rightHip.rotation.x = -s;
                            rig.leftShoulder.rotation.x = -s * 0.8;
                            rig.rightShoulder.rotation.x = s * 0.8;
                        }
                    }
                } else if (n.def.isDog) {
                    n.behavior = NpcBehavior.HIDING;
                }
                n.barkTimer -= delta;
                if (n.barkTimer <= 0 && distSqP < 30 * 30 && n.def.barks && n.def.barks.length > 0) {
                    n.barkTimer = 5.5 + Math.random() * 3.0;
                    const bark = n.def.barks[Math.floor(Math.random() * n.def.barks.length)];
                    UIEventRingBuffer.pushString(UIEventType.CHAT_BUBBLE, loc(bark), 2600, simTime);
                }
            } else if (n.behavior === NpcBehavior.INJURED) {
                // Sitting/hunched wounded posture on the ground
                n.mesh.position.y = n.y - 0.35;
                const rig = n.mesh.userData?.rig;
                if (rig) {
                    rig.torso.rotation.x = 0.28 + Math.sin(tSec * 2.4) * 0.04;
                    rig.leftHip.rotation.x = -1.25;
                    rig.rightHip.rotation.x = -1.05;
                    rig.leftKnee.rotation.x = 1.45;
                    rig.rightKnee.rotation.x = 1.15;
                }
            } else {
                // HIDING: gently face player when nearby
                if (distSqP < 12 * 12) {
                    const targetYaw = Math.atan2(px - n.x, pz - n.z);
                    let diff = targetYaw - n.rotY;
                    while (diff > Math.PI) diff -= Math.PI * 2;
                    while (diff < -Math.PI) diff += Math.PI * 2;
                    n.rotY += diff * Math.min(1, delta * 4.5);
                    n.mesh.rotation.y = n.rotY;
                }
                if (n.def.isDog) {
                    n.animPhase += delta * WildlifeAnimator.getPhaseRate(WildlifeSpecies.DOG, 'idle');
                    WildlifeAnimator.update(n.mesh, WildlifeSpecies.DOG, 'idle', n.animPhase, tSec, delta, n.y, true);
                }
            }
        }
    }

    // =========================================================================
    // CLEANUP
    // =========================================================================
    clear() {
        const disposeGroup = (g: THREE.Object3D) => {
            if (g.parent) g.parent.remove(g);
            g.traverse((obj: any) => {
                if (obj.geometry && !obj.geometry.userData?.isSharedAsset) obj.geometry.dispose();
                if (obj.material) {
                    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                    for (let i = 0; i < mats.length; i++) {
                        if (!mats[i].userData?.isSharedAsset) mats[i].dispose();
                    }
                }
            });
        };

        for (let i = 0; i < this.npcs.length; i++) disposeGroup(this.npcs[i].mesh);
        this.npcs.length = 0;

        for (let i = 0; i < this.stations.length; i++) {
            if (this.stations[i].benchGroup) disposeGroup(this.stations[i].benchGroup!);
        }
        this.stations.length = 0;

        if (this.specialWeapon) {
            if (this.specialWeapon.glowLight) {
                this.specialWeapon.glowLight.intensity = 0;
                this.specialWeapon.glowLight.active = false;
            }
            disposeGroup(this.specialWeapon.group);
            this.specialWeapon = null;
        }

        for (let i = 0; i < this.questItems.length; i++) disposeGroup(this.questItems[i].group);
        this.questItems.length = 0;
        this.ownedQuestItems.clear();
        this.activeDialogueNpc = null;

        NpcSystem._activeWaypoints.length = 0;
        NpcSystem.emitWaypoints();
        NpcSystem.emitDialogue(null);
    }
}
