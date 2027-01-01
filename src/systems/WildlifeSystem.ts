import * as THREE from 'three';
import { System, SystemID } from './System';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { WildlifeEntity, WildlifeSpecies, WildlifeState, WILDLIFE_SPECS } from '../types/WildlifeTypes';
import { createWildlifeModel } from '../utils/assets/models/WildlifeModels';
import { WildlifeAnimator } from '../entities/wildlife/WildlifeAnimator';
import { FXSystem } from './FXSystem';
import { FXParticleType } from '../types/FXTypes';
import { StatID } from '../types/CareerStats';
import { UIEventBridge, InteractionPromptId } from './ui/UIEventBridge';
import { InputAction } from '../core/engine/InputManager';
import { audioEngine } from '../utils/audio/AudioEngine';
import { t } from '../utils/i18n';

// ============================================================================
// ZERO-GC SCRATCHPADS
// ============================================================================
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _screenPos = new THREE.Vector3();
// Static 5-direction shoreline probe offsets (slot 0 overwritten in-place with player forward vector)
const _shoreDirs = new Float32Array([0, 0, 1, 0, -1, 0, 0, 1, 0, -1]);

// ============================================================================
// PROCEDURAL WILDLIFE AUDIO (Zero external assets, lightweight WebAudio)
// ============================================================================
const WildlifeAudio = {
    _sharedNoiseBuf: null as AudioBuffer | null,
    _timers: [] as ReturnType<typeof setTimeout>[],

    _schedule(fn: () => void, ms: number) {
        const id = setTimeout(() => {
            const idx = this._timers.indexOf(id);
            if (idx >= 0) this._timers.splice(idx, 1);
            fn();
        }, ms);
        this._timers.push(id);
    },

    clearTimers() {
        for (let i = 0; i < this._timers.length; i++) clearTimeout(this._timers[i]);
        this._timers.length = 0;
    },

    _getNoiseBuffer(ctx: AudioContext): AudioBuffer {
        if (this._sharedNoiseBuf && this._sharedNoiseBuf.sampleRate === ctx.sampleRate) {
            return this._sharedNoiseBuf;
        }
        const len = Math.floor(ctx.sampleRate * 0.6);
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        this._sharedNoiseBuf = buf;
        return buf;
    },

    _playTone(freqStart: number, freqEnd: number, duration: number, type: OscillatorType, gainPeak: number, noiseMix = 0) {
        try {
            const ctx = (audioEngine as any).audioContext as AudioContext | undefined;
            if (!ctx || ctx.state !== 'running') return;
            const now = ctx.currentTime;
            const gain = ctx.createGain();
            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.linearRampToValueAtTime(gainPeak, now + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
            gain.connect((audioEngine as any).sfxUserGain || ctx.destination);

            const osc = ctx.createOscillator();
            osc.type = type;
            osc.frequency.setValueAtTime(freqStart, now);
            osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
            osc.connect(gain);
            osc.start(now);
            osc.stop(now + duration + 0.02);

            if (noiseMix > 0) {
                const nGain = ctx.createGain();
                nGain.gain.value = noiseMix;
                const src = ctx.createBufferSource();
                src.buffer = this._getNoiseBuffer(ctx);
                src.connect(nGain);
                nGain.connect(gain);
                src.start(now, 0, duration);
            }
        } catch {
            // Audio context not ready
        }
    },

    playStartle(species: WildlifeSpecies) {
        switch (species) {
            case WildlifeSpecies.CROW:
                this._playTone(760, 480, 0.20, 'sawtooth', 0.14, 0.35);
                this._schedule(() => this._playTone(720, 450, 0.22, 'sawtooth', 0.12, 0.3), 170);
                break;
            case WildlifeSpecies.DEER:
                this._playTone(460, 210, 0.18, 'triangle', 0.16, 0.45);
                break;
            case WildlifeSpecies.MOOSE:
                this._playTone(135, 82, 0.42, 'sawtooth', 0.20, 0.25);
                break;
            case WildlifeSpecies.LYNX:
                this._playTone(950, 620, 0.26, 'sawtooth', 0.10, 0.85);
                break;
            case WildlifeSpecies.CAT:
                this._playTone(620, 880, 0.22, 'sine', 0.12, 0);
                break;
            case WildlifeSpecies.DOG:
                this._playTone(340, 175, 0.15, 'sawtooth', 0.16, 0.2);
                this._schedule(() => this._playTone(360, 185, 0.14, 'sawtooth', 0.14, 0.2), 160);
                break;
            case WildlifeSpecies.FISH:
                this._playTone(280, 120, 0.16, 'sine', 0.10, 0.5);
                break;
            case WildlifeSpecies.CHICKEN:
                this._playTone(540, 860, 0.10, 'triangle', 0.16, 0.25);
                this._schedule(() => this._playTone(620, 940, 0.11, 'triangle', 0.15, 0.25), 110);
                this._schedule(() => this._playTone(580, 980, 0.14, 'sawtooth', 0.13, 0.30), 230);
                this._schedule(() => this._playTone(520, 740, 0.12, 'triangle', 0.11, 0.20), 370);
                break;
        }
    },

    playCarveSlice() {
        this._playTone(260, 110, 0.16, 'triangle', 0.14, 0.7);
    },

    playFishingCast() {
        this._playTone(520, 180, 0.22, 'sine', 0.12, 0.4);
    },

    playFishingBite() {
        this._playTone(420, 680, 0.14, 'sine', 0.18, 0.55);
        this._schedule(() => this._playTone(310, 160, 0.18, 'sine', 0.15, 0.5), 110);
    },

    playFishingCatch() {
        this._playTone(440, 880, 0.18, 'triangle', 0.18, 0);
        this._schedule(() => this._playTone(660, 990, 0.22, 'triangle', 0.16, 0), 120);
    }
};

// ============================================================================
// FLOATING TOAST HELPER (Zero React churn — lightweight DOM notification)
// ============================================================================
function showBackpackToast(text: string, accent = '#4ade80') {
    if (typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.textContent = text;
    el.style.cssText = [
        'position:fixed',
        'left:50%',
        'bottom:22%',
        'transform:translate(-50%, 10px)',
        'padding:10px 20px',
        'background:rgba(10,14,20,0.88)',
        `border:1px solid ${accent}`,
        'border-radius:6px',
        `color:${accent}`,
        'font-family:monospace',
        'font-weight:700',
        'font-size:14px',
        'letter-spacing:0.08em',
        'text-transform:uppercase',
        'z-index:9999',
        'pointer-events:none',
        'opacity:0',
        'transition:opacity 0.22s ease, transform 0.22s ease',
        'box-shadow:0 4px 18px rgba(0,0,0,0.55)'
    ].join(';');
    document.body.appendChild(el);
    requestAnimationFrame(() => {
        el.style.opacity = '1';
        el.style.transform = 'translate(-50%, 0)';
    });
    setTimeout(() => {
        el.style.opacity = '0';
        el.style.transform = 'translate(-50%, -12px)';
        setTimeout(() => el.remove(), 260);
    }, 2400);
}

// ============================================================================
// WILDLIFE SYSTEM
// ============================================================================
export class WildlifeSystem implements System {
    readonly systemId = SystemID.WILDLIFE;
    id = 'wildlife_system';
    enabled = true;
    persistent = false;

    private static _instance: WildlifeSystem | null = null;
    public static getInstance(): WildlifeSystem | null {
        return WildlifeSystem._instance;
    }

    public entities: WildlifeEntity[] = [];
    private nextId = 1;
    private scene: THREE.Scene | null = null;

    // --- CARVING (SKINNING) STATE ---
    public isCarving = false;
    private carvingTarget: WildlifeEntity | null = null;
    private carvingTimer = 0;
    private carvingSliceTick = 0;
    private knifeMesh: THREE.Group | null = null;

    // --- SHORELINE FISHING STATE ---
    public isFishing = false;
    private fishingPhase: 'CASTING' | 'WAITING' | 'BITE' | 'REELING' = 'WAITING';
    private fishingTimer = 0;
    private bobberPos = new THREE.Vector3();
    private fishingRodGroup: THREE.Group | null = null;
    private bobberGroup: THREE.Group | null = null;
    private bobberRing: THREE.Mesh | null = null;
    private fishingLine: THREE.Line | null = null;
    private fishingLineGeo: THREE.BufferGeometry | null = null;
    private fishingClickBound: ((e: MouseEvent) => void) | null = null;
    private fishingTouchBound: ((e: TouchEvent) => void) | null = null;
    private activeSession: GameSessionLogic | null = null;
    private lastShoreCheckTime = 0;
    private nearShore = false;
    private shoreWaterX = 0;
    private shoreWaterZ = 0;

    // --- COLD BREATH TIMERS (Player & Family) ---
    private playerBreathTimer = 1.4;
    private familyBreathTimers: Float32Array = new Float32Array(16);

    constructor() {
        WildlifeSystem._instance = this;
        for (let i = 0; i < 16; i++) this.familyBreathTimers[i] = 0.8 + Math.random() * 2.5;
    }

    init(session: GameSessionLogic) {
        this.activeSession = session;
        this.scene = session.engine.scene;
        this.clear();
        WildlifeSystem._instance = this;

        if (!session.state.world.isPlayground) {
            this.spawnForSector(session);
        }
    }

    clear() {
        WildlifeAudio.clearTimers();
        this.cancelFishing();
        this.stopCarving(null);

        if (this.scene) {
            for (let i = 0; i < this.entities.length; i++) {
                const mesh = this.entities[i].mesh;
                this.scene.remove(mesh);
                mesh.traverse((child: any) => {
                    if (!child.isMesh) return;
                    if (child.geometry && !child.geometry.userData?.isSharedAsset) child.geometry.dispose();
                    if (child.material) {
                        if (Array.isArray(child.material)) {
                            for (let m = 0; m < child.material.length; m++) {
                                if (child.material[m] && !child.material[m].userData?.isSharedAsset) child.material[m].dispose();
                            }
                        } else if (!child.material.userData?.isSharedAsset) {
                            child.material.dispose();
                        }
                    }
                });
            }
        }
        this.entities.length = 0;
        this.nextId = 1;
    }

    // ========================================================================
    // SECTOR SPAWNING (Nordic distribution across forests, roads, wires & lakes)
    // ========================================================================
    private spawnForSector(session: GameSessionLogic) {
        const scene = session.engine.scene;
        const ground = session.engine.systems.ground;
        const water = session.engine.systems.water;
        const sectorIdx = (session.state.world as any).currentSector ?? (session.state.world as any).sectorId ?? 0;

        const getWaterLevel = (x: number, z: number): number => {
            if (!water) return -0.05;
            water.sampleWaterStatic(x, z);
            return water.getBuoyancyResult().waterLevel ?? -0.05;
        };

        const isLandValid = (x: number, z: number): boolean => {
            if (water && water.sampleWaterStatic(x, z)) return false;
            return true;
        };

        const addAnimal = (
            species: WildlifeSpecies,
            x: number,
            z: number,
            groupId: number,
            variant = 0,
            perchedY = 0
        ) => {
            const spec = WILDLIFE_SPECS[species];
            const mesh = createWildlifeModel(species, variant);
            mesh.userData.isWildlife = true;
            mesh.userData.isDynamic = true;
            const gY = ground ? ground.getGroundHeight(x, z, session) : 0;
            const y = species === WildlifeSpecies.FISH
                ? getWaterLevel(x, z) - 0.16
                : (perchedY > 0 ? gY + perchedY : gY);

            mesh.position.set(x, y, z);
            const rotY = Math.random() * Math.PI * 2;
            mesh.rotation.y = rotY;
            scene.add(mesh);

            const initialState = species === WildlifeSpecies.CROW && perchedY > 0
                ? WildlifeState.PERCHED
                : (species === WildlifeSpecies.FISH ? WildlifeState.SWIM : WildlifeState.GRAZE);

            this.entities.push({
                id: this.nextId++,
                species,
                state: initialState,
                mesh,
                rig: mesh.userData.wildlifeRig || {},
                hp: spec.maxHp,
                maxHp: spec.maxHp,
                x, y, z,
                baseY: y,
                vx: 0, vz: 0, vy: 0,
                rotY,
                targetRotY: rotY,
                spawnX: x,
                spawnZ: z,
                stateTimer: 2 + Math.random() * 5,
                animPhase: Math.random() * Math.PI * 2,
                breathTimer: 1 + Math.random() * 3,
                groupId,
                hitFlashTimer: 0,
                discovered: false,
                swimRadius: 3.5 + Math.random() * 3.5,
                perchedY
            });
        };

        let groupCounter = 1;

        // 1. RÅDJUR (Deer) — 3 groups of 2-3 bounding near forest edges
        for (let g = 0; g < 3; g++) {
            const angle = (g * 2.1 + sectorIdx * 1.1) % (Math.PI * 2);
            const dist = 42 + g * 28;
            const cx = Math.cos(angle) * dist;
            const cz = Math.sin(angle) * dist;
            const count = 2 + (g % 2);
            const gid = groupCounter++;
            for (let i = 0; i < count; i++) {
                const px = cx + (Math.random() - 0.5) * 9;
                const pz = cz + (Math.random() - 0.5) * 9;
                if (isLandValid(px, pz)) addAnimal(WildlifeSpecies.DEER, px, pz, gid, i);
            }
        }

        // 2. ÄLG (Moose) — 2 solitary/pair moose in outer clearings
        for (let m = 0; m < 2; m++) {
            const angle = 0.8 + m * 2.9 + sectorIdx * 0.7;
            const dist = 68 + m * 35;
            const mx = Math.cos(angle) * dist;
            const mz = Math.sin(angle) * dist;
            if (isLandValid(mx, mz)) addAnimal(WildlifeSpecies.MOOSE, mx, mz, groupCounter++, m);
        }

        // 3. LODJUR (Lynx) — 1-2 rare stealthy lynx near rocky/forest outskirts
        for (let l = 0; l < 2; l++) {
            const angle = 1.9 + l * 3.1 + sectorIdx * 1.4;
            const dist = 76 + l * 32;
            const lx = Math.cos(angle) * dist;
            const lz = Math.sin(angle) * dist;
            if (isLandValid(lx, lz)) addAnimal(WildlifeSpecies.LYNX, lx, lz, groupCounter++, l);
        }

        // 4. KATT (Stray Cats) — 2 near village/buildings
        for (let c = 0; c < 2; c++) {
            const angle = 0.4 + c * 2.5 + sectorIdx * 0.9;
            const dist = 26 + c * 22;
            const cx = Math.cos(angle) * dist;
            const cz = Math.sin(angle) * dist;
            if (isLandValid(cx, cz)) addAnimal(WildlifeSpecies.CAT, cx, cz, groupCounter++, c);
        }

        // 5. HUND (Stray Dogs) — 2 near roads/outskirts
        for (let d = 0; d < 2; d++) {
            const angle = 3.6 + d * 2.2 + sectorIdx * 0.5;
            const dist = 34 + d * 26;
            const dx = Math.cos(angle) * dist;
            const dz = Math.sin(angle) * dist;
            if (isLandValid(dx, dz)) addAnimal(WildlifeSpecies.DOG, dx, dz, groupCounter++, d);
        }

        // 6. KRÅKOR (Crows) — Flocks on ground, trees, lamp posts & powerlines (especially Sector 1!)
        const crowFlocks = sectorIdx === 1 ? 5 : 4;
        for (let f = 0; f < crowFlocks; f++) {
            const angle = f * 1.45 + sectorIdx * 0.6;
            const dist = 22 + f * 24;
            const fx = Math.cos(angle) * dist;
            const fz = Math.sin(angle) * dist;
            const gid = groupCounter++;
            const isElevated = f % 2 === 1 || (sectorIdx === 1 && f >= 2);
            const perchH = isElevated ? (sectorIdx === 1 ? 6.2 : 4.4) : 0;
            const count = 3 + (f % 2);
            for (let i = 0; i < count; i++) {
                // Perched on powerlines/branches in a neat line or tight cluster
                const ox = isElevated ? (i - 1.5) * 1.15 : (Math.random() - 0.5) * 4.5;
                const oz = isElevated ? 0 : (Math.random() - 0.5) * 4.5;
                if (isLandValid(fx + ox, fz + oz)) {
                    addAnimal(WildlifeSpecies.CROW, fx + ox, fz + oz, gid, i, perchH);
                }
            }
        }

        // 8. HÖNS (Chickens) — Flock at the Egg Farm chicken coop in Sector 2 (+ small escaped farm flock in Sector 0/2)
        if (sectorIdx === 2) {
            // Egg Farm is at (275, -175) rotated 135°; coop yard sits right beside it around (287, -163)
            const coopX = 286;
            const coopZ = -164;
            const coopGid = groupCounter++;
            for (let h = 0; h < 8; h++) {
                const hx = coopX + (Math.random() - 0.5) * 11;
                const hz = coopZ + (Math.random() - 0.5) * 11;
                if (isLandValid(hx, hz)) addAnimal(WildlifeSpecies.CHICKEN, hx, hz, coopGid, h);
            }
        }
        // Additional roaming farm hen group in outer village / meadow
        {
            const fAngle = 2.6 + sectorIdx * 1.2;
            const fDist = 38 + sectorIdx * 12;
            const cx = Math.cos(fAngle) * fDist;
            const cz = Math.sin(fAngle) * fDist;
            const henGid = groupCounter++;
            for (let h = 0; h < 4; h++) {
                const hx = cx + (Math.random() - 0.5) * 6;
                const hz = cz + (Math.random() - 0.5) * 6;
                if (isLandValid(hx, hz)) addAnimal(WildlifeSpecies.CHICKEN, hx, hz, henGid, h);
            }
        }

        // 7. FISKAR (Fish) — Sample lakes/streams and place swimming schools
        if (water) {
            let schoolsSpawned = 0;
            for (let attempt = 0; attempt < 90 && schoolsSpawned < 4; attempt++) {
                const a = (attempt / 90) * Math.PI * 2 * 3;
                const r = 18 + (attempt % 15) * 9;
                const wx = Math.cos(a) * r;
                const wz = Math.sin(a) * r;
                if (water.sampleWaterStatic(wx, wz)) {
                    const gid = groupCounter++;
                    for (let k = 0; k < 3; k++) {
                        addAnimal(WildlifeSpecies.FISH, wx + (Math.random() - 0.5) * 4, wz + (Math.random() - 0.5) * 4, gid, k);
                    }
                    schoolsSpawned++;
                }
            }
        }
    }

    // ========================================================================
    // NOISE REACTION (Called by EnemyDetectionSystem.makeNoise)
    // ========================================================================
    public static notifyNoise(x: number, z: number, radius: number) {
        const inst = WildlifeSystem._instance;
        if (!inst) return;
        const rSq = Math.max(radius * radius, 256);
        for (let i = 0; i < inst.entities.length; i++) {
            const e = inst.entities[i];
            if (e.species === WildlifeSpecies.CAT || e.species === WildlifeSpecies.DOG) continue; // Tame pets don't bolt from ambient noise
            if (e.state === WildlifeState.DEAD || e.state === WildlifeState.LOOTED || e.state === WildlifeState.FLEE || e.state === WildlifeState.FLY_AWAY) continue;
            const dx = e.x - x;
            const dz = e.z - z;
            if (dx * dx + dz * dz <= rSq) {
                inst.startleGroup(e, x, z);
            }
        }
    }

    private startleGroup(trigger: WildlifeEntity, threatX: number, threatZ: number) {
        WildlifeAudio.playStartle(trigger.species);
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (e.groupId !== trigger.groupId) continue;
            if (e.state === WildlifeState.DEAD || e.state === WildlifeState.LOOTED) continue;

            const dx = e.x - threatX;
            const dz = e.z - threatZ;
            const baseAngle = Math.atan2(dx, dz) + (Math.random() - 0.5) * 0.55;
            e.targetRotY = baseAngle;
            e.rotY = baseAngle;

            if (e.species === WildlifeSpecies.CROW) {
                e.state = WildlifeState.FLY_AWAY;
                e.vy = 4.2 + Math.random() * 2.0;
                e.stateTimer = 7.0;
            } else {
                e.state = WildlifeState.FLEE;
                e.stateTimer = 6.5 + Math.random() * 3.0;
            }
        }
    }

    // ========================================================================
    // HUNTING / DAMAGE HOOKS (Bullets, Melee, Explosions)
    // ========================================================================
    public static hitPoint(session: GameSessionLogic, x: number, z: number, radius: number, damage: number): boolean {
        const inst = WildlifeSystem._instance;
        if (!inst || inst.entities.length === 0) return false;

        let hitAny = false;
        for (let i = 0; i < inst.entities.length; i++) {
            const e = inst.entities[i];
            if (e.state === WildlifeState.DEAD || e.state === WildlifeState.LOOTED || e.species === WildlifeSpecies.FISH) continue;
            const spec = WILDLIFE_SPECS[e.species];
            const r = radius + spec.hitRadius;
            const dx = e.x - x;
            const dz = e.z - z;
            if (dx * dx + dz * dz <= r * r) {
                inst.damageAnimal(session, e, damage, x, z);
                hitAny = true;
            }
        }
        return hitAny;
    }

    private damageAnimal(session: GameSessionLogic, e: WildlifeEntity, damage: number, hitX: number, hitZ: number) {
        e.hp -= damage;
        e.hitFlashTimer = 0.14;

        // Blood splatter feedback
        FXSystem.spawnParticle(
            session.engine.scene,
            session.state.combat.particles,
            e.x, e.y + 0.65, e.z,
            FXParticleType.BLOOD_SPLATTER,
            5
        );

        if (e.hp <= 0) {
            e.hp = 0;
            e.state = WildlifeState.DEAD;
            e.vx = 0;
            e.vz = 0;
            // Drop dead on its side (if crow was flying, fall to ground)
            const ground = session.engine.systems.ground;
            const gY = ground ? ground.getGroundHeight(e.x, e.z, session) : 0;
            e.y = gY + 0.16;
            e.mesh.position.set(e.x, e.y, e.z);
            e.mesh.rotation.z = Math.PI * 0.5;
            e.mesh.rotation.x = 0;

            // Kill stats for Hunt Challenge!
            if (session.state.careerStats?.statsBuffer && !session.state.world.isPlayground) {
                session.state.careerStats.statsBuffer[StatID.TOTAL_ANIMALS_HUNTED] += 1;
            }
            this.recordSpeciesDiscovery(session, e);
        } else {
            this.startleGroup(e, hitX, hitZ);
        }
    }

    private recordSpeciesDiscovery(session: GameSessionLogic, e: WildlifeEntity) {
        if (e.discovered || session.state.world.isPlayground) return;
        e.discovered = true;
        const career = session.state.careerStats;
        if (!career) return;
        if (!career.discoveredWildlife) {
            career.discoveredWildlife = new Uint8Array(64);
        }
        if (career.discoveredWildlife[e.species] !== 1) {
            career.discoveredWildlife[e.species] = 1;
            const label = t(`wildlife.${WILDLIFE_SPECS[e.species].key}` as any) || WILDLIFE_SPECS[e.species].key;
            showBackpackToast(`${t('wildlife.discovered_prefix' as any) || 'UPPTÄCKT:'} ${label}`, '#38bdf8');
        }
    }

    // ========================================================================
    // CARVING / SKINNING (Crouch + Knife + Blood Splatter -> Meat in Backpack)
    // ========================================================================
    private findNearestCarcass(px: number, pz: number): WildlifeEntity | null {
        let best: WildlifeEntity | null = null;
        let bestDistSq = 2.6 * 2.6;
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (e.state !== WildlifeState.DEAD) continue;
            const dx = e.x - px;
            const dz = e.z - pz;
            const dSq = dx * dx + dz * dz;
            if (dSq < bestDistSq) {
                bestDistSq = dSq;
                best = e;
            }
        }
        return best;
    }

    private ensureKnifeMesh(): THREE.Group {
        if (this.knifeMesh) return this.knifeMesh;
        const g = new THREE.Group();
        const handle = new THREE.Mesh(
            new THREE.CylinderGeometry(0.022, 0.024, 0.14, 6),
            new THREE.MeshStandardMaterial({ color: 0x3b2718, roughness: 0.85 })
        );
        handle.position.y = 0.05;
        g.add(handle);
        const blade = new THREE.Mesh(
            new THREE.BoxGeometry(0.016, 0.24, 0.048),
            new THREE.MeshStandardMaterial({ color: 0xd4dbe3, metalness: 0.85, roughness: 0.22 })
        );
        blade.position.y = 0.22;
        g.add(blade);
        g.rotation.x = Math.PI * 0.45;
        this.knifeMesh = g;
        return g;
    }

    private startCarving(session: GameSessionLogic, playerGroup: THREE.Group, target: WildlifeEntity) {
        this.isCarving = true;
        this.carvingTarget = target;
        this.carvingTimer = 1.45;
        this.carvingSliceTick = 0.15;

        // Face carcass
        const ang = Math.atan2(target.x - playerGroup.position.x, target.z - playerGroup.position.z);
        playerGroup.rotation.y = ang;

        // Attach knife to right hand & hide gun temporarily
        const rig = playerGroup.userData?.rig;
        const gun = session.state.player.nodes?.gun;
        if (gun) gun.visible = false;
        if (rig?.rightHand) {
            const knife = this.ensureKnifeMesh();
            if (knife.parent !== rig.rightHand) rig.rightHand.add(knife);
            knife.visible = true;
        }
        WildlifeAudio.playCarveSlice();
    }

    private stopCarving(session: GameSessionLogic | null) {
        if (!this.isCarving) return;
        this.isCarving = false;
        this.carvingTarget = null;
        if (this.knifeMesh) this.knifeMesh.visible = false;
        if (session) {
            const gun = session.state.player.nodes?.gun;
            if (gun) gun.visible = true;
            const playerGroup = (session as any).playerGroup || (session as any)._playerGroup;
            const rig = playerGroup?.userData?.rig;
            if (rig?.hips) rig.hips.position.y = 0;
        }
    }

    private updateCarving(session: GameSessionLogic, playerGroup: THREE.Group, delta: number) {
        if (!this.isCarving || !this.carvingTarget) return;

        // Cancel if player moves away or dodges
        const input = session.engine.input.state;
        const moving = input.actions[InputAction.UP] || input.actions[InputAction.DOWN] || input.actions[InputAction.LEFT] || input.actions[InputAction.RIGHT] || input.actions[InputAction.DODGE];
        if (moving) {
            this.stopCarving(session);
            return;
        }

        this.carvingTimer -= delta;
        this.carvingSliceTick -= delta;

        // Crouch + rhythmic knife slicing animation on player rig!
        const rig = playerGroup.userData?.rig;
        const tWave = Math.sin(this.carvingTimer * 16.0);
        if (rig) {
            if (rig.hips) rig.hips.position.y = -0.42;
            if (rig.torso) rig.torso.rotation.x = 0.58;
            if (rig.leftHip) rig.leftHip.rotation.x = -0.95;
            if (rig.leftKnee) rig.leftKnee.rotation.x = 1.45;
            if (rig.rightHip) rig.rightHip.rotation.x = -0.75;
            if (rig.rightKnee) rig.rightKnee.rotation.x = 1.25;
            if (rig.rightShoulder) rig.rightShoulder.rotation.x = -0.95 + tWave * 0.35;
            if (rig.rightElbow) rig.rightElbow.rotation.x = -0.65 + tWave * 0.25;
        }

        // Periodic blood splatter + knife sound
        if (this.carvingSliceTick <= 0) {
            this.carvingSliceTick = 0.34;
            WildlifeAudio.playCarveSlice();
            FXSystem.spawnParticle(
                session.engine.scene,
                session.state.combat.particles,
                this.carvingTarget.x, this.carvingTarget.y + 0.25, this.carvingTarget.z,
                FXParticleType.BLOOD_SPLATTER,
                6
            );
        }

        // Finish carving -> grant meat!
        if (this.carvingTimer <= 0) {
            const target = this.carvingTarget;
            const spec = WILDLIFE_SPECS[target.species];
            target.state = WildlifeState.LOOTED;
            target.mesh.visible = false;

            if (session.state.careerStats?.statsBuffer) {
                const statKey = spec.isFishYield ? StatID.CAMP_FISH : StatID.CAMP_MEAT;
                session.state.careerStats.statsBuffer[statKey] += spec.meatYield;
            }
            showBackpackToast(t('wildlife.meat_added' as any) || 'Meat added to backpack', '#f59e0b');
            this.stopCarving(session);
        }
    }

    // ========================================================================
    // SHORELINE FISHING (Cursor Unlock + Click on Bobber!)
    // ========================================================================
    private checkShoreline(session: GameSessionLogic, px: number, pz: number, rotY: number): boolean {
        const water = session.engine.systems.water;
        if (!water) return false;
        // Player must stand on dry shore / shallow edge
        if (water.sampleWaterStatic(px, pz)) return false;

        // Probe water ahead of player (and fallback around 4 directions) — Zero-GC
        _shoreDirs[0] = Math.sin(rotY);
        _shoreDirs[1] = Math.cos(rotY);
        for (let d = 0; d < 10; d += 2) {
            const tx = px + _shoreDirs[d] * 5.2;
            const tz = pz + _shoreDirs[d + 1] * 5.2;
            if (water.sampleWaterStatic(tx, tz)) {
                this.shoreWaterX = tx;
                this.shoreWaterZ = tz;
                return true;
            }
        }
        return false;
    }

    private ensureFishingVisuals(scene: THREE.Scene) {
        if (!this.fishingRodGroup) {
            const rodGroup = new THREE.Group();
            const pole = new THREE.Mesh(
                new THREE.CylinderGeometry(0.012, 0.026, 2.4, 6),
                new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.75 })
            );
            pole.position.set(0, 1.2, 0);
            rodGroup.add(pole);
            rodGroup.rotation.x = 0.85;
            this.fishingRodGroup = rodGroup;
        }

        if (!this.bobberGroup) {
            const bg = new THREE.Group();
            const topHalf = new THREE.Mesh(
                new THREE.SphereGeometry(0.16, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2),
                new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0x7f1d1d, emissiveIntensity: 0.65, roughness: 0.3 })
            );
            const botHalf = new THREE.Mesh(
                new THREE.SphereGeometry(0.16, 10, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
                new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 })
            );
            bg.add(topHalf, botHalf);

            // Pulsing bite indicator ring around bobber
            const ring = new THREE.Mesh(
                new THREE.RingGeometry(0.32, 0.52, 24),
                new THREE.MeshBasicMaterial({ color: 0x4ade80, side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false })
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.y = 0.04;
            ring.visible = false;
            bg.add(ring);
            this.bobberRing = ring;
            this.bobberGroup = bg;
        }

        if (!this.fishingLine) {
            this.fishingLineGeo = new THREE.BufferGeometry();
            this.fishingLineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
            this.fishingLine = new THREE.Line(
                this.fishingLineGeo,
                new THREE.LineBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.65 })
            );
            this.fishingLine.frustumCulled = false;
        }

        if (this.bobberGroup.parent !== scene) scene.add(this.bobberGroup);
        if (this.fishingLine.parent !== scene) scene.add(this.fishingLine);
    }

    private startFishing(session: GameSessionLogic, playerGroup: THREE.Group) {
        this.isFishing = true;
        this.fishingPhase = 'WAITING';
        this.fishingTimer = 2.0 + Math.random() * 2.8;

        // Face the water
        const ang = Math.atan2(this.shoreWaterX - playerGroup.position.x, this.shoreWaterZ - playerGroup.position.z);
        playerGroup.rotation.y = ang;

        const water = session.engine.systems.water;
        if (water) water.sampleWaterStatic(this.shoreWaterX, this.shoreWaterZ);
        const wY = water ? (water.getBuoyancyResult().waterLevel ?? -0.05) : -0.05;
        this.bobberPos.set(this.shoreWaterX, wY + 0.02, this.shoreWaterZ);

        this.ensureFishingVisuals(session.engine.scene);
        this.bobberGroup!.visible = true;
        this.bobberGroup!.position.copy(this.bobberPos);
        if (this.bobberRing) this.bobberRing.visible = false;
        this.fishingLine!.visible = true;

        const gun = session.state.player.nodes?.gun;
        if (gun) gun.visible = false;
        const rig = playerGroup.userData?.rig;
        if (rig?.rightHand && this.fishingRodGroup) {
            if (this.fishingRodGroup.parent !== rig.rightHand) rig.rightHand.add(this.fishingRodGroup);
            this.fishingRodGroup.visible = true;
        }

        // Release mouse cursor just like holding [CTRL] so player can click the bobber!
        session.engine.input.setExternalCursorFree(true);
        WildlifeAudio.playFishingCast();
        FXSystem.spawnParticle(session.engine.scene, session.state.combat.particles, this.bobberPos.x, this.bobberPos.y + 0.1, this.bobberPos.z, FXParticleType.SPLASH, 5);

        // Bind direct click / tap listener to detect clicking on the bobber
        this.unbindFishingListeners();
        this.fishingClickBound = (e: MouseEvent) => {
            if (e.button === 0) this.handleBobberClick(e.clientX, e.clientY);
        };
        this.fishingTouchBound = (e: TouchEvent) => {
            if (e.touches.length > 0) this.handleBobberClick(e.touches[0].clientX, e.touches[0].clientY);
        };
        window.addEventListener('mousedown', this.fishingClickBound);
        window.addEventListener('touchstart', this.fishingTouchBound, { passive: true });
    }

    private unbindFishingListeners() {
        if (this.fishingClickBound) {
            window.removeEventListener('mousedown', this.fishingClickBound);
            this.fishingClickBound = null;
        }
        if (this.fishingTouchBound) {
            window.removeEventListener('touchstart', this.fishingTouchBound);
            this.fishingTouchBound = null;
        }
    }

    private handleBobberClick(clientX: number, clientY: number) {
        if (!this.isFishing || !this.activeSession) return;
        const cam = this.activeSession.engine.camera?.threeCamera;
        if (!cam) return;

        // Project bobber world position to screen pixels
        _screenPos.copy(this.bobberPos).project(cam);
        const sx = (_screenPos.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-_screenPos.y * 0.5 + 0.5) * window.innerHeight;
        const dx = clientX - sx;
        const dy = clientY - sy;

        // Generous 68px click target around the bobber
        if (dx * dx + dy * dy <= 68 * 68) {
            if (this.fishingPhase === 'BITE') {
                this.completeFishCatch();
            } else {
                // Early tug — splash & reset wait slightly
                FXSystem.spawnParticle(
                    this.activeSession.engine.scene,
                    this.activeSession.state.combat.particles,
                    this.bobberPos.x, this.bobberPos.y + 0.1, this.bobberPos.z,
                    FXParticleType.SPLASH, 3
                );
            }
        }
    }

    private completeFishCatch() {
        if (!this.activeSession) return;
        const session = this.activeSession;
        WildlifeAudio.playFishingCatch();
        FXSystem.spawnParticle(
            session.engine.scene,
            session.state.combat.particles,
            this.bobberPos.x, this.bobberPos.y + 0.2, this.bobberPos.z,
            FXParticleType.SPLASH, 10
        );

        const career = session.state.careerStats;
        if (career?.statsBuffer && !session.state.world.isPlayground) {
            career.statsBuffer[StatID.CAMP_FISH] += 1;
            career.statsBuffer[StatID.TOTAL_FISH_CAUGHT] += 1;
            if (!career.discoveredWildlife) career.discoveredWildlife = new Uint8Array(64);
            career.discoveredWildlife[WildlifeSpecies.FISH] = 1;
        }

        showBackpackToast(t('wildlife.fish_added' as any) || 'Fish added to backpack', '#38bdf8');
        // Keep fishing smoothly so player can catch multiple fish until they walk away!
        this.fishingPhase = 'WAITING';
        this.fishingTimer = 2.2 + Math.random() * 2.8;
        if (this.bobberRing) this.bobberRing.visible = false;
    }

    public cancelFishing() {
        if (!this.isFishing) return;
        this.isFishing = false;
        this.unbindFishingListeners();
        if (this.bobberGroup) this.bobberGroup.visible = false;
        if (this.fishingLine) this.fishingLine.visible = false;
        if (this.fishingRodGroup) this.fishingRodGroup.visible = false;
        if (this.activeSession) {
            const gun = this.activeSession.state.player.nodes?.gun;
            if (gun) gun.visible = true;
            this.activeSession.engine.input.setExternalCursorFree(false);
        }
    }

    private updateFishing(session: GameSessionLogic, playerGroup: THREE.Group, delta: number, renderTime: number) {
        if (!this.isFishing) return;

        // Walking or dodging immediately cancels fishing and re-locks pointer!
        const input = session.engine.input.state;
        const moving =
            input.actions[InputAction.UP] ||
            input.actions[InputAction.DOWN] ||
            input.actions[InputAction.LEFT] ||
            input.actions[InputAction.RIGHT] ||
            input.actions[InputAction.DODGE] ||
            input.joystickMove.lengthSq() > 0.04;

        if (moving) {
            this.cancelFishing();
            return;
        }

        // Prevent shooting while fishing
        input.actions[InputAction.FIRE] = 0;

        this.fishingTimer -= delta;
        const water = session.engine.systems.water;
        if (water) water.sampleWaterStatic(this.bobberPos.x, this.bobberPos.z);
        const baseWaterY = water ? (water.getBuoyancyResult().waterLevel ?? -0.05) : -0.05;

        if (this.fishingPhase === 'WAITING') {
            this.bobberPos.y = baseWaterY + 0.02 + Math.sin(renderTime * 0.004) * 0.035;
            UIEventBridge.setInteractionPrompt(InteractionPromptId.FISH);
            if (this.fishingTimer <= 0) {
                this.fishingPhase = 'BITE';
                this.fishingTimer = 2.4; // Generous 2.4s bite window
                WildlifeAudio.playFishingBite();
                FXSystem.spawnParticle(
                    session.engine.scene,
                    session.state.combat.particles,
                    this.bobberPos.x, baseWaterY + 0.12, this.bobberPos.z,
                    FXParticleType.SPLASH, 8
                );
            }
        } else if (this.fishingPhase === 'BITE') {
            // Bobber plunges & bobs rapidly!
            this.bobberPos.y = baseWaterY - 0.10 + Math.sin(renderTime * 0.032) * 0.09;
            UIEventBridge.setInteractionPrompt(InteractionPromptId.FISHING_BITE);
            if (this.bobberRing) {
                this.bobberRing.visible = true;
                const s = 1.0 + Math.sin(renderTime * 0.018) * 0.25;
                this.bobberRing.scale.set(s, s, 1);
            }
            if (this.fishingTimer <= 0) {
                // Fish slipped away — back to waiting
                this.fishingPhase = 'WAITING';
                this.fishingTimer = 2.0 + Math.random() * 2.5;
                if (this.bobberRing) this.bobberRing.visible = false;
            }
        }

        if (this.bobberGroup) this.bobberGroup.position.copy(this.bobberPos);

        // Update taut line from rod tip to bobber
        if (this.fishingLineGeo && this.fishingRodGroup) {
            _v1.set(0, 2.35, 0);
            this.fishingRodGroup.localToWorld(_v1);
            const attr = this.fishingLineGeo.getAttribute('position') as THREE.BufferAttribute;
            attr.setXYZ(0, _v1.x, _v1.y, _v1.z);
            attr.setXYZ(1, this.bobberPos.x, this.bobberPos.y + 0.12, this.bobberPos.z);
            attr.needsUpdate = true;
        }
    }

    // ========================================================================
    // COLD BREATH PUFFS (Player & Family Members)
    // ========================================================================
    private updateColdBreath(session: GameSessionLogic, playerGroup: THREE.Group, delta: number) {
        const scene = session.engine.scene;
        const particles = session.state.combat.particles;

        // 1. Player breath puff
        this.playerBreathTimer -= delta;
        if (this.playerBreathTimer <= 0 && !session.state.vehicle.active) {
            this.playerBreathTimer = 2.4 + Math.random() * 1.4;
            const rotY = playerGroup.rotation.y;
            const bx = playerGroup.position.x + Math.sin(rotY) * 0.26;
            const by = playerGroup.position.y + 1.56;
            const bz = playerGroup.position.z + Math.cos(rotY) * 0.26;
            _v1.set(Math.sin(rotY) * 0.45, 0.32, Math.cos(rotY) * 0.45);
            FXSystem.spawnParticle(scene, particles, bx, by, bz, FXParticleType.SNOW_PUFF, 1, _v1, undefined, 0xdff0ff, 0.26);
        }

        // 2. Active rescued family members in sector
        const famList = (session as any).activeFamilyMembers?.current as any[] | undefined;
        if (famList) {
            const count = Math.min(famList.length, this.familyBreathTimers.length);
            for (let i = 0; i < count; i++) {
                this.familyBreathTimers[i] -= delta;
                if (this.familyBreathTimers[i] <= 0) {
                    this.familyBreathTimers[i] = 2.6 + Math.random() * 1.8;
                    const fm = famList[i];
                    if (!fm?.mesh || !fm.mesh.visible) continue;
                    const rY = fm.mesh.rotation.y;
                    const h = (fm.mesh.userData?.geometryHeight || 1.6) * (fm.mesh.scale?.y || 1) * 0.85;
                    _v1.set(Math.sin(rY) * 0.35, 0.28, Math.cos(rY) * 0.35);
                    FXSystem.spawnParticle(
                        scene, particles,
                        fm.mesh.position.x + Math.sin(rY) * 0.2,
                        fm.mesh.position.y + h,
                        fm.mesh.position.z + Math.cos(rY) * 0.2,
                        FXParticleType.SNOW_PUFF, 1, _v1, undefined, 0xdff0ff, 0.22
                    );
                }
            }
        }
    }

    // ========================================================================
    // MAIN FRAME UPDATE (Zero-GC)
    // ========================================================================
    update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number) {
        this.activeSession = session;
        const playerGroup = (session as any).playerGroup || (session as any)._playerGroup as THREE.Group | undefined;
        if (!playerGroup || !session.state) return;

        const px = playerGroup.position.x;
        const pz = playerGroup.position.z;
        const pRotY = playerGroup.rotation.y;
        const ground = session.engine.systems.ground;
        const water = session.engine.systems.water;
        const input = session.engine.input.state;

        // Cold breath for player & family
        this.updateColdBreath(session, playerGroup, delta);

        // Active Carving or Fishing loops
        if (this.isCarving) {
            this.updateCarving(session, playerGroup, delta);
        } else if (this.isFishing) {
            this.updateFishing(session, playerGroup, delta, renderTime);
        } else if (!session.state.vehicle.active) {
            // Check for nearby carcass to carve OR shoreline to fish (when InteractionSystem isn't showing another prompt)
            const currentPrompt = UIEventBridge.getInteractionPrompt();
            const nearCarcass = this.findNearestCarcass(px, pz);

            if (nearCarcass && (currentPrompt === InteractionPromptId.NONE || currentPrompt === InteractionPromptId.SKIN_ANIMAL || currentPrompt === InteractionPromptId.FISH)) {
                UIEventBridge.setInteractionPrompt(InteractionPromptId.SKIN_ANIMAL);
                if (input.actions[InputAction.INTERACT] && !session.state.inputState.eDepressed) {
                    session.state.inputState.eDepressed = true;
                    this.startCarving(session, playerGroup, nearCarcass);
                }
            } else {
                // Throttled shoreline check (5Hz)
                if (simTime - this.lastShoreCheckTime > 200) {
                    this.lastShoreCheckTime = simTime;
                    this.nearShore = this.checkShoreline(session, px, pz, pRotY);
                }
                if (this.nearShore && (currentPrompt === InteractionPromptId.NONE || currentPrompt === InteractionPromptId.FISH)) {
                    UIEventBridge.setInteractionPrompt(InteractionPromptId.FISH);
                    if (input.actions[InputAction.INTERACT] && !session.state.inputState.eDepressed) {
                        session.state.inputState.eDepressed = true;
                        this.startFishing(session, playerGroup);
                    }
                }
            }
        }

        // Flashlight direction for animal eye-shine reflections
        const flashlightOn = !!session.state.ui?.flashlightOn;
        const flDirX = Math.sin(pRotY);
        const flDirZ = Math.cos(pRotY);
        const frameTick = (renderTime * 0.06) | 0; // ~60Hz monotonic counter for staggered LoD

        // Step every wildlife entity
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (e.state === WildlifeState.LOOTED) continue;

            const dxP = e.x - px;
            const dzP = e.z - pz;
            const distSq = dxP * dxP + dzP * dzP;

            // Tight distance cull far animals (> 80m)
            if (distSq > 6400) {
                if (e.mesh.visible) e.mesh.visible = false;
                continue;
            }
            if (!e.mesh.visible) e.mesh.visible = true;

            if (e.state === WildlifeState.DEAD) {
                // Once the carcass has settled on its side, stop running terrain & animator updates forever!
                if (e.mesh.userData._wlDeadSettled) continue;
                const gY = ground ? ground.getGroundHeight(e.x, e.z, session) : 0;
                WildlifeAnimator.update(e.mesh, e.species, 'dead', e.animPhase, renderTime * 0.001, delta, gY, true);
                if (Math.abs(e.mesh.rotation.z - Math.PI * 0.5) < 0.01 && Math.abs(e.mesh.rotation.x) < 0.01) {
                    e.mesh.userData._wlDeadSettled = true;
                }
                continue;
            }

            // Tiered LoD: animals between 38m and 80m update at 15Hz (every 4th frame, staggered by id)
            let stepDelta = delta;
            if (distSq > 1444 && e.state !== WildlifeState.FLEE && e.state !== WildlifeState.FLY_AWAY) {
                if (((frameTick + e.id) & 3) !== 0) continue;
                stepDelta = Math.min(0.1, delta * 4);
            }

            const spec = WILDLIFE_SPECS[e.species];
            const tSec = renderTime * 0.001 + e.id * 1.37;

            // Discovery within 22m
            if (!e.discovered && distSq < 484) {
                this.recordSpeciesDiscovery(session, e);
            }

            // Flashlight Eye-Shine Reflection (glints bright when flashlight beam hits the animal!)
            const eyeMeshes = e.rig.eyeShineMeshes;
            if (eyeMeshes && eyeMeshes.length > 0) {
                let targetOpacity = 0.0;
                if (flashlightOn && distSq > 4 && distSq < 1156) {
                    const invDist = 1.0 / Math.sqrt(distSq);
                    const dot = (dxP * invDist) * flDirX + (dzP * invDist) * flDirZ;
                    if (dot > 0.72) {
                        targetOpacity = Math.min(0.95, ((dot - 0.72) / 0.24) * 0.95);
                    }
                }
                for (let m = 0; m < eyeMeshes.length; m++) {
                    const mat = eyeMeshes[m].material as THREE.MeshBasicMaterial;
                    mat.opacity += (targetOpacity - mat.opacity) * Math.min(1, delta * 12);
                }
            }

            // Moose & Deer cold breath in the frost!
            if ((e.species === WildlifeSpecies.MOOSE || e.species === WildlifeSpecies.DEER) && distSq < 1600) {
                e.breathTimer -= delta;
                if (e.breathTimer <= 0) {
                    e.breathTimer = 2.8 + Math.random() * 2.2;
                    const sinR = Math.sin(e.rotY);
                    const cosR = Math.cos(e.rotY);
                    const hOff = e.species === WildlifeSpecies.MOOSE ? 1.82 : 1.08;
                    const fwd = e.species === WildlifeSpecies.MOOSE ? 1.35 : 0.65;
                    _v2.set(sinR * 0.4, 0.3, cosR * 0.4);
                    FXSystem.spawnParticle(
                        session.engine.scene, session.state.combat.particles,
                        e.x + sinR * fwd, e.y + hOff, e.z + cosR * fwd,
                        FXParticleType.SNOW_PUFF, 1, _v2, undefined, 0xdff0ff,
                        e.species === WildlifeSpecies.MOOSE ? 0.38 : 0.22
                    );
                }
            }

            // --- FISH SWIMMING ---
            if (e.species === WildlifeSpecies.FISH) {
                const fishMode = WildlifeAnimator.stateToMode(e.species, e.state, true);
                e.animPhase += stepDelta * WildlifeAnimator.getPhaseRate(e.species, fishMode);
                if (e.state === WildlifeState.FLEE) {
                    e.stateTimer -= stepDelta;
                    const spd = spec.fleeSpeed;
                    e.x += Math.sin(e.rotY) * spd * stepDelta;
                    e.z += Math.cos(e.rotY) * spd * stepDelta;
                    if (e.stateTimer <= 0) e.state = WildlifeState.SWIM;
                } else {
                    if (distSq < spec.fleeRadius * spec.fleeRadius) {
                        this.startleGroup(e, px, pz);
                    } else {
                        const orbitAngle = e.animPhase * 0.12 + e.id;
                        const tx = e.spawnX + Math.cos(orbitAngle) * e.swimRadius;
                        const tz = e.spawnZ + Math.sin(orbitAngle) * e.swimRadius;
                        e.rotY = Math.atan2(tx - e.x, tz - e.z);
                        e.x += (tx - e.x) * stepDelta * 1.4;
                        e.z += (tz - e.z) * stepDelta * 1.4;
                    }
                }
                if (water) water.sampleWaterStatic(e.x, e.z);
                const wY = water ? (water.getBuoyancyResult().waterLevel ?? -0.05) : -0.05;
                e.y = wY - 0.15;
                e.mesh.position.set(e.x, e.y, e.z);
                e.mesh.rotation.y = e.rotY;
                WildlifeAnimator.update(e.mesh, e.species, fishMode, e.animPhase, tSec, stepDelta, e.y, false);
                continue;
            }

            // --- CROW FLIGHT, PECKING, HOPPING & PERCHING ---
            if (e.species === WildlifeSpecies.CROW) {
                if (e.state === WildlifeState.FLY_AWAY) {
                    e.animPhase += stepDelta * WildlifeAnimator.getPhaseRate(e.species, 'fly');
                    e.stateTimer -= stepDelta;
                    e.x += Math.sin(e.rotY) * spec.fleeSpeed * stepDelta;
                    e.z += Math.cos(e.rotY) * spec.fleeSpeed * stepDelta;
                    e.y += e.vy * stepDelta;
                    e.vy = Math.max(0.6, e.vy - stepDelta * 0.55);
                    e.mesh.position.set(e.x, e.y, e.z);
                    e.mesh.rotation.y = e.rotY;
                    WildlifeAnimator.update(e.mesh, e.species, 'fly', e.animPhase, tSec, stepDelta, e.y, false);
                    if (e.stateTimer <= 0) {
                        // Respawn back at perch quietly once far away
                        e.x = e.spawnX;
                        e.z = e.spawnZ;
                        e.y = e.baseY;
                        e.state = e.perchedY > 0 ? WildlifeState.PERCHED : WildlifeState.GRAZE;
                    }
                } else {
                    // Perched or ground pecking/hopping
                    if (distSq < spec.fleeRadius * spec.fleeRadius) {
                        this.startleGroup(e, px, pz);
                    } else if (e.perchedY <= 0) {
                        // Ground crows alternate between pecking and hopping around
                        e.stateTimer -= stepDelta;
                        if (e.stateTimer <= 0) {
                            e.state = e.state === WildlifeState.GRAZE ? WildlifeState.IDLE : WildlifeState.GRAZE;
                            e.stateTimer = 2.0 + Math.random() * 3.5;
                            const homeAngle = Math.atan2(e.spawnX - e.x, e.spawnZ - e.z);
                            e.targetRotY = homeAngle + (Math.random() - 0.5) * 2.4;
                        }
                        if (e.state === WildlifeState.IDLE) {
                            e.rotY += (e.targetRotY - e.rotY) * Math.min(1, stepDelta * 4.0);
                            const nx = e.x + Math.sin(e.rotY) * spec.walkSpeed * stepDelta;
                            const nz = e.z + Math.cos(e.rotY) * spec.walkSpeed * stepDelta;
                            if (!water || !water.sampleWaterStatic(nx, nz)) {
                                e.x = nx;
                                e.z = nz;
                            }
                            e.y = ground ? ground.getGroundHeight(e.x, e.z, session) : 0;
                        }
                    }
                    const crowMoving = e.perchedY <= 0 && e.state === WildlifeState.IDLE;
                    const crowMode = WildlifeAnimator.stateToMode(e.species, e.state, crowMoving);
                    e.animPhase += stepDelta * WildlifeAnimator.getPhaseRate(e.species, crowMode);
                    e.mesh.position.x = e.x;
                    e.mesh.position.z = e.z;
                    e.mesh.rotation.y = e.rotY;
                    WildlifeAnimator.update(e.mesh, e.species, crowMode, e.animPhase, tSec, stepDelta, e.y, true);
                }
                continue;
            }

            // --- LAND ANIMALS (Deer, Moose, Lynx, Cat, Dog, Chicken) ---
            const isTame = e.species === WildlifeSpecies.CAT || e.species === WildlifeSpecies.DOG;
            let isWalking = false;
            let boundHopY = 0;

            if (e.state === WildlifeState.FLEE) {
                e.stateTimer -= stepDelta;
                const spd = spec.fleeSpeed;

                // Zig-zag evasive weaving + periodic jukes so wild prey don't flee in a boring straight line!
                // Chickens run in panicked circles away from the player while staying within a 10m radius of their spawn area!
                const awayAngle = Math.atan2(e.x - px, e.z - pz);
                let desiredFleeRot: number;
                if (e.species === WildlifeSpecies.CHICKEN) {
                    const dxS = e.x - e.spawnX;
                    const dzS = e.z - e.spawnZ;
                    const distSpawn = Math.hypot(dxS, dzS);
                    const orbitDir = (e.id % 2 === 0) ? 1 : -1;
                    // Tangent around spawn + push away from player + rapid erratic flapping weave
                    const radialOut = Math.atan2(dxS, dzS);
                    const tangent = radialOut + orbitDir * (Math.PI * 0.5);
                    if (distSpawn > 7.5) {
                        // Curve smoothly inward along the 10m perimeter circle
                        const inward = Math.atan2(-dxS, -dzS);
                        const blend = Math.min(1.0, (distSpawn - 7.5) / 2.5);
                        desiredFleeRot = tangent + Math.atan2(Math.sin(inward - tangent), Math.cos(inward - tangent)) * (0.45 + blend * 0.45);
                    } else {
                        // Circle away from player with jittery chicken turns
                        desiredFleeRot = awayAngle + orbitDir * 0.85 + Math.sin(tSec * 4.5 + e.id * 2.1) * 0.55;
                    }
                } else {
                    const zigFreq = 2.3;
                    const zigAmp = 0.68;
                    const juke = Math.sin(tSec * 0.85 + e.id * 3.1) * 0.35;
                    desiredFleeRot = awayAngle + Math.sin(tSec * zigFreq + e.id * 2.13) * zigAmp + juke;
                }
                let rotDiff = (desiredFleeRot - e.rotY) % (Math.PI * 2);
                if (rotDiff > Math.PI) rotDiff -= Math.PI * 2;
                if (rotDiff < -Math.PI) rotDiff += Math.PI * 2;
                e.rotY += rotDiff * Math.min(1, stepDelta * (e.species === WildlifeSpecies.CHICKEN ? 9.0 : 6.5));

                let nx = e.x + Math.sin(e.rotY) * spd * stepDelta;
                let nz = e.z + Math.cos(e.rotY) * spd * stepDelta;
                // Strictly tether fleeing chickens within 10m radius of their spawn area
                if (e.species === WildlifeSpecies.CHICKEN) {
                    const cdx = nx - e.spawnX;
                    const cdz = nz - e.spawnZ;
                    const cDist = Math.hypot(cdx, cdz);
                    if (cDist > 10.0) {
                        nx = e.spawnX + (cdx / cDist) * 10.0;
                        nz = e.spawnZ + (cdz / cDist) * 10.0;
                    }
                }
                if (!water || !water.sampleWaterStatic(nx, nz)) {
                    e.x = nx;
                    e.z = nz;
                } else {
                    e.rotY += 1.4;
                }
                const gY = ground ? ground.getGroundHeight(e.x, e.z, session) : 0;

                // Bounding leaps for deer, moose & lynx while fleeing through snow!
                if (e.species === WildlifeSpecies.DEER || e.species === WildlifeSpecies.MOOSE || e.species === WildlifeSpecies.LYNX) {
                    const hopHeight = e.species === WildlifeSpecies.DEER ? 0.65 : (e.species === WildlifeSpecies.LYNX ? 0.45 : 0.38);
                    boundHopY = Math.pow(Math.abs(Math.sin(e.animPhase * 0.5)), 1.35) * hopHeight;
                }
                e.y = gY + boundHopY;

                // Snow puffs kicked up while fleeing (when hooves touch down)
                if (boundHopY < 0.12 && Math.random() < stepDelta * 6.0) {
                    FXSystem.spawnParticle(session.engine.scene, session.state.combat.particles, e.x, gY + 0.1, e.z, FXParticleType.SNOW_PUFF, 1, undefined, undefined, 0xe8f2fa, 0.35);
                }
                // Extra panicked cluck for fleeing chickens
                if (e.species === WildlifeSpecies.CHICKEN && Math.random() < stepDelta * 0.9) {
                    WildlifeAudio.playStartle(WildlifeSpecies.CHICKEN);
                }

                if (e.stateTimer <= 0 && distSq > 900) {
                    e.state = WildlifeState.GRAZE;
                    e.stateTimer = 3.0 + Math.random() * 4.0;
                }
            } else if (e.state === WildlifeState.ALERT) {
                e.stateTimer -= stepDelta;
                // Look directly at player with lifted head
                e.targetRotY = Math.atan2(px - e.x, pz - e.z);
                e.rotY += (e.targetRotY - e.rotY) * Math.min(1, stepDelta * 5);
                if (isTame) {
                    // Tame cats & dogs stay calm instead of bolting!
                    if (e.stateTimer <= 0 || distSq > 64) {
                        e.state = WildlifeState.IDLE;
                        e.stateTimer = 2.5 + Math.random() * 3.0;
                    }
                } else if (distSq < spec.fleeRadius * spec.fleeRadius || e.stateTimer <= 0) {
                    this.startleGroup(e, px, pz);
                }
                e.y = ground ? ground.getGroundHeight(e.x, e.z, session) : 0;
            } else {
                // IDLE / WALK / GRAZE / PROWL wandering
                e.stateTimer -= stepDelta;
                if (!isTame && distSq < spec.fleeRadius * spec.fleeRadius) {
                    this.startleGroup(e, px, pz);
                } else if (!isTame && distSq < spec.alertRadius * spec.alertRadius) {
                    e.state = WildlifeState.ALERT;
                    e.stateTimer = 1.4;
                } else {
                    if (isTame && distSq < 36) {
                        // Tame pets look curiously toward player without running away
                        e.targetRotY = Math.atan2(px - e.x, pz - e.z);
                        e.rotY += (e.targetRotY - e.rotY) * Math.min(1, stepDelta * 2.2);
                        if (distSq > 9 && e.state === WildlifeState.IDLE) {
                            isWalking = true;
                            const nx = e.x + Math.sin(e.rotY) * (spec.walkSpeed * 0.55) * stepDelta;
                            const nz = e.z + Math.cos(e.rotY) * (spec.walkSpeed * 0.55) * stepDelta;
                            if (!water || !water.sampleWaterStatic(nx, nz)) {
                                e.x = nx;
                                e.z = nz;
                            }
                        }
                    } else {
                        if (e.stateTimer <= 0) {
                            e.state = e.state === WildlifeState.GRAZE ? WildlifeState.IDLE : WildlifeState.GRAZE;
                            e.stateTimer = 2.8 + Math.random() * 4.2;
                            // Gentle meander around spawn area
                            const homeAngle = Math.atan2(e.spawnX - e.x, e.spawnZ - e.z);
                            e.targetRotY = homeAngle + (Math.random() - 0.5) * 2.4;
                        }
                        if (e.state === WildlifeState.IDLE) {
                            isWalking = true;
                            e.rotY += (e.targetRotY - e.rotY) * Math.min(1, stepDelta * 2.5);
                            const nx = e.x + Math.sin(e.rotY) * spec.walkSpeed * stepDelta;
                            const nz = e.z + Math.cos(e.rotY) * spec.walkSpeed * stepDelta;
                            if (!water || !water.sampleWaterStatic(nx, nz)) {
                                e.x = nx;
                                e.z = nz;
                            }
                        } else if (e.species === WildlifeSpecies.LYNX || isTame) {
                            // Predators / stray pets prowl slowly forward while sniffing
                            e.rotY += (e.targetRotY - e.rotY) * Math.min(1, stepDelta * 1.8);
                            const nx = e.x + Math.sin(e.rotY) * (spec.walkSpeed * 0.45) * stepDelta;
                            const nz = e.z + Math.cos(e.rotY) * (spec.walkSpeed * 0.45) * stepDelta;
                            if (!water || !water.sampleWaterStatic(nx, nz)) {
                                e.x = nx;
                                e.z = nz;
                            }
                        }
                    }
                }
                e.y = ground ? ground.getGroundHeight(e.x, e.z, session) : 0;
            }

            // Pairwise animal-animal separation (Zero-GC: prevents animals from running through each other!)
            const rA = Math.max(0.55, spec.hitRadius * 1.1);
            for (let j = i + 1; j < this.entities.length; j++) {
                const other = this.entities[j];
                if (other.state === WildlifeState.DEAD || other.state === WildlifeState.LOOTED || other.species === WildlifeSpecies.FISH || other.species === WildlifeSpecies.CROW) continue;
                const rB = Math.max(0.55, WILDLIFE_SPECS[other.species].hitRadius * 1.1);
                const minDist = rA + rB;
                const sdx = e.x - other.x;
                const sdz = e.z - other.z;
                const d2 = sdx * sdx + sdz * sdz;
                if (d2 > 0.0001 && d2 < minDist * minDist) {
                    const dist = Math.sqrt(d2);
                    const overlap = (minDist - dist) * 0.52;
                    const nxSep = sdx / dist;
                    const nzSep = sdz / dist;
                    e.x += nxSep * overlap;
                    e.z += nzSep * overlap;
                    other.x -= nxSep * overlap;
                    other.z -= nzSep * overlap;
                }
            }

            // 1:1 SSoT WildlifeAnimator (exact same animations as Model Viewer!)
            const animMode = WildlifeAnimator.stateToMode(e.species, e.state, isWalking);
            e.animPhase += stepDelta * WildlifeAnimator.getPhaseRate(e.species, animMode);
            e.mesh.position.x = e.x;
            e.mesh.position.z = e.z;
            e.mesh.rotation.y = e.rotY;
            WildlifeAnimator.update(e.mesh, e.species, animMode, e.animPhase, tSec, stepDelta, e.y, true);
        }
    }
}
