import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { t } from '../../../utils/i18n';
import { UISounds } from '../../../utils/audio/AudioLib';
import { CharacterModels } from '../../../utils/assets/models/CharacterModels';
import { WeaponModels } from '../../../utils/assets/models/WeaponModels';
import { ZombieModels, ZombieGender, ZombieTexturePreset, ZOMBIE_TEXTURE_LABELS } from '../../../utils/assets/models/ZombieModels';
import { ZombieRenderer } from '../../../core/renderers/ZombieRenderer';
import { BossModels, BossRig } from '../../../utils/assets/models/BossModels';
import { PlayerAnimator, AnimState } from '../../../entities/player/PlayerAnimator';
import { PLAYER_CHARACTER, FAMILY_MEMBERS, ZOMBIE_TYPES, BOSSES, WEAPONS } from '../../../content/constants';
import { WeaponID, ToolID, HoldableID, EnemyAttackType, AttackDefinition, PlayerDeathState } from '../../../entities/player/CombatTypes';
import { EnemyType, EnemyDeathState } from '../../../entities/enemies/EnemyTypes';
import { StudioFX } from '../../../systems/StudioFX';
import { RagdollPhysics } from '../../../utils/physics/RagdollPhysics';
import { HairShader } from '../../../utils/assets/HairShader';
import { TREE_WIND_UNIFORMS } from '../../../utils/assets/materials_wind';

interface ScreenModelViewerProps {
    onClose: () => void;
    isMobileDevice?: boolean;
}

type ModelCategory = 'characters' | 'zombies' | 'bosses' | 'weapons';
type CharAnimMode = 'idle' | 'walk' | 'run' | 'strafe' | 'dodge' | 'swim' | 'campfire';
type EnemyMoveMode = 'idle' | 'wander' | 'chase' | 'drown';

type StudioDeathMode = 'alive' | 'shot' | 'gibbed' | 'exploded' | 'burned' | 'electrocuted' | 'drowned' | 'frozen';

const DEATH_MODES_CHAR: { id: StudioDeathMode; label: string }[] = [
    { id: 'alive', label: 'Levande' },
    { id: 'shot', label: 'Skjuten' },
    { id: 'gibbed', label: 'Gibbed' },
    { id: 'burned', label: 'Bränd' },
    { id: 'electrocuted', label: 'Elchock' },
    { id: 'drowned', label: 'Drunknad' },
    { id: 'frozen', label: 'Frusen' },
];

const DEATH_MODES_ENEMY: { id: StudioDeathMode; label: string }[] = [
    { id: 'alive', label: 'Levande' },
    { id: 'shot', label: 'Skjuten' },
    { id: 'gibbed', label: 'Gibbed' },
    { id: 'exploded', label: 'Exploderad' },
    { id: 'burned', label: 'Bränd' },
    { id: 'electrocuted', label: 'Elchock' },
    { id: 'drowned', label: 'Drunknad' },
];

const ATTACK_LABELS: Record<number, string> = {
    [EnemyAttackType.HIT]: 'Slag (Hit)',
    [EnemyAttackType.BITE]: 'Bett (Bite)',
    [EnemyAttackType.JUMP]: 'Hopp (Jump)',
    [EnemyAttackType.EXPLODE]: 'Explodera',
    [EnemyAttackType.SMASH]: 'Kross (Smash)',
    [EnemyAttackType.FREEZE_JUMP]: 'Is-hopp',
    [EnemyAttackType.SCREECH]: 'Skrik (Screech)',
    [EnemyAttackType.ELECTRIC_BEAM]: 'Elstråle',
    [EnemyAttackType.MAGNETIC_CHAIN]: 'Magnetkedja',
};

interface ModelEntry {
    id: string;
    category: ModelCategory;
    name: string;
    subtitle: string;
    accentColor: string;
    meta: string[];
    bodyWeightKg?: number;
    isHumanCharacter?: boolean;
    isPlayerCharacter?: boolean;
    zombieType?: EnemyType;
    bossId?: number;
    weaponId?: HoldableID;
    supportsGender?: boolean;
    attacks?: AttackDefinition[];
    build: (opts?: { zombieGender?: ZombieGender; zombieTexture?: ZombieTexturePreset }) => THREE.Object3D;
}

const CHARACTER_HOLDABLES: { id: HoldableID; label: string }[] = [
    { id: WeaponID.NONE, label: 'Inget vapen' },
    { id: WeaponID.RIFLE, label: 'Rifle' },
    { id: WeaponID.SHOTGUN, label: 'Shotgun' },
    { id: WeaponID.SMG, label: 'SMG' },
    { id: WeaponID.PISTOL, label: 'Pistol' },
    { id: WeaponID.REVOLVER, label: 'Revolver' },
    { id: WeaponID.MINIGUN, label: 'Minigun' },
    { id: WeaponID.FLAMETHROWER, label: 'Flamethrower' },
    { id: WeaponID.ARC_CANNON, label: 'Arc Cannon' },
    { id: WeaponID.MOLOTOV, label: 'Molotov' },
    { id: WeaponID.GRENADE, label: 'Grenade' },
    { id: WeaponID.FLASHBANG, label: 'Flashbang' },
    { id: ToolID.RADIO, label: 'Radio' },
];

const WEAPON_META_LIST: { id: HoldableID; key: string; fallbackName: string; color: string }[] = [
    { id: WeaponID.RIFLE, key: 'weapons.rifle', fallbackName: 'Rifle', color: '#f59e0b' },
    { id: WeaponID.SHOTGUN, key: 'weapons.shotgun', fallbackName: 'Shotgun', color: '#ef4444' },
    { id: WeaponID.SMG, key: 'weapons.smg', fallbackName: 'SMG', color: '#3b82f6' },
    { id: WeaponID.PISTOL, key: 'weapons.pistol', fallbackName: 'Pistol', color: '#94a3b8' },
    { id: WeaponID.REVOLVER, key: 'weapons.revolver', fallbackName: 'Revolver', color: '#d97706' },
    { id: WeaponID.MINIGUN, key: 'weapons.minigun', fallbackName: 'Minigun', color: '#f97316' },
    { id: WeaponID.FLAMETHROWER, key: 'weapons.flamethrower', fallbackName: 'Flamethrower', color: '#ea580c' },
    { id: WeaponID.ARC_CANNON, key: 'weapons.arc_cannon', fallbackName: 'Arc Cannon', color: '#06b6d4' },
    { id: WeaponID.GRENADE, key: 'weapons.grenade', fallbackName: 'Grenade', color: '#22c55e' },
    { id: WeaponID.MOLOTOV, key: 'weapons.molotov', fallbackName: 'Molotov', color: '#f97316' },
    { id: WeaponID.FLASHBANG, key: 'weapons.flashbang', fallbackName: 'Flashbang', color: '#eab308' },
    { id: ToolID.RADIO, key: 'weapons.radio', fallbackName: 'Radio', color: '#10b981' },
];

/**
 * Builds a 1-instance GPU-articulated Zombie using the EXACT SAME ZombieRenderer shader
 * used in live gameplay so all movement, reach, drown & attack animations match 1:1.
 */
function buildStudioZombie(type: EnemyType, data: any, gender: ZombieGender, texPreset: ZombieTexturePreset): THREE.Group {
    const group = new THREE.Group();
    const styleId = type === EnemyType.RUNNER ? 1 : (type === EnemyType.TANK ? 2 : (type === EnemyType.BLOATER ? 3 : 0));
    const geo = ZombieModels.getGeometry(type, gender).clone();

    const animAttr = new THREE.InstancedBufferAttribute(new Float32Array(4), 4);
    animAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAnimParams', animAttr);

    const extraAttr = new THREE.InstancedBufferAttribute(new Float32Array(4), 4);
    extraAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAnimExtra', extraAttr);

    const mat = ZombieRenderer.createZombieMaterial(styleId, texPreset);
    const inst = new THREE.InstancedMesh(geo, mat, 1);
    inst.frustumCulled = false;
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.setMatrixAt(0, new THREE.Matrix4());
    inst.instanceMatrix.needsUpdate = true;

    const scale = data.scale || 1.0;
    const widthScale = data.widthScale || 1.0;
    group.scale.set(widthScale * scale, scale, widthScale * scale);
    group.add(inst);

    group.userData.zombieInst = inst;
    group.userData.zombieMat = mat;
    group.userData.animAttr = animAttr;
    group.userData.extraAttr = extraAttr;
    group.userData.baseScaleVec = new THREE.Vector3(widthScale * scale, scale, widthScale * scale);
    return group;
}

function buildCatalog(): Record<ModelCategory, ModelEntry[]> {
    const characters: ModelEntry[] = [
        {
            id: 'char_robert',
            category: 'characters',
            name: PLAYER_CHARACTER.name,
            subtitle: t(PLAYER_CHARACTER.title),
            accentColor: PLAYER_CHARACTER.color.str,
            meta: [`${t('ui.mv_scale')}: ${PLAYER_CHARACTER.scale}x`, `${PLAYER_CHARACTER.bodyWeight} kg`],
            bodyWeightKg: PLAYER_CHARACTER.bodyWeight || 80,
            isHumanCharacter: true,
            isPlayerCharacter: true,
            build: () => {
                const g = CharacterModels.createPlayer();
                const laser = g.getObjectByName('laserSight');
                if (laser && laser.parent) laser.parent.remove(laser);
                const rimLight = g.getObjectByName('PLAYER_RIM_LIGHT');
                if (rimLight && rimLight.parent) rimLight.parent.remove(rimLight);
                const body = g.children.find((c) => c.userData?.rig);
                if (body?.userData?.rig) {
                    g.userData.rig = body.userData.rig;
                }
                return g;
            }
        },
        ...FAMILY_MEMBERS.map((m) => ({
            id: `char_${m.name.toLowerCase()}`,
            category: 'characters' as ModelCategory,
            name: m.name,
            subtitle: t(m.title),
            accentColor: m.color.str,
            meta: [`${t('ui.mv_scale')}: ${m.scale}x`, `${m.bodyWeight} kg`],
            bodyWeightKg: m.bodyWeight || 70,
            isHumanCharacter: m.race === 'human',
            isPlayerCharacter: false,
            build: () => CharacterModels.createFamilyMember(m)
        }))
    ];

    const zombieOrder: EnemyType[] = [EnemyType.WALKER, EnemyType.RUNNER, EnemyType.TANK, EnemyType.BLOATER];
    const zombies: ModelEntry[] = zombieOrder.map((type) => {
        const data = ZOMBIE_TYPES[type]!;
        return {
            id: `zombie_${type}`,
            category: 'zombies',
            name: t(data.name),
            subtitle: `HP ${data.hp} • ${data.speed} km/h`,
            accentColor: data.color.str,
            meta: [`HP: ${data.hp}`, `${data.speed} km/h`, `XP: ${data.xp}`],
            bodyWeightKg: data.bodyWeight || (type === EnemyType.TANK ? 190 : (type === EnemyType.BLOATER ? 140 : 75)),
            zombieType: type,
            supportsGender: type === EnemyType.WALKER || type === EnemyType.RUNNER,
            attacks: data.attacks || [],
            build: (opts) => {
                const gender = opts?.zombieGender ?? 'male';
                const texPreset = opts?.zombieTexture ?? (type === EnemyType.BLOATER ? 3 : 0);
                return buildStudioZombie(type, data, gender, texPreset);
            }
        };
    });

    const bossIds = [0, 1, 2, 3];
    const bosses: ModelEntry[] = bossIds.map((id) => {
        const data = BOSSES[id];
        return {
            id: `boss_${id}`,
            category: 'bosses',
            name: t(data.name),
            subtitle: `HP ${data.hp} • ${data.speed} km/h`,
            accentColor: data.color.str,
            meta: [`HP: ${data.hp}`, `${data.speed} km/h`, `${data.bodyWeight ?? 250} kg`],
            bodyWeightKg: data.bodyWeight ?? 280,
            bossId: id,
            attacks: data.attacks || [],
            build: () => {
                const b = BossModels.createBoss('Boss', data);
                b.traverse((obj) => { obj.visible = true; });
                b.userData.baseScaleVec = b.scale.clone();
                return b;
            }
        };
    });

    const weapons: ModelEntry[] = WEAPON_META_LIST.map((w) => {
        const stats = (WEAPONS as any)[w.id];
        const translated = stats?.displayName ? t(stats.displayName) : t(w.key);
        const label = translated && !translated.startsWith('weapons.') ? translated : w.fallbackName;
        const meta: string[] = [];
        if (stats) {
            if (stats.damage) meta.push(`DMG: ${stats.damage}`);
            if (stats.magSize) meta.push(`MAG: ${stats.magSize}`);
            if (stats.range) meta.push(`RNG: ${stats.range}m`);
        } else {
            meta.push('TACTICAL TOOL');
        }
        return {
            id: `weapon_${w.id}`,
            category: 'weapons',
            name: label,
            subtitle: meta.join(' • '),
            accentColor: w.color,
            meta,
            weaponId: w.id,
            build: () => {
                const res = WeaponModels.createWeapon(w.id);
                res.mesh.userData.muzzleOffset = res.muzzleOffset.clone();
                return res.mesh;
            }
        };
    });

    return { characters, zombies, bosses, weapons };
}

function computeVisibleBox(root: THREE.Object3D): THREE.Box3 {
    const box = new THREE.Box3();
    const meshBox = new THREE.Box3();
    root.updateMatrixWorld(true);
    root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && obj.visible) {
            let cur: THREE.Object3D | null = obj;
            let allVisible = true;
            while (cur) {
                if (!cur.visible || cur.userData?.isChainLink) { allVisible = false; break; }
                cur = cur.parent;
            }
            if (!allVisible) return;
            const mesh = obj as THREE.Mesh;
            if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
            if (mesh.geometry.boundingBox) {
                meshBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
                box.union(meshBox);
            }
        }
    });
    if (box.isEmpty()) box.setFromObject(root);
    return box;
}

function countGeometryStats(root: THREE.Object3D): { meshes: number; triangles: number } {
    let meshes = 0;
    let triangles = 0;
    root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && obj.visible) {
            const mesh = obj as THREE.Mesh;
            meshes++;
            const geo = mesh.geometry;
            if (geo) {
                if (geo.index) triangles += geo.index.count / 3;
                else if (geo.attributes.position) triangles += geo.attributes.position.count / 3;
            }
        }
    });
    return { meshes, triangles: Math.round(triangles) };
}

function disposeObjectTree(root: THREE.Object3D) {
    if (root.userData?.zombieInst) {
        const inst = root.userData.zombieInst as THREE.InstancedMesh;
        inst.geometry.dispose();
        (inst.material as THREE.Material).dispose();
    }
    root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
            obj.userData = {};
        }
    });
}

const ScreenModelViewer: React.FC<ScreenModelViewerProps> = ({ onClose, isMobileDevice }) => {
    const catalog = useMemo(() => buildCatalog(), []);
    const [category, setCategory] = useState<ModelCategory>('characters');
    const [selectedIndex, setSelectedIndex] = useState<number>(0);
    const [autoRotate, setAutoRotate] = useState<boolean>(true);
    const [animateModel, setAnimateModel] = useState<boolean>(true);
    const [wireframe, setWireframe] = useState<boolean>(false);

    // Character states
    const [charAnimMode, setCharAnimMode] = useState<CharAnimMode>('idle');
    const [equippedWeapon, setEquippedWeapon] = useState<HoldableID>(WeaponID.NONE);

    // Zombie & Boss states
    const [zombieGender, setZombieGender] = useState<ZombieGender>('male');
    const [zombieTexture, setZombieTexture] = useState<ZombieTexturePreset>(0);
    const [enemyMoveMode, setEnemyMoveMode] = useState<EnemyMoveMode>('idle');

    // Death state (shared across Characters, Zombies, Bosses)
    const [deathMode, setDeathMode] = useState<StudioDeathMode>('alive');

    // Weapon studio states
    const [weaponAutoFire, setWeaponAutoFire] = useState<boolean>(false);
    const [weaponOverheat, setWeaponOverheat] = useState<boolean>(false);

    const [geoStats, setGeoStats] = useState<{ meshes: number; triangles: number }>({ meshes: 0, triangles: 0 });

    const mountRef = useRef<HTMLDivElement>(null);
    const controlsRef = useRef<OrbitControls | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const stageGroupRef = useRef<THREE.Group | null>(null);
    const studioFXRef = useRef<StudioFX | null>(null);
    const activeModelRef = useRef<THREE.Object3D | null>(null);
    const activeEntryRef = useRef<ModelEntry | null>(null);
    const defaultCamStateRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 }>({
        pos: new THREE.Vector3(2.4, 2.5, 6.2),
        target: new THREE.Vector3(0, 1.35, 0)
    });

    // Live animation/FX state refs (Zero-GC in rAF)
    const animateRef = useRef(animateModel);
    const autoRotateRef = useRef(autoRotate);
    const charAnimModeRef = useRef(charAnimMode);
    const equippedWeaponRef = useRef(equippedWeapon);
    const enemyMoveModeRef = useRef(enemyMoveMode);
    const deathModeRef = useRef<StudioDeathMode>('alive');
    const deathStartTimeRef = useRef<number>(0);
    const deathFxTimerRef = useRef<number>(0);

    // Enemy/Boss triggered attack playback ref
    const activeAttackRef = useRef<{
        attack: AttackDefinition;
        phase: 'charge' | 'strike';
        timer: number;
        chargeDur: number;
        strikeDur: number;
        landed?: boolean;
        fxTickTimer?: number;
        screechCount?: number;
    } | null>(null);

    // Weapon action playback refs
    const weaponAutoFireRef = useRef(false);
    const weaponOverheatRef = useRef(false);
    const weaponFireCooldownRef = useRef(0);
    const weaponRecoilRef = useRef(0);
    const weaponReloadTimerRef = useRef(0);
    const weaponHeatLevelRef = useRef(0);
    const weaponSpinSpeedRef = useRef(0);
    const charLastShotTimeRef = useRef(0);
    // Stores original material colors while charring so shared gameplay materials are ALWAYS restored cleanly
    const origMatColorsRef = useRef<Map<THREE.Material, THREE.Color>>(new Map());
    const charColorRef = useRef(new THREE.Color(0x181515));

    const restoreModelColors = useCallback(() => {
        origMatColorsRef.current.forEach((origColor, mat) => {
            if ((mat as any).color instanceof THREE.Color) {
                (mat as any).color.copy(origColor);
            }
        });
        origMatColorsRef.current.clear();
    }, []);

    useEffect(() => { animateRef.current = animateModel; }, [animateModel]);
    useEffect(() => {
        autoRotateRef.current = autoRotate;
        if (controlsRef.current) controlsRef.current.autoRotate = autoRotate;
    }, [autoRotate]);
    useEffect(() => { charAnimModeRef.current = charAnimMode; }, [charAnimMode]);
    useEffect(() => { enemyMoveModeRef.current = enemyMoveMode; }, [enemyMoveMode]);
    useEffect(() => { weaponAutoFireRef.current = weaponAutoFire; }, [weaponAutoFire]);
    useEffect(() => { weaponOverheatRef.current = weaponOverheat; }, [weaponOverheat]);

    useEffect(() => {
        equippedWeaponRef.current = equippedWeapon;
        const model = activeModelRef.current;
        const entry = activeEntryRef.current;
        if (model && entry?.isPlayerCharacter && model.userData?.rig) {
            CharacterModels.setActiveWeapon(model.userData.rig, equippedWeapon, null);
            const laser = model.getObjectByName('laserSight');
            if (laser && laser.parent) laser.parent.remove(laser);
            setGeoStats(countGeometryStats(model));
        }
    }, [equippedWeapon]);

    const items = catalog[category];
    const currentItem = items[Math.min(selectedIndex, items.length - 1)] || items[0];

    // Trigger Death Mode with immediate gameplay-authentic FX!
    const triggerDeathMode = useCallback((nextDeath: StudioDeathMode) => {
        UISounds.playClick();
        setDeathMode(nextDeath);
        deathModeRef.current = nextDeath;
        deathStartTimeRef.current = performance.now();
        deathFxTimerRef.current = 0;
        activeAttackRef.current = null;

        const fx = studioFXRef.current;
        const model = activeModelRef.current;
        const entry = activeEntryRef.current;
        if (!model) return;

        // Reset visibility, colors, ragdoll & scale on revive / mode change
        restoreModelColors();
        RagdollPhysics.reset(model);
        model.visible = true;
        if (model.userData.baseScaleVec) {
            model.scale.copy(model.userData.baseScaleVec);
        } else {
            model.scale.setScalar(1);
        }
        model.rotation.set(0, entry?.category === 'weapons' ? Math.PI * 0.25 : 0, 0);
        model.position.x = 0;
        model.position.z = 0;
        if (model.userData.viewerBaseY !== undefined) {
            model.position.y = model.userData.viewerBaseY;
        }

        if (nextDeath === 'alive') {
            fx?.clear();
            return;
        }

        if (!fx) return;
        const h = entry?.category === 'bosses' ? 2.2 : 1.1;
        const s = entry?.category === 'bosses' ? 1.8 : 1.0;
        const weightKg = entry?.bodyWeightKg ?? (entry?.category === 'bosses' ? 280 : 75);

        if (nextDeath === 'shot') {
            fx.spawnBloodBurst(0, h, 0, 16);
        } else if (nextDeath === 'gibbed') {
            fx.spawnGibBurst(0, h, 0, weightKg, false);
            model.visible = false; // Gibbed into 1:1 mass-scaled chunks + blood!
        } else if (nextDeath === 'exploded') {
            fx.spawnExplosion(0, h, 0, 3.6 * s);
            fx.spawnGibBurst(0, h, 0, weightKg, true);
            model.visible = false;
        } else if (nextDeath === 'burned') {
            for (let i = 0; i < 8; i++) fx.spawnBurnTick(0, h * 0.7, 0, 0.7 * s);
            fx.triggerFlashLight(0, h, 0, 0xff6611, 10, 0.25);
        } else if (nextDeath === 'electrocuted') {
            for (let i = 0; i < 4; i++) fx.spawnElectricTick(0, h, 0, 0.7 * s);
        } else if (nextDeath === 'drowned') {
            fx.spawnSplashTick(0, 0.2, 0, 10);
        } else if (nextDeath === 'frozen') {
            fx.spawnFrostBurst(0, h * 0.7, 0, 2.8);
        }
    }, [restoreModelColors]);

    // Trigger a specific Zombie or Boss Attack!
    const triggerEnemyAttack = useCallback((att: AttackDefinition) => {
        UISounds.playClick();
        if (deathModeRef.current !== 'alive') {
            triggerDeathMode('alive');
        }
        const chargeDur = Math.max(0.18, (att.chargeTime || 260) * 0.001);
        const strikeDur = Math.max(0.28, (att.activeTime || 360) * 0.001);
        activeAttackRef.current = {
            attack: att,
            phase: 'charge',
            timer: chargeDur,
            chargeDur,
            strikeDur
        };
    }, [triggerDeathMode]);

    // Trigger single Weapon Fire (works both on Weapons tab AND when Robert holds a weapon!)
    const triggerWeaponFire = useCallback(() => {
        const fx = studioFXRef.current;
        const model = activeModelRef.current;
        const entry = activeEntryRef.current;
        if (!fx || !model || !entry) return;

        const wid = entry.category === 'weapons' ? entry.weaponId : (entry.isPlayerCharacter ? equippedWeaponRef.current : WeaponID.NONE);
        if (!wid || wid === WeaponID.NONE) return;

        UISounds.playClick();
        weaponRecoilRef.current = 1.0;
        weaponSpinSpeedRef.current = Math.min(28, weaponSpinSpeedRef.current + 14);
        weaponHeatLevelRef.current = Math.min(1.0, weaponHeatLevelRef.current + 0.14);
        charLastShotTimeRef.current = performance.now();

        const muzzleWorld = new THREE.Vector3();
        const dirWorld = new THREE.Vector3(0, 0, 1);

        if (entry.category === 'weapons') {
            const offset = (model.userData.muzzleOffset as THREE.Vector3) || new THREE.Vector3(0, 0.08, 0.65);
            muzzleWorld.copy(offset).applyMatrix4(model.matrixWorld);
            dirWorld.set(0, 0, 1).transformDirection(model.matrixWorld).normalize();
        } else {
            const barrelTip = model.getObjectByName('barrelTip');
            if (barrelTip) {
                barrelTip.getWorldPosition(muzzleWorld);
                barrelTip.getWorldDirection(dirWorld);
            } else {
                muzzleWorld.set(0, 1.5, 0.9);
            }
        }

        fx.fireWeapon(wid, muzzleWorld, dirWorld);
    }, []);

    const triggerWeaponReload = useCallback(() => {
        UISounds.playClick();
        weaponReloadTimerRef.current = 1.1;
        weaponHeatLevelRef.current = Math.max(0, weaponHeatLevelRef.current - 0.5);
    }, []);

    const handleCategoryChange = useCallback((next: ModelCategory) => {
        UISounds.playClick();
        setCategory(next);
        setSelectedIndex(0);
        setDeathMode('alive');
        deathModeRef.current = 'alive';
        activeAttackRef.current = null;
        setWeaponAutoFire(false);
        setWeaponOverheat(false);
        studioFXRef.current?.clear();
    }, []);

    const handlePrev = useCallback(() => {
        UISounds.playClick();
        setSelectedIndex((prev) => (prev - 1 + items.length) % items.length);
        setDeathMode('alive');
        deathModeRef.current = 'alive';
        activeAttackRef.current = null;
        studioFXRef.current?.clear();
    }, [items.length]);

    const handleNext = useCallback(() => {
        UISounds.playClick();
        setSelectedIndex((prev) => (prev + 1) % items.length);
        setDeathMode('alive');
        deathModeRef.current = 'alive';
        activeAttackRef.current = null;
        studioFXRef.current?.clear();
    }, [items.length]);

    const handleResetCamera = useCallback(() => {
        UISounds.playClick();
        if (cameraRef.current && controlsRef.current) {
            cameraRef.current.position.copy(defaultCamStateRef.current.pos);
            controlsRef.current.target.copy(defaultCamStateRef.current.target);
            controlsRef.current.update();
        }
    }, []);

    const handleClose = useCallback(() => {
        UISounds.playClick();
        onClose();
    }, [onClose]);

    // Keyboard shortcuts: Left/Right to switch models, Escape to close
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                handleClose();
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                handlePrev();
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                handleNext();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [handleClose, handlePrev, handleNext]);

    // 1. Initialize Three.js Studio Scene once
    useEffect(() => {
        const container = mountRef.current;
        if (!container) return;

        const width = container.clientWidth || window.innerWidth;
        const height = container.clientHeight || window.innerHeight;

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x070b12);
        scene.fog = new THREE.FogExp2(0x070b12, 0.008);

        const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 160);
        camera.position.copy(defaultCamStateRef.current.pos);
        cameraRef.current = camera;

        const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.28;
        container.appendChild(renderer.domElement);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.07;
        controls.autoRotate = autoRotateRef.current;
        controls.autoRotateSpeed = 1.6;
        controls.minDistance = 0.5;
        controls.maxDistance = 48;
        controls.maxPolarAngle = Math.PI * 0.92;
        controls.target.copy(defaultCamStateRef.current.target);
        controls.update();
        controlsRef.current = controls;

        // Bright, balanced 3-point + camera-following front studio lighting
        const hemi = new THREE.HemisphereLight(0xb8d4f5, 0x2a3342, 1.45);
        scene.add(hemi);

        const keyLight = new THREE.DirectionalLight(0xfff4e4, 2.4);
        keyLight.position.set(5, 9, 8);
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.camera.near = 1;
        keyLight.shadow.camera.far = 40;
        keyLight.shadow.camera.left = -10;
        keyLight.shadow.camera.right = 10;
        keyLight.shadow.camera.top = 10;
        keyLight.shadow.camera.bottom = -10;
        keyLight.shadow.bias = -0.0005;
        scene.add(keyLight);

        const frontFill = new THREE.DirectionalLight(0xdceeff, 1.35);
        frontFill.position.set(-5, 4, 8);
        scene.add(frontFill);

        const rimLight = new THREE.DirectionalLight(0x6bb8ff, 1.55);
        rimLight.position.set(-6, 6, -8);
        scene.add(rimLight);

        const warmFill = new THREE.PointLight(0xff8c42, 1.35, 36, 1.1);
        warmFill.position.set(4.5, 3.0, -4.5);
        scene.add(warmFill);

        const camFillLight = new THREE.DirectionalLight(0xf2f6ff, 0.95);
        scene.add(camFillLight);
        scene.add(camFillLight.target);

        // Semi-transparent turntable platform
        const pedestalGeo = new THREE.CylinderGeometry(4.0, 4.35, 0.24, 56);
        const pedestalMat = new THREE.MeshStandardMaterial({
            color: 0x1e3a5f,
            roughness: 0.25,
            metalness: 0.15,
            transparent: true,
            opacity: 0.22,
            depthWrite: false
        });
        const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat);
        pedestal.position.y = -0.12;
        pedestal.receiveShadow = true;
        scene.add(pedestal);

        const ringGeo = new THREE.RingGeometry(3.92, 4.02, 64);
        ringGeo.rotateX(-Math.PI * 0.5);
        const ringMat = new THREE.MeshBasicMaterial({
            color: 0x3b82f6,
            transparent: true,
            opacity: 0.5,
            side: THREE.DoubleSide
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.y = 0.004;
        scene.add(ring);

        const gridHelper = new THREE.GridHelper(28, 28, 0x1e293b, 0x0f172a);
        gridHelper.position.y = -0.24;
        scene.add(gridHelper);

        const stageGroup = new THREE.Group();
        scene.add(stageGroup);
        stageGroupRef.current = stageGroup;

        const studioFX = new StudioFX(scene);
        studioFXRef.current = studioFX;

        // Scratch AnimState for PlayerAnimator (Zero-GC)
        const animScratch: AnimState = {
            isMoving: false,
            isRushing: false,
            isDodging: false,
            dodgeStartTime: 0,
            staminaRatio: 1,
            isSpeaking: false,
            isThinking: false,
            isIdleLong: false,
            isCampfire: false,
            isDead: false,
            deathStartTime: 0,
            moveForward: 1,
            moveRight: 0,
            stridePhase: 0,
            hipYaw: 0,
            currentSpeedRatio: 1,
            renderTime: 0,
            simTime: 0,
            seed: 0,
            activeWeapon: WeaponID.NONE,
            lastShotTime: 0,
            baseScale: 1,
            baseY: 0,
            nodes: undefined,
        };

        let rafId = 0;
        let lastTime = performance.now();
        let zombieWalkPhase = 0;
        const _tmpFwd = new THREE.Vector3(0, 0, 1);
        const _lShPos = new THREE.Vector3();
        const _rShPos = new THREE.Vector3();
        const _lHandPos = new THREE.Vector3();
        const _rHandPos = new THREE.Vector3();

        const tick = (now: number) => {
            rafId = requestAnimationFrame(tick);
            const delta = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
            lastTime = now;

            const model = activeModelRef.current;
            const entry = activeEntryRef.current;
            const dMode = deathModeRef.current;

            if (model && entry && animateRef.current) {
                const tSec = now * 0.001;
                const dElapsed = (now - deathStartTimeRef.current) * 0.001;
                const studioMotion = entry.category === 'characters'
                    ? (charAnimModeRef.current === 'run' ? 1.6 : (charAnimModeRef.current === 'walk' || charAnimModeRef.current === 'strafe' ? 0.85 : 0.0))
                    : (enemyMoveModeRef.current === 'chase' ? 1.4 : (enemyMoveModeRef.current === 'wander' ? 0.7 : 0.0));
                HairShader.update(tSec, dMode === 'alive' ? studioMotion : 0.0);

                // Continuous death FX ticks distributed across the ENTIRE 3D model bounding box (head, torso, arms, legs!)
                if (dMode !== 'alive') {
                    deathFxTimerRef.current += delta;
                    const fxInterval = dMode === 'electrocuted' ? 0.07 : 0.12;
                    if (deathFxTimerRef.current >= fxInterval) {
                        deathFxTimerRef.current = 0;
                        const fxBox = new THREE.Box3().setFromObject(model);
                        if (dMode === 'burned') {
                            if (dElapsed < 2.65) {
                                const flameIntensity = dElapsed < 1.85 ? 1.0 : Math.max(0, 1.0 - (dElapsed - 1.85) / 0.80);
                                studioFX.spawnBurnBox(fxBox, flameIntensity);
                            }
                            if (dElapsed >= 1.5 && dElapsed < 7.8) {
                                const smokeChance = dElapsed < 5.8 ? 0.85 : Math.max(0.15, 1.0 - (dElapsed - 5.8) / 2.0);
                                if (Math.random() < smokeChance) {
                                    studioFX.spawnSmokeBox(fxBox);
                                }
                            }
                        } else if (dMode === 'electrocuted' && dElapsed < 2.45) {
                            studioFX.spawnElectricBox(fxBox);
                        } else if (dMode === 'drowned' && dElapsed < 3.5) {
                            studioFX.spawnSplashTick(0, 0.15, 0, 5);
                        }
                    }

                    // Smooth charring toward dark charcoal/soot (0.25s..2.5s) across Characters, Zombies & Bosses
                    if (dMode === 'burned') {
                        const charProg = Math.min(1, Math.max(0, (dElapsed - 0.25) / 2.25));
                        const origMap = origMatColorsRef.current;
                        const targetChar = charColorRef.current;
                        model.traverse((obj) => {
                            if (obj instanceof THREE.Mesh && obj.material) {
                                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                                for (let mi = 0; mi < mats.length; mi++) {
                                    const m = mats[mi] as any;
                                    if (m && m.color instanceof THREE.Color) {
                                        let orig = origMap.get(m);
                                        if (!orig) {
                                            orig = m.color.clone();
                                            origMap.set(m, orig);
                                        }
                                        m.color.copy(orig).lerp(targetChar, charProg * 0.92);
                                    }
                                }
                            }
                        });
                    }
                }

                if (entry.category === 'characters' && entry.isHumanCharacter && model.userData?.rig) {
                    const mode = charAnimModeRef.current;
                    const isDead = dMode !== 'alive';
                    animScratch.isDead = isDead;
                    animScratch.deathStartTime = deathStartTimeRef.current;
                    (animScratch as any).isBurningDead = dMode === 'burned';
                    (animScratch as any).isElectrocuted = dMode === 'electrocuted';
                    (animScratch as any).isDrowned = dMode === 'drowned';
                    animScratch.isBurning = dMode === 'burned';
                    animScratch.isMoving = !isDead && (mode === 'walk' || mode === 'run' || mode === 'strafe' || mode === 'swim');
                    animScratch.isRushing = !isDead && mode === 'run';
                    animScratch.isStrafing = !isDead && mode === 'strafe';
                    animScratch.strafeDirection = mode === 'strafe' ? (Math.sin(tSec * 0.9) >= 0 ? 1 : -1) : 0;
                    // Studio is indoors/calm: keep world wind at zero so hair stays still unless moving/running!
                    TREE_WIND_UNIFORMS.uWind.value.set(0, 0);
                    animScratch.isDodging = !isDead && mode === 'dodge';
                    animScratch.dodgeStartTime = mode === 'dodge' ? Math.floor(now / 440) * 440 : 0;
                    animScratch.isSwimming = !isDead && mode === 'swim';
                    animScratch.isCampfire = !isDead && mode === 'campfire';
                    animScratch.isIdleLong = !isDead && mode === 'idle';
                    animScratch.moveForward = (mode === 'walk' || mode === 'run' || mode === 'swim') ? 1.0 : 0.0;
                    animScratch.moveRight = mode === 'strafe' ? animScratch.strafeDirection : 0;
                    animScratch.currentSpeedRatio = mode === 'run' ? 1.85 : 1.0;

                    const baseY = model.userData.viewerBaseY ?? 0;
                    const targetSwimY = (!isDead && mode === 'swim') ? baseY + 0.12 : baseY;
                    model.position.y += (targetSwimY - model.position.y) * Math.min(1, delta * 10);

                    animScratch.renderTime = now;
                    animScratch.simTime = now;
                    animScratch.baseScale = model.userData.baseScale || 1.0;
                    animScratch.baseY = baseY;
                    animScratch.activeWeapon = entry.isPlayerCharacter ? equippedWeaponRef.current : WeaponID.NONE;
                    animScratch.lastShotTime = charLastShotTimeRef.current;
                    animScratch.nodes = { rig: model.userData.rig, mesh: model } as any;

                    if (dMode === 'gibbed') {
                        model.visible = false;
                    } else if (dMode === 'frozen') {
                        // Frozen solid pose — stop updating limbs so character freezes in place
                    } else {
                        PlayerAnimator.update(model, animScratch, now, delta);
                    }
                } else if (entry.category === 'characters' && !entry.isHumanCharacter) {
                    const baseY = model.userData.viewerBaseY ?? 0;
                    if (dMode !== 'alive' && dMode !== 'gibbed') {
                        const p = Math.min(1, dElapsed / 0.45);
                        model.rotation.z = p * Math.PI * 0.5;
                        model.position.y = baseY - p * 0.2;
                    } else {
                        model.position.y = baseY + Math.sin(tSec * 3.0) * 0.015;
                        const tail = model.userData.tail as THREE.Object3D | undefined;
                        if (tail) tail.rotation.z = Math.sin(tSec * 4.0) * 0.35;
                    }
                } else if (entry.category === 'zombies') {
                    // Drive the EXACT SAME ZombieRenderer GPU shader!
                    const mat = model.userData.zombieMat as THREE.MeshStandardMaterial | undefined;
                    const animAttr = model.userData.animAttr as THREE.InstancedBufferAttribute | undefined;
                    const extraAttr = model.userData.extraAttr as THREE.InstancedBufferAttribute | undefined;
                    const baseY = model.userData.viewerBaseY ?? 0;

                    if (mat?.userData?.uTime) mat.userData.uTime.value = tSec;

                    const moveMode = enemyMoveModeRef.current;
                    let moveWeight = 0;
                    let reachWeight = 0;
                    let atkId = 0;
                    let atkProg = 0;
                    let atkLunge = 0;

                    if (dMode !== 'alive') {
                        if (dMode === 'gibbed' || dMode === 'exploded') {
                            model.visible = false;
                        } else if (dMode === 'burned') {
                            // Stop, Drop & Roll: roll shoulder-to-shoulder around local spine (+Y) in XYZ Euler order!
                            const collapse = Math.min(1, dElapsed / 0.48);
                            const rollOn = Math.min(1, Math.max(0, (dElapsed - 0.30) / 0.35));
                            const writhe = Math.max(0, 1.0 - Math.max(0, dElapsed - 0.45) / 2.35);
                            const bs = model.userData.baseScaleVec as THREE.Vector3 | undefined;
                            if (bs) model.scale.copy(bs);
                            const rollPhase = dElapsed * 4.4;
                            model.rotation.x = -collapse * Math.PI * 0.5;
                            model.rotation.y = Math.sin(rollPhase) * 2.15 * writhe * rollOn;
                            model.rotation.z = 0;
                            model.position.y = Math.max(0.24, THREE.MathUtils.lerp(baseY, 0.26, collapse));
                            model.position.x = Math.sin(rollPhase) * 0.42 * writhe * rollOn;
                            if (writhe > 0.01) {
                                atkId = 6;
                                atkProg = writhe * 0.65;
                            } else {
                                atkId = 7;
                                atkProg = 1.2;
                            }
                        } else if (dMode === 'electrocuted') {
                            // Sharp upright electric lockup & bursts of spasms -> stiff collapse -> ground spasms -> limp!
                            const fallP = Math.min(1, Math.max(0, (dElapsed - 0.48) / 0.52));
                            const convulse = Math.max(0, 1.0 - Math.max(0, dElapsed - 0.20) / 2.25);
                            const joltBurst = 0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(tSec * 17.0)), 0.45);
                            const sp = convulse * joltBurst;
                            model.rotation.x = -fallP * Math.PI * 0.5 + (1 - fallP) * -0.16 * sp + (Math.random() - 0.5) * 0.26 * sp;
                            model.rotation.y = 0;
                            model.rotation.z = Math.sin(tSec * 82.0) * 0.22 * sp + (Math.random() - 0.5) * 0.20 * sp;
                            model.position.y = THREE.MathUtils.lerp(baseY, 0.22, fallP) + Math.abs(Math.sin(tSec * 95.0)) * 0.05 * sp;
                            model.position.x = (Math.random() - 0.5) * 0.14 * sp;
                            if (convulse > 0.01) {
                                atkId = 6;
                                atkProg = sp;
                            } else {
                                atkId = 7;
                                atkProg = 1.2;
                            }
                        } else if (dMode === 'drowned') {
                            // Floating drowned zombie: ALWAYS face-down (+PI/2) bobbing at water surface, limbs hang straight down!
                            const p = Math.min(1, dElapsed / 0.85);
                            model.rotation.x = (Math.PI * 0.5) * p;
                            model.rotation.y = 0;
                            model.rotation.z = Math.sin(tSec * 1.6) * 0.10;
                            model.position.x = 0;
                            model.position.y = THREE.MathUtils.lerp(baseY, 0.36, p) + Math.sin(tSec * 2.2) * 0.045;
                            atkId = 8;
                            atkProg = 1.0;
                            moveWeight = 1.0;
                        } else {
                            // Shot / 360° gravity ragdoll: falls forward, backward, sideways or diagonally with bounce!
                            const fallT = Math.min(1, dElapsed / 0.42);
                            const easedFall = fallT * fallT;
                            const bounce = dElapsed > 0.42
                                ? Math.exp(-(dElapsed - 0.42) * 5.8) * Math.abs(Math.sin((dElapsed - 0.42) * 14.0)) * 0.16
                                : 0;
                            const az = ((deathStartTimeRef.current * 0.0137) % 1.0) * Math.PI * 2.0;
                            const dirF = Math.cos(az);
                            const dirS = Math.sin(az);
                            const tilt = Math.max(0, easedFall - bounce) * (Math.PI * 0.5);
                            model.rotation.x = -dirF * tilt;
                            model.rotation.y = 0;
                            model.rotation.z = dirS * tilt;
                            const floorY = 0.22;
                            const yBounce = dElapsed > 0.42
                                ? Math.exp(-(dElapsed - 0.42) * 6.5) * Math.abs(Math.sin((dElapsed - 0.42) * 14.0)) * 0.14
                                : 0;
                            model.position.y = THREE.MathUtils.lerp(baseY, floorY, easedFall) + yBounce;
                            atkId = 7;
                            atkProg = Math.min(1.5, dElapsed);
                            moveWeight = dirF >= 0 ? 1.0 : -1.0;
                        }
                    } else if (activeAttackRef.current) {
                        const a = activeAttackRef.current;
                        a.timer -= delta;
                        reachWeight = 1.0;

                        const attType = a.attack.type;
                        if (attType === EnemyAttackType.HIT) atkId = 1;
                        else if (attType === EnemyAttackType.BITE) atkId = 2;
                        else if (attType === EnemyAttackType.JUMP) atkId = 3;
                        else if (attType === EnemyAttackType.SMASH) atkId = 4;
                        else if (attType === EnemyAttackType.EXPLODE) atkId = 5;

                        if (a.phase === 'charge') {
                            const p = 1.0 - Math.max(0, a.timer / a.chargeDur);
                            atkProg = -p;
                            atkLunge = -0.45 * p;
                            if (a.timer <= 0) {
                                a.phase = 'strike';
                                a.timer = a.strikeDur;
                                studioFX.spawnAttackImpactFX(attType, 0, 0.2, 0, _tmpFwd);
                            }
                        } else {
                            const p = 1.0 - Math.max(0, a.timer / a.strikeDur);
                            atkProg = p;
                            atkLunge = Math.sin(p * Math.PI);
                            if (attType === EnemyAttackType.JUMP) {
                                model.position.y = baseY + Math.sin(p * Math.PI) * 1.4;
                            }
                            if (a.timer <= 0) {
                                model.position.y = baseY;
                                activeAttackRef.current = null;
                            }
                        }
                    } else if (moveMode === 'drown') {
                        atkId = 6;
                        atkProg = 1.0;
                        const dPhase = tSec * 9.5;
                        model.rotation.z = Math.sin(dPhase) * 0.52;
                        model.rotation.x = -0.28 + Math.sin(dPhase * 0.78) * 0.36;
                        model.position.y = baseY - 0.25 + Math.sin(dPhase * 1.15) * 0.16;
                        deathFxTimerRef.current += delta;
                        if (deathFxTimerRef.current >= 0.22) {
                            deathFxTimerRef.current = 0;
                            studioFX.spawnSplashTick(0, 0.15, 0, 5);
                        }
                    } else {
                        model.rotation.x += (0 - model.rotation.x) * Math.min(1, delta * 10);
                        model.rotation.y += (0 - model.rotation.y) * Math.min(1, delta * 10);
                        model.rotation.z += (0 - model.rotation.z) * Math.min(1, delta * 10);
                        model.position.x += (0 - model.position.x) * Math.min(1, delta * 10);
                        model.position.y += (baseY - model.position.y) * Math.min(1, delta * 10);

                        if (moveMode === 'wander') {
                            moveWeight = 0.75;
                            reachWeight = 0.0;
                            zombieWalkPhase += delta * 5.2;
                        } else if (moveMode === 'chase') {
                            moveWeight = entry.zombieType === EnemyType.RUNNER ? 1.32 : 1.0;
                            reachWeight = 1.0;
                            zombieWalkPhase += delta * (entry.zombieType === EnemyType.RUNNER ? 9.5 : 6.8);
                        }
                    }

                    if (animAttr && extraAttr) {
                        const shambleRoll = entry.zombieType === EnemyType.BLOATER ? 1.45 : (entry.zombieType === EnemyType.TANK ? 1.2 : 1.0);
                        animAttr.setXYZW(0, zombieWalkPhase, moveWeight, atkLunge, 1.618);
                        extraAttr.setXYZW(0, reachWeight, atkId, atkProg, shambleRoll);
                        animAttr.needsUpdate = true;
                        extraAttr.needsUpdate = true;
                    }
                } else if (entry.category === 'bosses') {
                    const rig = model.userData?.rig as BossRig | undefined;
                    const baseY = model.userData.viewerBaseY ?? 0;

                    if (dMode !== 'alive') {
                        if (dMode === 'gibbed' || dMode === 'exploded') {
                            model.visible = false;
                        } else if (dMode === 'burned') {
                            // Full 1:1 scale — boss drops & rolls shoulder-to-shoulder around local spine (+Y)!
                            const collapse = Math.min(1, dElapsed / 0.58);
                            const rollOn = Math.min(1, Math.max(0, (dElapsed - 0.38) / 0.38));
                            const writhe = Math.max(0, 1.0 - Math.max(0, dElapsed - 0.50) / 2.35);
                            const bs = model.userData.baseScaleVec as THREE.Vector3 | undefined;
                            if (bs) model.scale.copy(bs);
                            const rollPhase = dElapsed * 3.8;
                            model.rotation.x = -collapse * Math.PI * 0.5;
                            model.rotation.y = Math.sin(rollPhase) * 1.95 * writhe * rollOn;
                            model.rotation.z = 0;
                            model.position.y = Math.max(0.50, THREE.MathUtils.lerp(baseY, 0.52, collapse));
                            model.position.x = Math.sin(rollPhase) * 0.52 * writhe * rollOn;
                            if (rig) {
                                const w1 = Math.sin(dElapsed * 6.5);
                                const w2 = Math.cos(dElapsed * 8.2);
                                rig.leftShoulder.rotation.x = -1.1 + w1 * 0.45 * writhe;
                                rig.rightShoulder.rotation.x = -1.05 - w2 * 0.45 * writhe;
                                rig.leftShoulder.rotation.z = 0.28 + w2 * 0.25 * writhe;
                                rig.rightShoulder.rotation.z = -0.28 - w1 * 0.25 * writhe;
                                rig.leftHip.rotation.x = -0.55 + w1 * 0.35 * writhe;
                                rig.rightHip.rotation.x = -0.45 - w1 * 0.35 * writhe;
                                if (rig.jaw) rig.jaw.rotation.x = 0.25 + Math.abs(w1) * 0.45 * writhe;
                            }
                        } else if (dMode === 'electrocuted') {
                            // Boss sharp electric tetany & spasm bursts!
                            const fallP = Math.min(1, Math.max(0, (dElapsed - 0.52) / 0.58));
                            const convulse = Math.max(0, 1.0 - Math.max(0, dElapsed - 0.20) / 2.25);
                            const joltBurst = 0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(tSec * 16.0)), 0.45);
                            const sp = convulse * joltBurst;
                            model.rotation.x = -fallP * Math.PI * 0.5 + (1 - fallP) * -0.15 * sp + (Math.random() - 0.5) * 0.22 * sp;
                            model.rotation.y = 0;
                            model.rotation.z = Math.sin(tSec * 75.0) * 0.20 * sp + (Math.random() - 0.5) * 0.18 * sp;
                            model.position.x = (Math.random() - 0.5) * 0.16 * sp;
                            model.position.y = THREE.MathUtils.lerp(baseY, 0.52, fallP) + Math.abs(Math.sin(tSec * 36)) * 0.08 * convulse;
                            if (rig && convulse > 0.01) {
                                const s1 = Math.sin(tSec * 42);
                                const s2 = Math.cos(tSec * 55);
                                rig.leftShoulder.rotation.x = -0.8 * convulse + s1 * 0.75 * convulse;
                                rig.rightShoulder.rotation.x = -0.8 * convulse - s2 * 0.75 * convulse;
                                rig.leftShoulder.rotation.z = 0.55 + Math.abs(s2) * 0.55 * convulse;
                                rig.rightShoulder.rotation.z = -0.55 - Math.abs(s1) * 0.55 * convulse;
                                if (rig.jaw) rig.jaw.rotation.x = 0.45 + Math.abs(s1) * 0.55 * convulse;
                            }
                        } else if (dMode === 'drowned' && rig) {
                            // Floating drowned boss: ALWAYS face-down (+PI/2) bobbing at water surface, limbs hang straight down!
                            const p = Math.min(1, dElapsed / 0.9);
                            const sway = Math.sin(tSec * 1.7) * 0.14;
                            model.rotation.x = (Math.PI * 0.5) * p;
                            model.rotation.y = 0;
                            model.rotation.z = Math.sin(tSec * 1.4) * 0.08;
                            model.position.x = 0;
                            model.position.y = THREE.MathUtils.lerp(baseY, 0.65, p) + Math.sin(tSec * 2.0) * 0.06;
                            rig.leftShoulder.rotation.set(-1.45 + sway, 0, 0.2);
                            rig.rightShoulder.rotation.set(-1.42 - sway, 0, -0.2);
                            rig.leftHip.rotation.set(-1.25 - sway, 0, 0.12);
                            rig.rightHip.rotation.set(-1.22 + sway, 0, -0.12);
                            if (rig.leftKnee) rig.leftKnee.rotation.x = 0.35;
                            if (rig.rightKnee) rig.rightKnee.rotation.x = 0.35;
                            rig.head.rotation.set(-0.38, Math.sin(tSec * 1.1) * 0.3, 0);
                            if (rig.jaw) rig.jaw.rotation.x = 0.55;
                        } else if (rig) {
                            // Boss shot: true gravity ragdoll on root + all BossRig limbs & jaw!
                            RagdollPhysics.updateBoss(
                                model,
                                rig,
                                deathStartTimeRef.current,
                                deathStartTimeRef.current * 0.0013,
                                baseY,
                                delta,
                                true
                            );
                        } else {
                            const p = Math.min(1, dElapsed / 0.6);
                            model.rotation.x = -p * Math.PI * 0.5;
                            model.position.y = Math.max(0.5, baseY * (1 - p * 0.72));
                        }
                    } else if (rig) {
                        const smooth = Math.min(1, 14 * delta);
                        let lHipX = 0, rHipX = 0;
                        let lKneeX = 0, rKneeX = 0;
                        let lShX = -0.22, rShX = -0.22, lShZ = 0.12, rShZ = -0.12;
                        let torsoX = 0.06, torsoY = 0, headX = 0, jawX = 0.10;
                        let chainMode: 'mounted' | 'grab' | 'whip' | 'reattach' = 'mounted';
                        let chainPhase = 0;

                        if (activeAttackRef.current) {
                            const a = activeAttackRef.current;
                            a.timer -= delta;
                            const attType = a.attack.type;

                            if (a.phase === 'charge') {
                                const p = 1.0 - Math.max(0, a.timer / a.chargeDur);
                                if (attType === EnemyAttackType.FREEZE_JUMP) {
                                    // True deep knee-bend squat (knees bend deeply, torso stays upright!) + persistent target circle!
                                    lHipX = -0.82 * p; rHipX = -0.82 * p;
                                    lKneeX = 1.52 * p; rKneeX = 1.52 * p;
                                    torsoX = 0.14 * p;
                                    lShX = 0.38 * p; rShX = 0.38 * p;
                                    lShZ = 0.32 * p; rShZ = -0.32 * p;
                                    headX = -0.18 * p; jawX = 0.45 * p;
                                    model.position.y = baseY - 0.36 * p;
                                    studioFX.setTargetRing(true, 3.8, 0x55ddff, Math.sin(now * 0.02) * 0.5 + 0.5);
                                } else if (attType === EnemyAttackType.SCREECH) {
                                    lShZ = 1.05 * p; rShZ = -1.05 * p; lShX = -0.85 * p; rShX = -0.85 * p; torsoX = -0.32 * p; headX = -0.35 * p; jawX = 0.95 * p;
                                } else if (attType === EnemyAttackType.ELECTRIC_BEAM) {
                                    lShX = -1.35 * p; rShX = -1.45 * p; lShZ = 0.35 * p; rShZ = -0.35 * p; torsoX = 0.18 * p; jawX = 0.72 * p;
                                    a.fxTickTimer = (a.fxTickTimer || 0) + delta;
                                    if (a.fxTickTimer >= 0.07) {
                                        a.fxTickTimer = 0;
                                        rig.leftShoulder.getWorldPosition(_lShPos);
                                        rig.rightShoulder.getWorldPosition(_rShPos);
                                        _lHandPos.copy(_lShPos).add(new THREE.Vector3(0.15, -0.35, 0.85));
                                        _rHandPos.copy(_rShPos).add(new THREE.Vector3(-0.15, -0.35, 0.85));
                                        studioFX.spawnArmCrackles(_lShPos, _lHandPos, _rShPos, _rHandPos);
                                    }
                                } else if (attType === EnemyAttackType.MAGNETIC_CHAIN) {
                                    // Reach BOTH hands to chest shackles, grab & detach BOTH chains from body!
                                    lShX = -0.75 * p; rShX = -0.75 * p;
                                    lShZ = -0.32 * p; rShZ = 0.32 * p;
                                    torsoX = 0.12 * p; jawX = 0.55 * p;
                                    chainMode = 'grab';
                                    chainPhase = p;
                                    a.fxTickTimer = (a.fxTickTimer || 0) + delta;
                                    if (a.fxTickTimer >= 0.10 && rig.chains) {
                                        a.fxTickTimer = 0;
                                        rig.chains[0].root.getWorldPosition(_lHandPos);
                                        rig.chains[1].root.getWorldPosition(_rHandPos);
                                        studioFX.spawnElectricBolt(_lHandPos, _rHandPos, 0xff9933, 0.09);
                                    }
                                } else {
                                    rShX = -2.05 * p; rShZ = -0.42 * p; torsoY = -0.52 * p; jawX = 0.45 * p;
                                }
                                if (a.timer <= 0) {
                                    a.phase = 'strike';
                                    a.timer = a.strikeDur;
                                    a.landed = false;
                                    a.fxTickTimer = 0;
                                    a.screechCount = 0;
                                    if (attType === EnemyAttackType.SCREECH) {
                                        studioFX.spawnScreechGroundRing(0, 0, 6.2, 0);
                                        a.screechCount = 1;
                                    } else if (attType !== EnemyAttackType.FREEZE_JUMP && attType !== EnemyAttackType.ELECTRIC_BEAM && attType !== EnemyAttackType.MAGNETIC_CHAIN) {
                                        studioFX.spawnAttackImpactFX(attType, 0, 0.4, 0, _tmpFwd);
                                    }
                                }
                            } else {
                                const p = 1.0 - Math.max(0, a.timer / a.strikeDur);
                                const slam = Math.sin(p * Math.PI);
                                if (attType === EnemyAttackType.FREEZE_JUMP) {
                                    if (p < 0.78) {
                                        const airP = p / 0.78;
                                        const slamDown = Math.max(0, (airP - 0.55) / 0.45);
                                        lShX = -2.65 + slamDown * 2.95; rShX = -2.65 + slamDown * 2.95;
                                        lShZ = 0.32; rShZ = -0.32;
                                        lHipX = 0.25 * Math.sin(airP * Math.PI); rHipX = -0.15 * Math.sin(airP * Math.PI);
                                        lKneeX = 0.35 * Math.sin(airP * Math.PI); rKneeX = 0.45 * Math.sin(airP * Math.PI);
                                        torsoX = -0.16 + slamDown * 0.55; jawX = 0.85;
                                        model.position.y = baseY + Math.sin(airP * Math.PI) * 3.6;
                                        studioFX.setTargetRing(true, 3.8, 0x55ddff, Math.sin(now * 0.028) * 0.5 + 0.5);
                                    } else {
                                        if (!a.landed) {
                                            a.landed = true;
                                            studioFX.setTargetRing(false);
                                            studioFX.spawnFrostBurst(0, 0.2, 0, 3.8);
                                        }
                                        const landP = (p - 0.78) / 0.22;
                                        const sq = 1 - landP;
                                        model.position.y = baseY - 0.28 * Math.sin(landP * Math.PI);
                                        lShX = 0.35 * sq; rShX = 0.35 * sq;
                                        lHipX = -0.68 * sq; rHipX = -0.68 * sq;
                                        lKneeX = 1.25 * sq; rKneeX = 1.25 * sq;
                                        torsoX = 0.28 * sq; jawX = 0.5 * sq;
                                    }
                                } else if (attType === EnemyAttackType.SCREECH) {
                                    const sh = Math.sin(now * 0.05) * 0.16;
                                    lShZ = 1.1 + sh; rShZ = -1.1 - sh; headX = -0.32; jawX = 1.05 + sh;
                                    a.fxTickTimer = (a.fxTickTimer || 0) + delta;
                                    const interval = Math.max(0.12, a.strikeDur / 15.0);
                                    if (a.fxTickTimer >= interval && (a.screechCount || 0) < 15) {
                                        a.fxTickTimer = 0;
                                        const idx = a.screechCount || 0;
                                        a.screechCount = idx + 1;
                                        studioFX.spawnScreechGroundRing(0, 0, 6.2, idx);
                                    }
                                } else if (attType === EnemyAttackType.ELECTRIC_BEAM) {
                                    const jit = Math.sin(now * 0.06) * 0.14;
                                    lShX = -1.55 + jit; rShX = -1.55 - jit; lShZ = 0.22; rShZ = -0.22; torsoX = 0.22; jawX = 0.85;
                                    a.fxTickTimer = (a.fxTickTimer || 0) + delta;
                                    if (a.fxTickTimer >= 0.065) {
                                        a.fxTickTimer = 0;
                                        rig.leftShoulder.getWorldPosition(_lShPos);
                                        rig.rightShoulder.getWorldPosition(_rShPos);
                                        _lHandPos.copy(_lShPos).add(new THREE.Vector3(0.08, -0.05, 1.35));
                                        _rHandPos.copy(_rShPos).add(new THREE.Vector3(-0.08, -0.05, 1.35));
                                        studioFX.spawnArmCrackles(_lShPos, _lHandPos, _rShPos, _rHandPos);
                                        studioFX.spawnCompositeElectricBeam(_lHandPos, _rHandPos, _tmpFwd, 7.5);
                                    }
                                } else if (attType === EnemyAttackType.MAGNETIC_CHAIN) {
                                    if (p < 0.78) {
                                        // Full 360° whirlwind spin sweeping BOTH expanded 20-link electrified chains!
                                        const whipP = p / 0.78;
                                        const spinWave = Math.sin(whipP * Math.PI * 4.0);
                                        model.rotation.y = whipP * Math.PI * 4.0; // Two powerful 360° rotations!
                                        // Natural flexible sweeping arms flung outward to whip the heavy chains
                                        lShX = -0.65 + spinWave * 0.35; rShX = -0.65 - spinWave * 0.35;
                                        lShZ = 1.05 + Math.cos(whipP * Math.PI * 4.0) * 0.22;
                                        rShZ = -1.05 - Math.cos(whipP * Math.PI * 4.0) * 0.22;
                                        torsoX = 0.12 + Math.abs(spinWave) * 0.08;
                                        torsoY = spinWave * 0.25;
                                        jawX = 0.78;
                                        chainMode = 'whip';
                                        chainPhase = whipP;
                                        a.fxTickTimer = (a.fxTickTimer || 0) + delta;
                                        if (a.fxTickTimer >= 0.075 && rig.chains) {
                                            a.fxTickTimer = 0;
                                            for (let ci = 0; ci < 2; ci++) {
                                                const ch = rig.chains[ci];
                                                ch.root.getWorldPosition(_lShPos);
                                                ch.hook.getWorldPosition(_lHandPos);
                                                studioFX.spawnElectricBolt(_lShPos, _lHandPos, ci === 0 ? 0x55eeff : 0xffaa33, 0.10);
                                                studioFX.spawnParticle('spark', _lHandPos.x, _lHandPos.y, _lHandPos.z, (Math.random() - 0.5) * 3.5, 1.2 + Math.random() * 2.0, (Math.random() - 0.5) * 3.5, 0x66f2ff, 0.06, 0.28);
                                            }
                                            studioFX.triggerFlashLight(0, 1.6, 0, 0x55eeff, 8.0, 0.10);
                                        }
                                    } else {
                                        // Decelerate spin smoothly back to 0°, retract links (20 -> 7) & re-attach chains onto chest shackles!
                                        const reP = (p - 0.78) / 0.22;
                                        model.rotation.y = Math.PI * 4.0 * (1 - reP * 0.0); // Settle cleanly at 0° mod 2π
                                        lShX = THREE.MathUtils.lerp(-0.65, -0.45, reP);
                                        rShX = THREE.MathUtils.lerp(-0.65, -0.45, reP);
                                        lShZ = THREE.MathUtils.lerp(1.05, -0.25, reP);
                                        rShZ = THREE.MathUtils.lerp(-1.05, 0.25, reP);
                                        jawX = 0.4 * (1 - reP);
                                        chainMode = 'reattach';
                                        chainPhase = reP;
                                    }
                                } else {
                                    rShX = -1.8 + slam * 2.75; rShZ = -0.4 + slam * 0.95; torsoY = -0.45 + slam * 1.05; jawX = 0.65 * slam;
                                }
                                if (a.timer <= 0) {
                                    model.position.y = baseY;
                                    model.rotation.y = 0;
                                    studioFX.setTargetRing(false);
                                    activeAttackRef.current = null;
                                }
                            }
                        } else if (enemyMoveModeRef.current === 'wander' || enemyMoveModeRef.current === 'chase') {
                            model.rotation.x += (0 - model.rotation.x) * smooth;
                            model.rotation.y += (0 - model.rotation.y) * smooth;
                            model.rotation.z += (0 - model.rotation.z) * smooth;
                            model.position.x += (0 - model.position.x) * smooth;
                            model.position.y += (baseY - model.position.y) * smooth;
                            const isChase = enemyMoveModeRef.current === 'chase';
                            zombieWalkPhase += delta * (isChase ? 5.8 : 3.8);
                            const stride = Math.sin(zombieWalkPhase);
                            lHipX = stride * 0.68; rHipX = -stride * 0.68;
                            lKneeX = Math.max(0, Math.sin(zombieWalkPhase - 0.9)) * 0.85;
                            rKneeX = Math.max(0, Math.sin(zombieWalkPhase + Math.PI - 0.9)) * 0.85;
                            const baseArm = isChase ? -0.78 : -0.30;
                            lShX = baseArm - stride * 0.48; rShX = baseArm + stride * 0.48;
                            torsoX = isChase ? 0.18 : 0.06; torsoY = -stride * 0.18;
                        } else {
                            model.rotation.x += (0 - model.rotation.x) * smooth;
                            model.rotation.y += (0 - model.rotation.y) * smooth;
                            model.rotation.z += (0 - model.rotation.z) * smooth;
                            model.position.x += (0 - model.position.x) * smooth;
                            model.position.y += (baseY - model.position.y) * smooth;
                            const breath = Math.sin(tSec * 2.2);
                            lShX = -0.22 + breath * 0.08; rShX = -0.22 - breath * 0.08;
                            jawX = 0.10 + Math.max(0, Math.sin(tSec * 2.8)) * 0.20;
                        }

                        rig.leftHip.rotation.x += (lHipX - rig.leftHip.rotation.x) * smooth;
                        rig.rightHip.rotation.x += (rHipX - rig.rightHip.rotation.x) * smooth;
                        if (rig.leftKnee) rig.leftKnee.rotation.x += (lKneeX - rig.leftKnee.rotation.x) * smooth;
                        if (rig.rightKnee) rig.rightKnee.rotation.x += (rKneeX - rig.rightKnee.rotation.x) * smooth;
                        rig.leftShoulder.rotation.x += (lShX - rig.leftShoulder.rotation.x) * smooth;
                        rig.rightShoulder.rotation.x += (rShX - rig.rightShoulder.rotation.x) * smooth;
                        rig.leftShoulder.rotation.z += (lShZ - rig.leftShoulder.rotation.z) * smooth;
                        rig.rightShoulder.rotation.z += (rShZ - rig.rightShoulder.rotation.z) * smooth;
                        rig.torso.rotation.x += (torsoX - rig.torso.rotation.x) * smooth;
                        rig.torso.rotation.y += (torsoY - rig.torso.rotation.y) * smooth;
                        rig.head.rotation.x += (headX - rig.head.rotation.x) * smooth;
                        if (rig.jaw) rig.jaw.rotation.x += (jawX - rig.jaw.rotation.x) * smooth;
                        if (rig.core && rig.coreBaseScale) {
                            const s = 1.0 + Math.sin(tSec * 5.0) * 0.08;
                            rig.core.scale.set(rig.coreBaseScale.x * s, rig.coreBaseScale.y * s, rig.coreBaseScale.z * s);
                        }
                        // Update Metallkrossaren's physics-driven detachable chains!
                        if (rig.chains) {
                            const mv = (enemyMoveModeRef.current === 'wander' || enemyMoveModeRef.current === 'chase') ? 1.0 : 0.0;
                            BossModels.updateChains(rig, chainMode, chainPhase, mv, tSec, delta);
                        }
                    }
                } else if (entry.category === 'weapons') {
                    const baseY = model.userData.viewerBaseY ?? 1.25;
                    const wid = entry.weaponId!;
                    const stats = (WEAPONS as any)[wid];
                    const fireInterval = stats?.fireRate ? Math.max(0.06, stats.fireRate * 0.001) : 0.45;

                    // Auto-fire loop
                    if (weaponAutoFireRef.current && weaponReloadTimerRef.current <= 0 && !weaponOverheatRef.current) {
                        weaponFireCooldownRef.current -= delta;
                        if (weaponFireCooldownRef.current <= 0) {
                            weaponFireCooldownRef.current = fireInterval;
                            const offset = (model.userData.muzzleOffset as THREE.Vector3) || new THREE.Vector3(0, 0.08, 0.65);
                            const muzzleWorld = offset.clone().applyMatrix4(model.matrixWorld);
                            const dirWorld = new THREE.Vector3(0, 0, 1).transformDirection(model.matrixWorld).normalize();
                            studioFX.fireWeapon(wid, muzzleWorld, dirWorld);
                            weaponRecoilRef.current = 1.0;
                            weaponSpinSpeedRef.current = Math.min(28, weaponSpinSpeedRef.current + 12);
                            weaponHeatLevelRef.current = Math.min(1.0, weaponHeatLevelRef.current + 0.08);
                        }
                    }

                    // Overheat / Cooldown visual steam + red-hot barrel glow
                    if (weaponOverheatRef.current) {
                        weaponHeatLevelRef.current = Math.min(1.0, weaponHeatLevelRef.current + delta * 0.8);
                    } else {
                        weaponHeatLevelRef.current = Math.max(0, weaponHeatLevelRef.current - delta * 0.35);
                    }

                    if (weaponHeatLevelRef.current > 0.35 && Math.random() > 0.72) {
                        const offset = (model.userData.muzzleOffset as THREE.Vector3) || new THREE.Vector3(0, 0.08, 0.65);
                        const mp = offset.clone().applyMatrix4(model.matrixWorld);
                        studioFX.spawnParticle('smoke', mp.x, mp.y, mp.z, (Math.random() - 0.5) * 0.4, 0.9 + Math.random() * 0.8, (Math.random() - 0.5) * 0.4, 0xdce4ee, 0.12, 0.65);
                    }

                    // Recoil kickback + reload tilt + gentle hover
                    weaponRecoilRef.current = Math.max(0, weaponRecoilRef.current - delta * 7.5);
                    let reloadPitch = 0;
                    let reloadRoll = 0;
                    if (weaponReloadTimerRef.current > 0) {
                        weaponReloadTimerRef.current = Math.max(0, weaponReloadTimerRef.current - delta);
                        const rp = Math.sin((weaponReloadTimerRef.current / 1.1) * Math.PI);
                        reloadPitch = -0.55 * rp;
                        reloadRoll = 0.65 * rp;
                    }

                    const kick = weaponRecoilRef.current;
                    const shake = kick * 0.03;
                    model.position.y = baseY + Math.sin(tSec * 2.2) * 0.05 + kick * 0.06;
                    model.rotation.x = reloadPitch - kick * 0.22 + (Math.random() - 0.5) * shake;
                    model.rotation.z = reloadRoll + (Math.random() - 0.5) * shake;

                    // Minigun barrel spin
                    if (wid === WeaponID.MINIGUN && weaponSpinSpeedRef.current > 0.1) {
                        weaponSpinSpeedRef.current *= Math.pow(0.94, delta * 60);
                        model.children.forEach((ch) => {
                            if (ch instanceof THREE.Mesh && ch.geometry instanceof THREE.CylinderGeometry) {
                                ch.rotation.y += weaponSpinSpeedRef.current * delta;
                            }
                        });
                    }
                }
            }

            studioFX.update(delta);
            controls.update();
            camFillLight.position.copy(camera.position).addScaledVector(camera.up, 1.5);
            camFillLight.target.position.copy(controls.target);
            renderer.render(scene, camera);
        };
        rafId = requestAnimationFrame(tick);

        const ro = new ResizeObserver(() => {
            if (!container) return;
            const w = container.clientWidth || window.innerWidth;
            const h = container.clientHeight || window.innerHeight;
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h);
        });
        ro.observe(container);

        return () => {
            restoreModelColors();
            cancelAnimationFrame(rafId);
            ro.disconnect();
            studioFX.dispose(scene);
            controls.dispose();
            pedestalGeo.dispose();
            pedestalMat.dispose();
            ringGeo.dispose();
            ringMat.dispose();
            renderer.dispose();
            if (renderer.domElement.parentNode === container) {
                container.removeChild(renderer.domElement);
            }
        };
    }, []);

    // 2. Swap active 3D model when category / selectedIndex / gender / texture changes
    useEffect(() => {
        const stage = stageGroupRef.current;
        const camera = cameraRef.current;
        const controls = controlsRef.current;
        if (!stage || !camera || !controls || !currentItem) return;

        restoreModelColors();
        while (stage.children.length > 0) {
            const old = stage.children[0];
            stage.remove(old);
            disposeObjectTree(old);
        }

        const model = currentItem.build({
            zombieGender,
            zombieTexture: currentItem.zombieType === EnemyType.BLOATER && zombieTexture === 0 ? 3 : zombieTexture
        });

        if (currentItem.isPlayerCharacter && model.userData?.rig) {
            CharacterModels.setActiveWeapon(model.userData.rig, equippedWeaponRef.current, null);
            const laser = model.getObjectByName('laserSight');
            if (laser && laser.parent) laser.parent.remove(laser);
        }

        if (currentItem.category === 'weapons') {
            model.rotation.y = Math.PI * 0.25;
        }

        stage.add(model);
        model.updateMatrixWorld(true);

        const box = computeVisibleBox(model);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        if (currentItem.category === 'weapons') {
            model.position.x -= center.x;
            model.position.z -= center.z;
            model.position.y += (1.25 - center.y);
            model.userData.viewerBaseY = model.position.y;
        } else {
            model.position.x -= center.x;
            model.position.z -= center.z;
            model.position.y -= box.min.y;
            model.userData.viewerBaseY = model.position.y;
        }

        model.updateMatrixWorld(true);

        activeModelRef.current = model;
        activeEntryRef.current = currentItem;
        setGeoStats(countGeometryStats(model));
    }, [currentItem, zombieGender, zombieTexture]);

    // 3. Apply wireframe toggle cleanly
    useEffect(() => {
        const model = activeModelRef.current;
        if (!model) return;
        const touched: THREE.Material[] = [];
        model.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
                const mat = (obj as THREE.Mesh).material;
                if (Array.isArray(mat)) {
                    mat.forEach((m: any) => {
                        if ('wireframe' in m) { m.wireframe = wireframe; touched.push(m); }
                    });
                } else if (mat && 'wireframe' in (mat as any)) {
                    (mat as any).wireframe = wireframe;
                    touched.push(mat);
                }
            }
        });
        return () => {
            for (const m of touched) {
                if ('wireframe' in (m as any)) (m as any).wireframe = false;
            }
        };
    }, [wireframe, currentItem, zombieGender, zombieTexture]);

    const categoryTabs: { id: ModelCategory; label: string; count: number }[] = [
        { id: 'characters', label: t('ui.mv_characters'), count: catalog.characters.length },
        { id: 'zombies', label: t('ui.mv_zombies'), count: catalog.zombies.length },
        { id: 'bosses', label: t('ui.mv_bosses'), count: catalog.bosses.length },
        { id: 'weapons', label: t('ui.mv_weapons'), count: catalog.weapons.length },
    ];

    const enemyMoveModes: { id: EnemyMoveMode; label: string }[] = currentItem?.category === 'zombies'
        ? [
            { id: 'idle', label: 'Idle' },
            { id: 'wander', label: 'Vanka' },
            { id: 'chase', label: 'Jaga' },
            { id: 'drown', label: 'Drunkna' },
        ]
        : [
            { id: 'idle', label: 'Idle' },
            { id: 'wander', label: 'Vanka' },
            { id: 'chase', label: 'Jaga' },
        ];

    const renderStudioControls = (compact: boolean) => {
        const rowWrap = compact
            ? 'flex flex-nowrap items-center gap-1 overflow-x-auto w-full bg-black/75 border border-white/10 px-2 py-1 backdrop-blur-md'
            : 'flex flex-wrap items-center justify-end gap-1 bg-black/75 border border-white/10 px-2 py-1 backdrop-blur-md';
        const redRowWrap = compact
            ? 'flex flex-nowrap items-center gap-1 overflow-x-auto w-full bg-black/75 border border-red-900/40 px-2 py-1 backdrop-blur-md'
            : 'flex flex-wrap items-center justify-end gap-1 bg-black/75 border border-red-900/40 px-2 py-1 backdrop-blur-md';
        const amberRowWrap = compact
            ? 'flex flex-nowrap items-center gap-1 overflow-x-auto w-full bg-black/75 border border-amber-500/30 px-2 py-1 backdrop-blur-md'
            : 'flex flex-wrap items-center justify-end gap-1 bg-black/75 border border-amber-500/30 px-2 py-1 backdrop-blur-md';

        return (
            <>
                {/* Camera / Display Row */}
                <div className={compact ? 'flex flex-nowrap items-center gap-1 overflow-x-auto w-full' : 'flex flex-wrap justify-end gap-1.5'}>
                    <button
                        onClick={() => { UISounds.playClick(); setAutoRotate((v) => !v); }}
                        className={`shrink-0 px-2 py-1 text-[10px] sm:text-[11px] font-mono uppercase tracking-wider border backdrop-blur-md cursor-pointer transition-colors ${
                            autoRotate ? 'bg-blue-600/80 border-blue-400 text-white' : 'bg-black/70 border-white/15 text-zinc-400 hover:text-white'
                        }`}
                    >
                        {t('ui.mv_auto_rotate')}
                    </button>
                    <button
                        onClick={() => { UISounds.playClick(); setAnimateModel((v) => !v); }}
                        className={`shrink-0 px-2 py-1 text-[10px] sm:text-[11px] font-mono uppercase tracking-wider border backdrop-blur-md cursor-pointer transition-colors ${
                            animateModel ? 'bg-emerald-600/80 border-emerald-400 text-white' : 'bg-black/70 border-white/15 text-zinc-400 hover:text-white'
                        }`}
                    >
                        {t('ui.mv_animate')}
                    </button>
                    <button
                        onClick={() => { UISounds.playClick(); setWireframe((v) => !v); }}
                        className={`shrink-0 px-2 py-1 text-[10px] sm:text-[11px] font-mono uppercase tracking-wider border backdrop-blur-md cursor-pointer transition-colors ${
                            wireframe ? 'bg-amber-600/80 border-amber-400 text-white' : 'bg-black/70 border-white/15 text-zinc-400 hover:text-white'
                        }`}
                    >
                        {t('ui.mv_wireframe')}
                    </button>
                    <button
                        onClick={handleResetCamera}
                        className="shrink-0 px-2 py-1 text-[10px] sm:text-[11px] font-mono uppercase tracking-wider border bg-black/70 border-white/15 text-zinc-300 hover:text-white hover:border-white/40 backdrop-blur-md cursor-pointer transition-colors"
                    >
                        {t('ui.mv_reset_view')}
                    </button>
                </div>

                {/* CHARACTERS: Movement + Death + Weapon */}
                {currentItem?.isHumanCharacter && animateModel && (
                    <>
                        <div className={rowWrap}>
                            <span className="shrink-0 text-[9px] font-mono uppercase text-zinc-500 mr-1">Rörelse:</span>
                            {(['idle', 'walk', 'run', 'strafe', 'dodge', 'swim', 'campfire'] as CharAnimMode[]).map((mode) => (
                                <button
                                    key={mode}
                                    onClick={() => { UISounds.playClick(); if (deathMode !== 'alive') triggerDeathMode('alive'); setCharAnimMode(mode); }}
                                    className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                        charAnimMode === mode && deathMode === 'alive' ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
                                    }`}
                                >
                                    {mode}
                                </button>
                            ))}
                        </div>

                        <div className={redRowWrap}>
                            <span className="shrink-0 text-[9px] font-mono uppercase text-red-400/80 mr-1">Död:</span>
                            {DEATH_MODES_CHAR.map((dm) => (
                                <button
                                    key={dm.id}
                                    onClick={() => triggerDeathMode(dm.id)}
                                    className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                        deathMode === dm.id ? 'bg-red-600 text-white font-bold' : 'text-zinc-400 hover:text-white'
                                    }`}
                                >
                                    {dm.label}
                                </button>
                            ))}
                        </div>
                    </>
                )}

                {/* Robert Equipped Weapon Switcher + Live Fire */}
                {currentItem?.isPlayerCharacter && (
                    <div className={compact ? 'flex items-center justify-between gap-2 w-full bg-black/75 border border-white/10 px-2.5 py-1 backdrop-blur-md' : 'flex items-center gap-2 bg-black/75 border border-white/10 px-2.5 py-1 backdrop-blur-md'}>
                        <div className="flex items-center gap-2">
                            <span className="text-[10px] font-mono uppercase text-zinc-400">{t('ui.mv_weapons')}:</span>
                            <select
                                value={equippedWeapon}
                                onChange={(e) => { UISounds.playClick(); setEquippedWeapon(Number(e.target.value) as HoldableID); }}
                                className="bg-zinc-900 border border-white/20 text-white text-xs font-mono px-2 py-0.5 outline-none cursor-pointer"
                            >
                                {CHARACTER_HOLDABLES.map((w) => (
                                    <option key={w.id} value={w.id}>{w.label}</option>
                                ))}
                            </select>
                        </div>
                        {equippedWeapon !== WeaponID.NONE && (
                            <button
                                onClick={triggerWeaponFire}
                                className="shrink-0 px-2.5 py-0.5 bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-mono font-bold uppercase cursor-pointer"
                            >
                                Skjut
                            </button>
                        )}
                    </div>
                )}

                {/* ZOMBIES & BOSSES: Movement Row + Attacks Row + Death Row */}
                {(currentItem?.category === 'zombies' || currentItem?.category === 'bosses') && (
                    <>
                        {/* Row 1: Movement */}
                        <div className={rowWrap}>
                            <span className="shrink-0 text-[9px] font-mono uppercase text-zinc-500 mr-1">Rörelse:</span>
                            {enemyMoveModes.map((m) => (
                                <button
                                    key={m.id}
                                    onClick={() => {
                                        UISounds.playClick();
                                        if (deathMode !== 'alive') triggerDeathMode('alive');
                                        activeAttackRef.current = null;
                                        setEnemyMoveMode(m.id);
                                    }}
                                    className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                        enemyMoveMode === m.id && deathMode === 'alive' ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
                                    }`}
                                >
                                    {m.label}
                                </button>
                            ))}
                        </div>

                        {/* Row 2: Attacks */}
                        {currentItem.attacks && currentItem.attacks.length > 0 && (
                            <div className={amberRowWrap}>
                                <span className="shrink-0 text-[9px] font-mono uppercase text-amber-400 mr-1">Attacker:</span>
                                {currentItem.attacks.map((att, i) => (
                                    <button
                                        key={`${att.type}_${i}`}
                                        onClick={() => triggerEnemyAttack(att)}
                                        className="shrink-0 px-2.5 py-0.5 text-[10px] font-mono uppercase bg-amber-600/80 hover:bg-amber-500 text-white font-bold cursor-pointer transition-colors"
                                    >
                                        {ATTACK_LABELS[att.type] || `Attack ${att.type}`}
                                    </button>
                                ))}
                            </div>
                        )}

                        {/* Row 3: Death Animations */}
                        <div className={redRowWrap}>
                            <span className="shrink-0 text-[9px] font-mono uppercase text-red-400/80 mr-1">Död:</span>
                            {DEATH_MODES_ENEMY.map((dm) => (
                                <button
                                    key={dm.id}
                                    onClick={() => triggerDeathMode(dm.id)}
                                    className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                        deathMode === dm.id ? 'bg-red-600 text-white font-bold' : 'text-zinc-400 hover:text-white'
                                    }`}
                                >
                                    {dm.label}
                                </button>
                            ))}
                        </div>

                        {/* Row 4 (Zombies only): Gender & Flesh-Wound Texture */}
                        {currentItem.category === 'zombies' && (
                            <div className={compact ? 'flex flex-nowrap items-center gap-1.5 overflow-x-auto w-full' : 'flex flex-wrap items-center justify-end gap-1.5'}>
                                {currentItem.supportsGender && (
                                    <div className="shrink-0 flex items-center gap-1 bg-black/75 border border-white/10 p-1 backdrop-blur-md">
                                        {(['male', 'female'] as ZombieGender[]).map((g) => (
                                            <button
                                                key={g}
                                                onClick={() => { UISounds.playClick(); setZombieGender(g); }}
                                                className={`px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                                    zombieGender === g ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
                                                }`}
                                            >
                                                {g === 'male' ? 'Man' : 'Kvinna'}
                                            </button>
                                        ))}
                                    </div>
                                )}
                                <div className="shrink-0 flex items-center gap-1 bg-black/75 border border-white/10 p-1 backdrop-blur-md">
                                    {([0, 1, 2, 3] as ZombieTexturePreset[]).map((preset) => (
                                        <button
                                            key={preset}
                                            onClick={() => { UISounds.playClick(); setZombieTexture(preset); }}
                                            className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                                zombieTexture === preset ? 'bg-red-600 text-white font-bold' : 'text-zinc-400 hover:text-white'
                                            }`}
                                        >
                                            {ZOMBIE_TEXTURE_LABELS[preset]}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </>
                )}

                {/* WEAPONS: Fire / Auto-Fire / Reload / Overheat Studio Controls */}
                {currentItem?.category === 'weapons' && (
                    <div className={amberRowWrap}>
                        <span className="shrink-0 text-[9px] font-mono uppercase text-amber-400 mr-1">Vapen-FX:</span>
                        <button
                            onClick={triggerWeaponFire}
                            className="shrink-0 px-3 py-1 text-[10px] font-mono font-bold uppercase bg-amber-600 hover:bg-amber-500 text-white cursor-pointer transition-colors"
                        >
                            Skjut / Utlös
                        </button>
                        <button
                            onClick={() => { UISounds.playClick(); setWeaponAutoFire((v) => !v); }}
                            className={`shrink-0 px-2.5 py-1 text-[10px] font-mono uppercase border cursor-pointer transition-colors ${
                                weaponAutoFire ? 'bg-red-600 border-red-400 text-white font-bold' : 'bg-zinc-900 border-white/15 text-zinc-300 hover:text-white'
                            }`}
                        >
                            Auto-skjut
                        </button>
                        <button
                            onClick={triggerWeaponReload}
                            className="shrink-0 px-2.5 py-1 text-[10px] font-mono uppercase bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-zinc-200 cursor-pointer transition-colors"
                        >
                            Ladda om
                        </button>
                        <button
                            onClick={() => { UISounds.playClick(); setWeaponOverheat((v) => !v); }}
                            className={`shrink-0 px-2.5 py-1 text-[10px] font-mono uppercase border cursor-pointer transition-colors ${
                                weaponOverheat ? 'bg-orange-600 border-orange-400 text-white font-bold' : 'bg-zinc-900 border-white/15 text-zinc-300 hover:text-white'
                            }`}
                        >
                            Överhettning
                        </button>
                    </div>
                )}
            </>
        );
    };

    return (
        <div className="fixed inset-0 z-[2100] flex flex-col bg-[#070b12] text-white select-none cursor-default overflow-hidden">
            {/* Top Header Bar */}
            <header className="relative z-20 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 px-3 sm:px-6 py-2 sm:py-3 bg-black/80 border-b border-white/10 backdrop-blur-md">
                <div className="flex items-center gap-3 sm:gap-4">
                    <button
                        onClick={handleClose}
                        className="px-3 py-1.5 sm:px-3.5 sm:py-2 bg-zinc-900 hover:bg-zinc-800 border border-white/15 hover:border-white/35 text-[11px] sm:text-xs font-mono uppercase tracking-widest transition-colors cursor-pointer flex items-center gap-1.5"
                    >
                        <span>←</span>
                        <span>{t('ui.mv_back')}</span>
                    </button>
                    <div>
                        <h2 className="text-sm sm:text-xl font-black uppercase tracking-[0.2em] text-white leading-tight">
                            {t('ui.model_viewer')}
                        </h2>
                        <p className="text-[10px] font-mono text-zinc-400 uppercase tracking-widest hidden sm:block">
                            {t('ui.mv_controls_hint')}
                        </p>
                    </div>
                </div>

                {/* Category Tabs — single clean row on both mobile portrait & desktop (no counts!) */}
                <div className="grid grid-cols-4 sm:flex items-center gap-1 sm:gap-2 w-full sm:w-auto">
                    {categoryTabs.map((tab) => {
                        const active = category === tab.id;
                        return (
                            <button
                                key={tab.id}
                                onClick={() => handleCategoryChange(tab.id)}
                                className={`px-1.5 sm:px-3 py-1.5 text-[10px] sm:text-xs font-bold uppercase tracking-wider border transition-all cursor-pointer text-center truncate ${
                                    active
                                        ? 'bg-red-600/90 border-red-400 text-white shadow-[0_0_16px_rgba(220,38,38,0.45)]'
                                        : 'bg-zinc-900/80 border-white/10 text-zinc-400 hover:text-white hover:border-white/30'
                                }`}
                            >
                                {tab.label}
                            </button>
                        );
                    })}
                </div>
            </header>

            {/* Main 3D Viewport + Desktop Overlay Controls */}
            <div className="relative flex-1 w-full overflow-hidden">
                <div ref={mountRef} className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing" />

                {/* Top-Left Model Info Card (ultra-compact on mobile so model head is 100% unobstructed!) */}
                {currentItem && (
                    <div className="pointer-events-none absolute top-2.5 left-2.5 sm:top-4 sm:left-4 z-10 max-w-[70vw] sm:max-w-xs bg-black/65 border border-white/15 backdrop-blur-md px-2.5 py-1.5 sm:px-4 sm:py-3">
                        <div className="flex items-center gap-2">
                            <span className="inline-block w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full shrink-0" style={{ backgroundColor: currentItem.accentColor }} />
                            <h3 className="text-sm sm:text-2xl font-black uppercase tracking-wider text-white leading-tight truncate">
                                {currentItem.name}
                            </h3>
                            <span className="text-[10px] font-mono uppercase tracking-widest text-zinc-400 ml-auto shrink-0">
                                {selectedIndex + 1}/{items.length}
                            </span>
                        </div>
                        {currentItem.subtitle && (
                            <p className="text-[10px] sm:text-xs font-mono text-zinc-300 mt-0.5 truncate">{currentItem.subtitle}</p>
                        )}
                        <div className="hidden sm:flex mt-2 pt-2 border-t border-white/10 flex-wrap gap-x-3 gap-y-1 text-[10px] font-mono text-zinc-400 uppercase">
                            <span>Meshes: {geoStats.meshes}</span>
                            <span>Tris: {geoStats.triangles.toLocaleString()}</span>
                        </div>
                    </div>
                )}

                {/* Desktop Top-Right Studio Controls */}
                <div className="hidden sm:flex absolute top-4 right-4 z-10 flex-col items-end gap-1.5 max-w-[68vw]">
                    {renderStudioControls(false)}
                </div>

                {/* Prev / Next Floating Arrows */}
                <button
                    onClick={handlePrev}
                    aria-label="Previous model"
                    className="absolute left-2 sm:left-5 top-1/2 -translate-y-1/2 z-10 w-9 h-12 sm:w-12 sm:h-16 flex items-center justify-center bg-black/60 hover:bg-white/15 border border-white/15 hover:border-white/40 text-xl sm:text-2xl font-bold text-white transition-all cursor-pointer backdrop-blur-sm"
                >
                    ‹
                </button>
                <button
                    onClick={handleNext}
                    aria-label="Next model"
                    className="absolute right-2 sm:right-5 top-1/2 -translate-y-1/2 z-10 w-9 h-12 sm:w-12 sm:h-16 flex items-center justify-center bg-black/60 hover:bg-white/15 border border-white/15 hover:border-white/40 text-xl sm:text-2xl font-bold text-white transition-all cursor-pointer backdrop-blur-sm"
                >
                    ›
                </button>
            </div>

            {/* Mobile Portrait Bottom Controls Dock (directly above Model Selector, keeping 3D viewport clean!) */}
            <div className="flex sm:hidden flex-col gap-1 px-2.5 py-2 bg-black/85 border-t border-white/10 backdrop-blur-md z-20">
                {renderStudioControls(true)}
            </div>

            {/* Bottom Model Selector Strip */}
            <footer className="relative z-20 bg-black/90 border-t border-white/10 px-3 sm:px-4 py-2 sm:py-3 backdrop-blur-md">
                <div className={`flex items-center gap-2 overflow-x-auto pb-0.5 ${isMobileDevice ? 'justify-start' : 'justify-center'}`}>
                    {items.map((item, idx) => {
                        const isSelected = idx === selectedIndex;
                        return (
                            <button
                                key={item.id}
                                onClick={() => {
                                    UISounds.playClick();
                                    setSelectedIndex(idx);
                                    setDeathMode('alive');
                                    deathModeRef.current = 'alive';
                                    activeAttackRef.current = null;
                                    studioFXRef.current?.clear();
                                }}
                                className={`shrink-0 px-3 sm:px-3.5 py-1.5 sm:py-2 border text-left transition-all cursor-pointer flex items-center gap-2 ${
                                    isSelected
                                        ? 'bg-white text-black border-white font-black shadow-[0_0_15px_rgba(255,255,255,0.25)]'
                                        : 'bg-zinc-900/90 text-zinc-300 border-white/10 hover:border-white/35 hover:text-white'
                                }`}
                            >
                                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.accentColor }} />
                                <span className="text-[11px] sm:text-xs font-mono uppercase tracking-wider whitespace-nowrap">{item.name}</span>
                            </button>
                        );
                    })}
                </div>
            </footer>
        </div>
    );
};

export default ScreenModelViewer;
