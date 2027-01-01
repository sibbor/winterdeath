import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { t } from '../../../utils/i18n';
import { DataResolver } from '../../../core/data/DataResolver';
import { UISounds, WeaponSounds, EnemySounds, VoiceSounds, GamePlaySounds, VehicleSounds } from '../../../utils/audio/AudioLib';
import { audioEngine } from '../../../utils/audio/AudioEngine';
import { SoundID } from '../../../utils/audio/AudioTypes';
import { CharacterModels } from '../../../utils/assets/models/CharacterModels';
import { WeaponModels } from '../../../utils/assets/models/WeaponModels';
import { ZombieModels, ZombieGender, ZombieTexturePreset, ZOMBIE_TEXTURE_LABELS } from '../../../utils/assets/models/ZombieModels';
import { ZombieRenderer, createSlowStarGeometry } from '../../../core/renderers/ZombieRenderer';
import { BossModels, BossRig } from '../../../utils/assets/models/BossModels';
import { PlayerAnimator, AnimState } from '../../../entities/player/PlayerAnimator';
import { PLAYER_CHARACTER, FAMILY_MEMBERS, ZOMBIE_TYPES, BOSSES, WEAPONS } from '../../../content/constants';
import { WeaponID, ToolID, HoldableID, EnemyAttackType, AttackDefinition, DamageID } from '../../../entities/player/CombatTypes';
import { EnemyType, EnemyDeathState, EnemyFlags } from '../../../entities/enemies/EnemyTypes';
import { BossAnimator, BossAnimState } from '../../../entities/enemies/BossAnimator';
import { EnemyDeathAnimator, EnemyDeathPoseParams } from '../../../entities/enemies/EnemyDeathAnimator';
import { EnemyAttackHandler } from '../../../entities/enemies/EnemyAttackHandler';
import { EnemyStatusFX, EnemyStatusFXContext } from '../../../entities/enemies/EnemyStatusFX';
import { EnemyManager } from '../../../entities/enemies/EnemyManager';
import { WinterEngine } from '../../../core/engine/WinterEngine';
import { FXSystem } from '../../../systems/FXSystem';
import { WeaponFX } from '../../../systems/WeaponFX';
import { PerkFX, PerkFXContext } from '../../../systems/PerkFX';
import { PERKS, StatusEffectID } from '../../../content/perks';
import { PlayerStatusFlags } from '../../../types/CareerStats';
import { ParticleSystem } from '../../../systems/ParticleSystem';
import { ParticleRenderer } from '../../../core/renderers/ParticleRenderer';
import { clearParticles } from '../../../core/pools/ParticlePool';
import { ProjectilePoolState } from '../../../core/pools/ProjectilePool';
import { ProjectileRenderer } from '../../../core/renderers/ProjectileRenderer';
import { ProjectileSystem } from '../../../systems/ProjectileSystem';
import { FXParticleType, FXDecalType, ParticleState } from '../../../types/FXTypes';
import { GEOMETRY, MATERIALS, ModelFactory } from '../../../utils/assets';
import { RagdollPhysics } from '../../../utils/physics/RagdollPhysics';
import { HairShader } from '../../../utils/assets/HairShader';
import { TREE_WIND_UNIFORMS } from '../../../utils/assets/materials_wind';
import { POIS } from '../../../content/pois';
import { COLLECTIBLES } from '../../../content/collectibles';
import { buildPoiPreviewModel } from '../core/PoiPreview';
import { WildlifeSpecies, WILDLIFE_SPECS } from '../../../types/WildlifeTypes';
import { createWildlifeModel } from '../../../utils/assets/models/WildlifeModels';
import { WildlifeAnimator, WildlifeAnimMode, getWildlifeAnimations, getDefaultWildlifeAnim } from '../../../entities/wildlife/WildlifeAnimator';
import { PixelAnimator, PixelAnimMode, PIXEL_ANIMATIONS } from '../../../entities/pets/PixelAnimator';
import { FamilyMemberID } from '../../../content/constants';
import { VEHICLES } from '../../../content/vehicles';
import { VehicleGenerator } from '../../../core/world/generators/VehicleGenerator';
import { VehicleID, VehicleCategory } from '../../../entities/vehicles/VehicleTypes';
import { VehicleManager } from '../../../systems/VehicleManager';

interface ScreenModelViewerProps {
    onClose: () => void;
    isMobileDevice?: boolean;
}

const _studioZero = new THREE.Vector3(0, 0, 0);

type ModelCategory = 'characters' | 'zombies' | 'bosses' | 'weapons' | 'vehicles' | 'pois' | 'collectibles' | 'wildlife';
type CharAnimMode = 'idle' | 'walk' | 'run' | 'strafe' | 'dodge' | 'swim' | 'campfire';
type EnemyMoveMode = 'idle' | 'wander' | 'chase' | 'drown';

type StudioDeathMode = 'alive' | 'shot' | 'gibbed' | 'exploded' | 'burned' | 'electrocuted' | 'drowned' | 'frozen';

const DEATH_MODES_CHAR: { id: StudioDeathMode; labelKey: string }[] = [
    { id: 'alive', labelKey: 'ui.mv_alive' },
    { id: 'shot', labelKey: 'ui.mv_shot' },
    { id: 'gibbed', labelKey: 'ui.mv_gibbed' },
    { id: 'burned', labelKey: 'ui.mv_burned' },
    { id: 'electrocuted', labelKey: 'ui.mv_electrocuted' },
    { id: 'drowned', labelKey: 'ui.mv_drowned' },
    { id: 'frozen', labelKey: 'ui.mv_frozen' },
];

const DEATH_MODES_ENEMY: { id: StudioDeathMode; labelKey: string }[] = [
    { id: 'alive', labelKey: 'ui.mv_alive' },
    { id: 'shot', labelKey: 'ui.mv_shot' },
    { id: 'gibbed', labelKey: 'ui.mv_gibbed' },
    { id: 'exploded', labelKey: 'ui.mv_exploded' },
    { id: 'burned', labelKey: 'ui.mv_burned' },
    { id: 'electrocuted', labelKey: 'ui.mv_electrocuted' },
    { id: 'drowned', labelKey: 'ui.mv_drowned' },
];

const CHAR_BUFF_OPTIONS: { statusId: StatusEffectID; flag: number; labelKey: string; activeCls: string }[] = [
    { statusId: StatusEffectID.REFLEX_SHIELD, flag: PlayerStatusFlags.REFLEX_SHIELD, labelKey: PERKS[StatusEffectID.REFLEX_SHIELD].displayName, activeCls: 'bg-amber-500 text-black font-bold' },
    { statusId: StatusEffectID.ADRENALINE_PATCH, flag: PlayerStatusFlags.ADRENALINE_PATCH, labelKey: PERKS[StatusEffectID.ADRENALINE_PATCH].displayName, activeCls: 'bg-emerald-500 text-black font-bold' },
    { statusId: StatusEffectID.GIB_MASTER, flag: PlayerStatusFlags.GIB_MASTER, labelKey: PERKS[StatusEffectID.GIB_MASTER].displayName, activeCls: 'bg-purple-500 text-white font-bold' },
    { statusId: StatusEffectID.QUICK_FINGER, flag: PlayerStatusFlags.QUICK_FINGER, labelKey: PERKS[StatusEffectID.QUICK_FINGER].displayName, activeCls: 'bg-sky-500 text-black font-bold' },
];

const CHAR_DEBUFF_OPTIONS: { statusId: StatusEffectID; flag: number; labelKey: string; activeCls: string }[] = [
    { statusId: StatusEffectID.BURNING, flag: PlayerStatusFlags.BURNING, labelKey: PERKS[StatusEffectID.BURNING].displayName, activeCls: 'bg-orange-600 text-white font-bold' },
    { statusId: StatusEffectID.BLEEDING, flag: PlayerStatusFlags.BLEEDING, labelKey: PERKS[StatusEffectID.BLEEDING].displayName, activeCls: 'bg-rose-700 text-white font-bold' },
    { statusId: StatusEffectID.FREEZING, flag: PlayerStatusFlags.FREEZING, labelKey: PERKS[StatusEffectID.FREEZING].displayName, activeCls: 'bg-cyan-500 text-black font-bold' },
    { statusId: StatusEffectID.ELECTRIFIED, flag: PlayerStatusFlags.ELECTRIFIED, labelKey: PERKS[StatusEffectID.ELECTRIFIED].displayName, activeCls: 'bg-cyan-400 text-black font-bold' },
    { statusId: StatusEffectID.STUNNED, flag: PlayerStatusFlags.STUNNED, labelKey: PERKS[StatusEffectID.STUNNED].displayName, activeCls: 'bg-yellow-500 text-black font-bold' },
    { statusId: StatusEffectID.SLOWED, flag: PlayerStatusFlags.SLOWED, labelKey: PERKS[StatusEffectID.SLOWED].displayName, activeCls: 'bg-slate-500 text-white font-bold' },
    { statusId: StatusEffectID.DISORIENTED, flag: PlayerStatusFlags.DISORIENTED, labelKey: PERKS[StatusEffectID.DISORIENTED].displayName, activeCls: 'bg-fuchsia-600 text-white font-bold' },
    { statusId: StatusEffectID.DROWNING, flag: PlayerStatusFlags.DROWNING, labelKey: PERKS[StatusEffectID.DROWNING].displayName, activeCls: 'bg-blue-600 text-white font-bold' },
];

const ENEMY_DEBUFF_OPTIONS: { flag: number; labelKey: string; zombiesOnly?: boolean; activeCls: string }[] = [
    { flag: EnemyFlags.BURNING, labelKey: 'perks.BURNING.title', activeCls: 'bg-orange-600 text-white font-bold' },
    { flag: EnemyFlags.ELECTROCUTED, labelKey: 'perks.ELECTRIFIED.title', activeCls: 'bg-cyan-400 text-black font-bold' },
    { flag: EnemyFlags.STUNNED, labelKey: 'perks.STUNNED.title', activeCls: 'bg-yellow-500 text-black font-bold' },
    { flag: EnemyFlags.SLOWED, labelKey: 'perks.SLOWED.title', activeCls: 'bg-amber-500 text-black font-bold' },
    { flag: EnemyFlags.BLINDED, labelKey: 'ui.mv_blinded', activeCls: 'bg-zinc-200 text-black font-bold' },
    { flag: EnemyFlags.DROWNING, labelKey: 'perks.DROWNING.title', zombiesOnly: true, activeCls: 'bg-blue-600 text-white font-bold' },
];

interface ModelEntry {
    id: string;
    category: ModelCategory;
    name: string;
    subtitle: string;
    accentColor: string;
    meta: string[];
    sector?: number;
    bodyWeightKg?: number;
    isHumanCharacter?: boolean;
    isPlayerCharacter?: boolean;
    isPixel?: boolean;
    wildlifeSpecies?: WildlifeSpecies;
    vehicleId?: VehicleID;
    zombieType?: EnemyType;
    bossId?: number;
    weaponId?: HoldableID;
    supportsGender?: boolean;
    attacks?: AttackDefinition[];
    build: (opts?: { zombieGender?: ZombieGender; zombieTexture?: ZombieTexturePreset }) => THREE.Object3D;
}

const CHARACTER_HOLDABLES: { id: HoldableID; labelKey: string }[] = [
    { id: WeaponID.NONE, labelKey: 'ui.mv_no_weapon' },
    { id: WeaponID.RIFLE, labelKey: 'weapons.rifle' },
    { id: WeaponID.SHOTGUN, labelKey: 'weapons.shotgun' },
    { id: WeaponID.SMG, labelKey: 'weapons.smg' },
    { id: WeaponID.PISTOL, labelKey: 'weapons.pistol' },
    { id: WeaponID.REVOLVER, labelKey: 'weapons.revolver' },
    { id: WeaponID.MINIGUN, labelKey: 'weapons.minigun' },
    { id: WeaponID.FLAMETHROWER, labelKey: 'weapons.flamethrower' },
    { id: WeaponID.ARC_CANNON, labelKey: 'weapons.arc_cannon' },
    { id: WeaponID.CRYO_CANNON, labelKey: 'weapons.cryo_cannon' },
    { id: WeaponID.MOLOTOV, labelKey: 'weapons.molotov' },
    { id: WeaponID.GRENADE, labelKey: 'weapons.grenade' },
    { id: WeaponID.FLASHBANG, labelKey: 'weapons.flashbang' },
    { id: ToolID.RADIO, labelKey: 'weapons.radio' },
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
    { id: WeaponID.CRYO_CANNON, key: 'weapons.cryo_cannon', fallbackName: 'Cryo Cannon', color: '#38bdf8' },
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
            isPixel: m.id === FamilyMemberID.PIXEL,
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

    const pois: ModelEntry[] = Object.values(POIS).map((p) => ({
        id: `poi_${p.id}`,
        category: 'pois',
        name: t(p.displayNameKey),
        subtitle: `${t('ui.sector')} ${p.sector} • ${p.cameraProfile.preset === 2 ? 'TOWER' : (p.cameraProfile.preset === 1 ? 'LARGE' : 'FACADE')}`,
        accentColor: '#eab308',
        meta: [`S${p.sector}`, `R:${p.cameraProfile.orbitRadius}m`],
        sector: p.sector,
        poiHeroYaw: p.cameraProfile.heroYaw,
        build: () => buildPoiPreviewModel(p.type)
    } as any));

    const collectibles: ModelEntry[] = Object.values(COLLECTIBLES).map((c) => {
        const nameKey = DataResolver.getCollectibleName(c.id);
        const label = t(nameKey);
        return {
            id: `collectible_${c.id}`,
            category: 'collectibles',
            name: label && label !== nameKey ? label : String(c.modelType),
            subtitle: `${t('ui.sector')} ${c.sector} • ${String(c.modelType).toUpperCase()}`,
            accentColor: '#38bdf8',
            meta: [`S${c.sector}`, String(c.modelType)],
            sector: c.sector,
            build: () => {
                const mesh = ModelFactory.createCollectible(String(c.modelType));
                const glow = mesh.getObjectByName('collectibleGlow');
                if (glow && glow.parent) glow.parent.remove(glow);
                return mesh;
            }
        };
    });

    const wildlife: ModelEntry[] = WILDLIFE_SPECS.map((spec) => ({
        id: `wildlife_${spec.key}`,
        category: 'wildlife' as ModelCategory,
        wildlifeSpecies: spec.id,
        name: t(`wildlife.${spec.key}` as any) || spec.key.toUpperCase(),
        subtitle: `HP ${spec.maxHp} • ${spec.isFishYield ? t('wildlife.fish') : t('wildlife.meat_label')} x${spec.meatYield}`,
        accentColor: '#34d399',
        meta: [`HP ${spec.maxHp}`, `${spec.fleeSpeed} m/s`],
        build: () => createWildlifeModel(spec.id, 0)
    }));

    const vehicles: ModelEntry[] = Object.values(VEHICLES).map((v) => ({
        id: `vehicle_${v.type}`,
        category: 'vehicles' as ModelCategory,
        vehicleId: v.type,
        name: t(v.displayName as any) || v.displayName,
        subtitle: `${v.maxSpeed} km/h • ${v.mass} kg`,
        accentColor: '#38bdf8',
        meta: [`${v.maxSpeed} km/h`, `${v.size.z.toFixed(1)}m`],
        build: () => {
            if (v.type === VehicleID.BOAT) {
                const boat = VehicleGenerator.createBoat();
                const g = new THREE.Group();
                g.add(boat);
                g.userData.vehicleDef = v;
                return g;
            }
            const veh = VehicleGenerator.createVehicle(v.type, undefined, false);
            veh.userData.vehicleDef = v;
            return veh;
        }
    }));

    return { characters, zombies, bosses, weapons, vehicles, pois, collectibles, wildlife };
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
    const [selectedSector, setSelectedSector] = useState<number>(0);
    const [selectedIndex, setSelectedIndex] = useState<number>(0);
    const [autoRotate, setAutoRotate] = useState<boolean>(true);
    const [animateModel, setAnimateModel] = useState<boolean>(true);
    const [wireframe, setWireframe] = useState<boolean>(false);

    // Character states
    const [charAnimMode, setCharAnimMode] = useState<CharAnimMode>('idle');
    const [equippedWeapon, setEquippedWeapon] = useState<HoldableID>(WeaponID.NONE);
    const [charStatusFlags, setCharStatusFlags] = useState<number>(0);

    // Zombie & Boss states
    const [zombieGender, setZombieGender] = useState<ZombieGender>('male');
    const [zombieTexture, setZombieTexture] = useState<ZombieTexturePreset>(0);
    const [enemyMoveMode, setEnemyMoveMode] = useState<EnemyMoveMode>('idle');
    const [enemyDebuffFlags, setEnemyDebuffFlags] = useState<number>(0);

    // Death state (shared across Characters, Zombies, Bosses)
    const [deathMode, setDeathMode] = useState<StudioDeathMode>('alive');

    // Weapon studio states
    const [weaponAutoFire, setWeaponAutoFire] = useState<boolean>(false);
    const [weaponOverheat, setWeaponOverheat] = useState<boolean>(false);

    // Wildlife animation states (1:1 SSoT with gameplay WildlifeAnimator)
    const [wildlifeAnimMode, setWildlifeAnimMode] = useState<WildlifeAnimMode>('graze');
    const wildlifeAnimModeRef = useRef<WildlifeAnimMode>('graze');
    const wildlifePhaseRef = useRef<number>(0);

    const [geoStats, setGeoStats] = useState<{ meshes: number; triangles: number }>({ meshes: 0, triangles: 0 });

    const mountRef = useRef<HTMLDivElement>(null);
    const controlsRef = useRef<OrbitControls | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const stageGroupRef = useRef<THREE.Group | null>(null);
    const studioSceneRef = useRef<THREE.Scene | null>(null);
    const studioFxCtxRef = useRef<{
        scene: THREE.Scene;
        spawnParticle: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: any, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void;
        spawnDecal: (x: number, z: number, scale: number, mat?: any, type?: FXDecalType) => void;
        clear: () => void;
        hasActiveFX: () => boolean;
        setTargetRing: (visible: boolean, radius?: number, colorHex?: number, pulse?: number) => void;
        systems: { wind: null };
    } | null>(null);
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
    const charStatusFlagsRef = useRef<number>(0);
    const enemyMoveModeRef = useRef(enemyMoveMode);
    const enemyDebuffFlagsRef = useRef<number>(0);
    const deathModeRef = useRef<StudioDeathMode>('alive');
    const deathStartTimeRef = useRef<number>(0);
    const deathFxTimerRef = useRef<number>(0);
    const pendingAnimTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const weaponReloadSoundTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const cancelPendingAnim = useCallback(() => {
        if (pendingAnimTimerRef.current !== null) {
            clearTimeout(pendingAnimTimerRef.current);
            pendingAnimTimerRef.current = null;
        }
        if (weaponReloadSoundTimerRef.current !== null) {
            clearTimeout(weaponReloadSoundTimerRef.current);
            weaponReloadSoundTimerRef.current = null;
        }
    }, []);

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
    const [pixelAnimMode, setPixelAnimMode] = useState<PixelAnimMode>('stand');
    const pixelAnimModeRef = useRef<PixelAnimMode>('stand');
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

    useEffect(() => {
        return () => cancelPendingAnim();
    }, [cancelPendingAnim]);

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

    const isSectorFiltered = category === 'pois' || category === 'collectibles';

    const availableSectors = useMemo(() => {
        if (!isSectorFiltered) return [];
        const set = new Set<number>();
        const list = catalog[category];
        for (let i = 0; i < list.length; i++) {
            if (list[i].sector !== undefined) set.add(list[i].sector!);
        }
        return Array.from(set).sort((a, b) => a - b);
    }, [catalog, category, isSectorFiltered]);

    const items = useMemo(() => {
        const list = catalog[category];
        if (!isSectorFiltered) return list;
        const activeSec = availableSectors.includes(selectedSector) ? selectedSector : (availableSectors[0] ?? 0);
        return list.filter((entry) => entry.sector === activeSec);
    }, [catalog, category, isSectorFiltered, availableSectors, selectedSector]);

    const currentItem = items[Math.min(selectedIndex, Math.max(0, items.length - 1))] || items[0];

    // Sync default wildlife animation & reset vehicle studio controls when switching models
    const [vehicleStarted, setVehicleStarted] = useState(false);
    const [vehicleGas, setVehicleGas] = useState(false);
    const [vehicleBrake, setVehicleBrake] = useState(false);
    const [vehicleSeated, setVehicleSeated] = useState(false);
    const vehicleStartedRef = useRef(false);
    const vehicleGasRef = useRef(false);
    const vehicleBrakeRef = useRef(false);
    const vehicleSeatedRef = useRef(false);
    const vehicleHornFlashRef = useRef(0);
    const vehicleExhaustTimerRef = useRef(0);
    const vehiclePassengersGroupRef = useRef<THREE.Group | null>(null);

    const toggleVehicleStart = useCallback(() => {
        UISounds.playClick();
        setVehicleStarted((prev) => {
            const next = !prev;
            vehicleStartedRef.current = next;
            if (!next) {
                setVehicleGas(false);
                vehicleGasRef.current = false;
            } else {
                const vid = currentItem?.vehicleId;
                const def = vid !== undefined ? VEHICLES[vid] : undefined;
                if (def) VehicleSounds.playEnter(def.category);
            }
            return next;
        });
    }, [currentItem?.vehicleId]);

    const toggleVehicleGas = useCallback(() => {
        UISounds.playClick();
        setVehicleGas((prev) => {
            const next = !prev;
            vehicleGasRef.current = next;
            if (next) {
                setVehicleStarted(true);
                vehicleStartedRef.current = true;
                setVehicleBrake(false);
                vehicleBrakeRef.current = false;
            }
            return next;
        });
    }, []);

    const toggleVehicleBrake = useCallback(() => {
        UISounds.playClick();
        setVehicleBrake((prev) => {
            const next = !prev;
            vehicleBrakeRef.current = next;
            if (next) {
                setVehicleGas(false);
                vehicleGasRef.current = false;
            }
            return next;
        });
    }, []);

    const triggerVehicleHorn = useCallback(() => {
        vehicleHornFlashRef.current = 0.45;
        const vid = currentItem?.vehicleId;
        const def = vid !== undefined ? VEHICLES[vid] : undefined;
        try {
            const ctx = (audioEngine as any).audioContext as AudioContext | undefined;
            if (ctx && ctx.state === 'running') {
                const now = ctx.currentTime;
                const isHeavy = def && (def.category === VehicleCategory.TRUCK || def.category === VehicleCategory.BOAT || def.category === VehicleCategory.AGRICULTURAL);
                const freqs = isHeavy ? [145, 182] : [415, 520];
                const dur = isHeavy ? 0.55 : 0.34;
                for (const f of freqs) {
                    const osc = ctx.createOscillator();
                    const g = ctx.createGain();
                    osc.type = isHeavy ? 'sawtooth' : 'triangle';
                    osc.frequency.setValueAtTime(f, now);
                    g.gain.setValueAtTime(0.001, now);
                    g.gain.linearRampToValueAtTime(0.12, now + 0.02);
                    g.gain.setValueAtTime(0.12, now + dur - 0.06);
                    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
                    osc.connect(g);
                    g.connect((audioEngine as any).sfxUserGain || ctx.destination);
                    osc.start(now);
                    osc.stop(now + dur + 0.02);
                }
            }
        } catch {
            // Audio context not ready
        }
    }, [currentItem?.vehicleId]);

    const rebuildVehiclePassengers = useCallback((show: boolean) => {
        const model = activeModelRef.current;
        if (vehiclePassengersGroupRef.current) {
            vehiclePassengersGroupRef.current.parent?.remove(vehiclePassengersGroupRef.current);
            vehiclePassengersGroupRef.current = null;
        }
        if (!show || !model || activeEntryRef.current?.category !== 'vehicles') return;
        const vid = activeEntryRef.current.vehicleId;
        const def = vid !== undefined ? VEHICLES[vid] : undefined;
        if (!def) return;

        const grp = new THREE.Group();
        grp.name = 'mv_vehicle_passengers';
        const dX = def.seatOffset?.x ?? 0.6;
        const dY = def.seatOffset?.y ?? 1.2;
        const dZ = def.seatOffset?.z ?? -0.5;

        // Driver: Robert
        const robert = ModelFactory.createPlayer();
        const laser = robert.getObjectByName('laserSight');
        if (laser && laser.parent) laser.parent.remove(laser);
        robert.position.set(dX, dY, dZ);
        grp.add(robert);

        // All family members seated using the exact FamilySystem seat offsets (i = 0..4)
        const famList = Object.values(FAMILY_MEMBERS);
        for (let i = 0; i < famList.length; i++) {
            const fmData = famList[i];
            if (!fmData) continue;
            const fmMesh = ModelFactory.createFamilyMember(fmData);
            let pX = 0, pY = dY, pZ = dZ;
            switch (i) {
                case 0: pX = -dX; pY = dY; pZ = dZ; break;
                case 1: pX = dX; pY = dY; pZ = dZ - 1.2; break;
                case 2: pX = 0; pY = dY; pZ = dZ - 1.2; break;
                case 3: pX = -dX; pY = dY; pZ = dZ - 1.2; break;
                case 4: pX = dX * 0.8; pY = dY + 0.1; pZ = dZ - 2.2; break;
                default: pX = -dX * 0.8; pY = dY + 0.1; pZ = dZ - 2.2; break;
            }
            fmMesh.position.set(pX, pY, pZ);
            grp.add(fmMesh);
        }

        model.add(grp);
        vehiclePassengersGroupRef.current = grp;
    }, []);

    const toggleVehicleSeated = useCallback(() => {
        UISounds.playClick();
        setVehicleSeated((prev) => {
            const next = !prev;
            vehicleSeatedRef.current = next;
            rebuildVehiclePassengers(next);
            return next;
        });
    }, [rebuildVehiclePassengers]);

    // Sync default wildlife animation & reset vehicle toggles whenever switching models
    useEffect(() => {
        if (currentItem?.category === 'wildlife' && currentItem.wildlifeSpecies !== undefined) {
            const def = getDefaultWildlifeAnim(currentItem.wildlifeSpecies);
            setWildlifeAnimMode(def);
            wildlifeAnimModeRef.current = def;
            wildlifePhaseRef.current = 0;
        }
        if (currentItem?.category !== 'vehicles') {
            setVehicleStarted(false); vehicleStartedRef.current = false;
            setVehicleGas(false); vehicleGasRef.current = false;
            setVehicleBrake(false); vehicleBrakeRef.current = false;
            setVehicleSeated(false); vehicleSeatedRef.current = false;
        }
    }, [currentItem?.id]);

    // Reset stage: clear all old decals/particles/FX & freshly spawn the model in neutral idle pose
    const resetStageAndSpawnModel = useCallback(() => {
        cancelPendingAnim();
        audioEngine.stopAllGameplayLoops(0.08);
        studioFxCtxRef.current?.clear();

        deathModeRef.current = 'alive';
        deathFxTimerRef.current = 0;
        activeAttackRef.current = null;
        charAnimModeRef.current = 'idle';
        enemyMoveModeRef.current = 'idle';
        charStatusFlagsRef.current = 0;
        setCharStatusFlags(0);
        enemyDebuffFlagsRef.current = 0;
        setEnemyDebuffFlags(0);
        PerkFX.reset();
        EnemyStatusFX.resetAudioTimers();
        weaponAutoFireRef.current = false;
        weaponOverheatRef.current = false;
        weaponReloadTimerRef.current = 0;
        weaponRecoilRef.current = 0;
        weaponFireCooldownRef.current = 0;
        weaponHeatLevelRef.current = 0;
        weaponSpinSpeedRef.current = 0;

        const model = activeModelRef.current;
        const entry = activeEntryRef.current;
        if (!model) return;

        EnemyStatusFX.clearBossTint(model, false);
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
    }, [cancelPendingAnim, restoreModelColors]);

    // Check if the stage has old decals/FX or a non-fresh model state that needs cleanup before playing
    const stageNeedsCleanup = useCallback((): boolean => {
        const model = activeModelRef.current;
        if (!model || !model.visible) return true;
        if (deathModeRef.current !== 'alive') return true;
        if (activeAttackRef.current !== null) return true;
        if (origMatColorsRef.current.size > 0) return true;
        if (weaponReloadTimerRef.current > 0 || weaponAutoFireRef.current || weaponOverheatRef.current) return true;
        if (studioFxCtxRef.current?.hasActiveFX()) return true;
        return false;
    }, []);

    // Smart studio staging: if model is already cleanly spawned -> run immediately (0ms);
    // if stage needs cleanup -> clear old decals/objects + spawn fresh model -> wait 250ms -> run!
    const scheduleStageAnimation = useCallback((action: () => void, cleanupDelayMs = 250) => {
        const needsCleanup = stageNeedsCleanup();
        if (!needsCleanup) {
            cancelPendingAnim();
            action();
            return;
        }
        resetStageAndSpawnModel();
        pendingAnimTimerRef.current = setTimeout(() => {
            pendingAnimTimerRef.current = null;
            action();
        }, cleanupDelayMs);
    }, [stageNeedsCleanup, cancelPendingAnim, resetStageAndSpawnModel]);

    // Toggle a Character Buff or Debuff (1:1 SSoT PerkFX visuals + audio, instant toggle while alive!)
    const toggleCharStatus = useCallback((statusId: StatusEffectID, flag: number) => {
        UISounds.playClick();
        if (deathModeRef.current !== 'alive') {
            setDeathMode('alive');
            resetStageAndSpawnModel();
        }
        const wasOn = (charStatusFlagsRef.current & flag) !== 0;
        const nextFlags = wasOn
            ? (charStatusFlagsRef.current & ~flag)
            : (charStatusFlagsRef.current | flag);
        charStatusFlagsRef.current = nextFlags;
        setCharStatusFlags(nextFlags);
        if (!wasOn) {
            PerkFX.playStatusActivationAudio(statusId);
        }
    }, [resetStageAndSpawnModel]);

    // Toggle a Zombie or Boss Debuff (1:1 SSoT EnemyStatusFX visuals + audio, instant toggle while alive!)
    const toggleEnemyDebuff = useCallback((flag: number) => {
        UISounds.playClick();
        if (deathModeRef.current !== 'alive') {
            setDeathMode('alive');
            resetStageAndSpawnModel();
        }
        const wasOn = (enemyDebuffFlagsRef.current & flag) !== 0;
        const nextFlags = wasOn
            ? (enemyDebuffFlagsRef.current & ~flag)
            : (enemyDebuffFlagsRef.current | flag);
        enemyDebuffFlagsRef.current = nextFlags;
        setEnemyDebuffFlags(nextFlags);
        if (!wasOn) {
            EnemyStatusFX.playDebuffAudio(flag);
        }
    }, [resetStageAndSpawnModel]);

    // Trigger Character Movement Mode
    const triggerCharMoveMode = useCallback((mode: CharAnimMode) => {
        UISounds.playClick();
        setDeathMode('alive');
        setCharAnimMode(mode);
        if (mode === 'idle') {
            resetStageAndSpawnModel();
            return;
        }
        scheduleStageAnimation(() => {
            charAnimModeRef.current = mode;
        });
    }, [resetStageAndSpawnModel, scheduleStageAnimation]);

    // Trigger Zombie / Boss Movement Mode
    const triggerEnemyMoveMode = useCallback((mode: EnemyMoveMode) => {
        UISounds.playClick();
        setDeathMode('alive');
        setEnemyMoveMode(mode);
        if (mode === 'idle') {
            resetStageAndSpawnModel();
            return;
        }
        scheduleStageAnimation(() => {
            enemyMoveModeRef.current = mode;
        });
    }, [resetStageAndSpawnModel, scheduleStageAnimation]);

    // Trigger Death Mode with immediate clear + model spawn, then gameplay-authentic FX 1s later!
    const triggerDeathMode = useCallback((nextDeath: StudioDeathMode) => {
        UISounds.playClick();
        setDeathMode(nextDeath);

        if (nextDeath === 'alive') {
            resetStageAndSpawnModel();
            return;
        }

        scheduleStageAnimation(() => {
            const fx = studioFxCtxRef.current;
            const model = activeModelRef.current;
            const entry = activeEntryRef.current;
            if (!model) return;

            deathModeRef.current = nextDeath;
            deathStartTimeRef.current = performance.now();
            deathFxTimerRef.current = 0;

            if (!fx) return;
            const isBoss = entry?.category === 'bosses';
            const isBloater = entry?.zombieType === EnemyType.BLOATER;
            const h = isBoss ? 2.2 : 1.1;
            const s = isBoss ? 1.8 : 1.0;
            const weightKg = entry?.bodyWeightKg ?? (isBoss ? 280 : 75);

            if (nextDeath === 'shot') {
                fx.spawnParticle(0, h, 0, FXParticleType.BLOOD_SPLATTER, 12);
                fx.spawnDecal(0, 0, 1.6 * s, MATERIALS.bloodDecal, FXDecalType.BLOOD);
                if (entry?.category === 'characters') VoiceSounds.playDeathScream();
                else audioEngine.playSound(SoundID.ZOMBIE_DEATH_SHOT, 0.72);
            } else if (nextDeath === 'gibbed') {
                // Exact 1:1 gameplay EnemyManager.spawnGoreBurst!
                fx.spawnDecal(0, 0, isBoss ? 5.0 : 2.5, MATERIALS.bloodDecal, FXDecalType.SPLATTER);
                EnemyManager.spawnGoreBurst(0, 0, 0, weightKg, s, false, isBloater, isBoss, DamageID.REVOLVER, fx);
                GamePlaySounds.playGoreExplode();
                model.visible = false;
            } else if (nextDeath === 'exploded') {
                // Exact 1:1 gameplay WeaponFX.createGrenadeImpact + EnemyManager.spawnGoreBurst!
                WeaponFX.createGrenadeImpact(new THREE.Vector3(0, 0.2, 0), 3.6 * s, false, fx);
                fx.spawnDecal(0, 0, isBoss ? 6.0 : 3.2, MATERIALS.bloodDecal, FXDecalType.SPLATTER);
                EnemyManager.spawnGoreBurst(0, 0, 0, weightKg, s, true, isBloater, isBoss, DamageID.EXPLOSION, fx);
                audioEngine.playSound(SoundID.EXPLOSION, 0.85);
                GamePlaySounds.playGoreExplode();
                model.visible = false;
            } else if (nextDeath === 'burned') {
                for (let i = 0; i < 6; i++) {
                    fx.spawnParticle((Math.random() - 0.5) * 0.7 * s, 0.3 + Math.random() * h, (Math.random() - 0.5) * 0.7 * s, FXParticleType.ENEMY_EFFECT_FLAME, 1);
                }
                audioEngine.playSound(SoundID.ZOMBIE_DEATH_BURN, 0.78);
            } else if (nextDeath === 'electrocuted') {
                fx.spawnParticle(0, h, 0, FXParticleType.ELECTRIC_FLASH, 3, undefined, undefined, 0x77ffff, 0.9);
                fx.spawnParticle(0, h, 0, FXParticleType.SPARK, 6, undefined, undefined, 0x55eeff, 0.9);
                audioEngine.playSound(SoundID.ZOMBIE_DEATH_ELECTROCUTED, 0.80);
            } else if (nextDeath === 'drowned') {
                fx.spawnParticle(0, 0.2, 0, FXParticleType.SPLASH, 10);
                audioEngine.playSound(SoundID.ZOMBIE_DEATH_DROWN, 0.72);
            } else if (nextDeath === 'frozen') {
                EnemyAttackHandler.spawnFreezeJumpLanding(fx.scene, 0, 0, 0, 2.8, fx.spawnParticle);
                audioEngine.playSound(SoundID.ICE_SHATTER_ERUPT, 0.82);
            }
        });
    }, [resetStageAndSpawnModel, scheduleStageAnimation]);

    // Trigger a specific Zombie or Boss Attack (clear -> spawn -> 1s -> execute)!
    const triggerEnemyAttack = useCallback((att: AttackDefinition) => {
        UISounds.playClick();
        setDeathMode('alive');
        scheduleStageAnimation(() => {
            if (att.type === EnemyAttackType.ELECTRIC_BEAM) {
                audioEngine.playSound(SoundID.BOSS_ELECTRIC_CHARGE, 0.65);
            } else if (att.type === EnemyAttackType.EXPLODE) {
                audioEngine.playSound(SoundID.ZOMBIE_GROWL_BLOATER, 0.72);
            } else if (att.type === EnemyAttackType.FREEZE_JUMP) {
                audioEngine.playSound(SoundID.DODGE, 0.65, 0.65);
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
        });
    }, [scheduleStageAnimation]);

    // Trigger single Weapon Fire via 1:1 gameplay WeaponFX + authentic WeaponSounds (clear -> spawn -> 1s -> fire)!
    const triggerWeaponFire = useCallback(() => {
        UISounds.playClick();
        setDeathMode('alive');
        setWeaponAutoFire(false);
        setWeaponOverheat(false);

        scheduleStageAnimation(() => {
            const fx = studioFxCtxRef.current;
            const model = activeModelRef.current;
            const entry = activeEntryRef.current;
            if (!fx || !model || !entry) return;

            const wid = entry.category === 'weapons' ? entry.weaponId : (entry.isPlayerCharacter ? equippedWeaponRef.current : WeaponID.NONE);
            if (!wid || wid === WeaponID.NONE) return;

            weaponRecoilRef.current = 1.0;
            weaponSpinSpeedRef.current = Math.min(28, weaponSpinSpeedRef.current + 14);
            weaponHeatLevelRef.current = Math.min(1.0, weaponHeatLevelRef.current + 0.14);
            charLastShotTimeRef.current = performance.now();

            if (wid === WeaponID.FLAMETHROWER) {
                WeaponSounds.playFlamethrowerIgnite();
            } else if (wid === WeaponID.CRYO_CANNON) {
                WeaponSounds.playCryoIgnite();
            } else if (wid === WeaponID.ARC_CANNON) {
                audioEngine.playSound(SoundID.ARC_CHAIN_ZAP, 0.72);
            } else if (wid === WeaponID.GRENADE) {
                WeaponSounds.playThrow();
                audioEngine.playSound(SoundID.EXPLOSION, 0.82);
            } else if (wid === WeaponID.MOLOTOV) {
                WeaponSounds.playThrow();
                audioEngine.playSound(SoundID.MOLOTOV_IMPACT, 0.85);
            } else if (wid === WeaponID.FLASHBANG) {
                WeaponSounds.playThrow();
                audioEngine.playSound(SoundID.FLASHBANG_IMPACT, 0.85);
            } else {
                WeaponSounds.playShot(wid as WeaponID);
            }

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

            WeaponFX.triggerWeaponPreview(fx.scene, wid, muzzleWorld, dirWorld, fx);
        });
    }, [scheduleStageAnimation]);

    const triggerWeaponReload = useCallback(() => {
        UISounds.playClick();
        setWeaponAutoFire(false);
        setWeaponOverheat(false);
        scheduleStageAnimation(() => {
            WeaponSounds.playMagOut();
            weaponReloadTimerRef.current = 1.1;
            weaponHeatLevelRef.current = Math.max(0, weaponHeatLevelRef.current - 0.5);
            weaponReloadSoundTimerRef.current = setTimeout(() => {
                weaponReloadSoundTimerRef.current = null;
                WeaponSounds.playMagIn();
            }, 420);
        });
    }, [scheduleStageAnimation]);

    const toggleWeaponAutoFire = useCallback(() => {
        UISounds.playClick();
        const next = !weaponAutoFire;
        setWeaponAutoFire(next);
        setWeaponOverheat(false);
        if (!next) {
            cancelPendingAnim();
            weaponAutoFireRef.current = false;
            return;
        }
        scheduleStageAnimation(() => {
            weaponAutoFireRef.current = true;
        });
    }, [weaponAutoFire, cancelPendingAnim, scheduleStageAnimation]);

    const toggleWeaponOverheat = useCallback(() => {
        UISounds.playClick();
        const next = !weaponOverheat;
        setWeaponOverheat(next);
        setWeaponAutoFire(false);
        if (!next) {
            cancelPendingAnim();
            weaponOverheatRef.current = false;
            return;
        }
        scheduleStageAnimation(() => {
            weaponOverheatRef.current = true;
        });
    }, [weaponOverheat, cancelPendingAnim, scheduleStageAnimation]);

    const handleCategoryChange = useCallback((next: ModelCategory) => {
        UISounds.playClick();
        cancelPendingAnim();
        audioEngine.stopAllGameplayLoops(0.1);
        setCategory(next);
        setSelectedSector(0);
        setSelectedIndex(0);
        setDeathMode('alive');
        deathModeRef.current = 'alive';
        setCharAnimMode('idle');
        charAnimModeRef.current = 'idle';
        setCharStatusFlags(0);
        charStatusFlagsRef.current = 0;
        setEnemyMoveMode('idle');
        enemyMoveModeRef.current = 'idle';
        setEnemyDebuffFlags(0);
        enemyDebuffFlagsRef.current = 0;
        PerkFX.reset();
        EnemyStatusFX.resetAudioTimers();
        activeAttackRef.current = null;
        setWeaponAutoFire(false);
        weaponAutoFireRef.current = false;
        setWeaponOverheat(false);
        weaponOverheatRef.current = false;
        studioFxCtxRef.current?.clear();
    }, [cancelPendingAnim]);

    const resetModelPlaybackState = useCallback(() => {
        setDeathMode('alive');
        deathModeRef.current = 'alive';
        setCharAnimMode('idle');
        charAnimModeRef.current = 'idle';
        setCharStatusFlags(0);
        charStatusFlagsRef.current = 0;
        setEnemyMoveMode('idle');
        enemyMoveModeRef.current = 'idle';
        setEnemyDebuffFlags(0);
        enemyDebuffFlagsRef.current = 0;
        PerkFX.reset();
        EnemyStatusFX.resetAudioTimers();
        activeAttackRef.current = null;
        setWeaponAutoFire(false);
        weaponAutoFireRef.current = false;
        setWeaponOverheat(false);
        weaponOverheatRef.current = false;
        studioFxCtxRef.current?.clear();
    }, []);

    const handleSectorChange = useCallback((sector: number) => {
        UISounds.playClick();
        cancelPendingAnim();
        audioEngine.stopAllGameplayLoops(0.1);
        setSelectedSector(sector);
        setSelectedIndex(0);
        resetModelPlaybackState();
    }, [cancelPendingAnim, resetModelPlaybackState]);

    const handlePrev = useCallback(() => {
        UISounds.playClick();
        cancelPendingAnim();
        audioEngine.stopAllGameplayLoops(0.1);
        if (isSectorFiltered && availableSectors.length > 0 && selectedIndex <= 0) {
            const curSecPos = Math.max(0, availableSectors.indexOf(selectedSector));
            const prevSec = availableSectors[(curSecPos - 1 + availableSectors.length) % availableSectors.length];
            const prevItems = catalog[category].filter((e) => e.sector === prevSec);
            setSelectedSector(prevSec);
            setSelectedIndex(Math.max(0, prevItems.length - 1));
        } else {
            setSelectedIndex((prev) => (prev - 1 + items.length) % Math.max(1, items.length));
        }
        resetModelPlaybackState();
    }, [isSectorFiltered, availableSectors, selectedSector, selectedIndex, catalog, category, items.length, cancelPendingAnim, resetModelPlaybackState]);

    const handleNext = useCallback(() => {
        UISounds.playClick();
        cancelPendingAnim();
        audioEngine.stopAllGameplayLoops(0.1);
        if (isSectorFiltered && availableSectors.length > 0 && selectedIndex >= items.length - 1) {
            const curSecPos = Math.max(0, availableSectors.indexOf(selectedSector));
            const nextSec = availableSectors[(curSecPos + 1) % availableSectors.length];
            setSelectedSector(nextSec);
            setSelectedIndex(0);
        } else {
            setSelectedIndex((prev) => (prev + 1) % Math.max(1, items.length));
        }
        resetModelPlaybackState();
    }, [isSectorFiltered, availableSectors, selectedSector, selectedIndex, items.length, cancelPendingAnim, resetModelPlaybackState]);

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
        audioEngine.stopAllGameplayLoops(0.1);
        onClose();
    }, [onClose]);

    // Keyboard shortcuts: Left/Right to switch models, Escape to close (capture phase so InputManager doesn't intercept Escape)
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
                handleClose();
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                handlePrev();
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                handleNext();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [handleClose, handlePrev, handleNext]);

    // 1. Initialize Three.js Studio Scene once
    useEffect(() => {
        const container = mountRef.current;
        if (!container) return;

        const width = container.clientWidth || window.innerWidth;
        const height = container.clientHeight || window.innerHeight;

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x070b12);
        scene.fog = new THREE.FogExp2(0x070b12, 0.0025);

        const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 600);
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
        controls.minDistance = 0.25;
        controls.maxDistance = 240;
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
        studioSceneRef.current = scene;

        // Ground target ring (same GEOMETRY.enemyRingFill / enemyRingBorder as live gameplay!)
        const targetRingGroup = new THREE.Group();
        targetRingGroup.visible = false;
        const targetRingFillMat = new THREE.MeshBasicMaterial({
            color: 0x44ccff, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false
        });
        const targetRingFill = new THREE.Mesh(GEOMETRY.enemyRingFill, targetRingFillMat);
        targetRingFill.rotation.x = -Math.PI * 0.5;
        targetRingFill.position.y = 0.03;
        const targetRingBorderMat = new THREE.MeshBasicMaterial({
            color: 0xaaf4ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
        });
        const targetRingBorder = new THREE.Mesh(GEOMETRY.enemyRingBorder, targetRingBorderMat);
        targetRingBorder.rotation.x = -Math.PI * 0.5;
        targetRingBorder.position.y = 0.04;
        targetRingGroup.add(targetRingFill, targetRingBorder);
        scene.add(targetRingGroup);

        // --- 1:1 SHARED GAMEPLAY FX SYSTEMS (FXSystem + WeaponFX + ParticleSystem + ProjectileRenderer + SLOWED 3D Stars) ---
        const prevWindX = TREE_WIND_UNIFORMS.uWind.value.x;
        const prevWindY = TREE_WIND_UNIFORMS.uWind.value.y;

        const studioParticles: ParticleState[] = [];
        const studioDecals: THREE.Mesh[] = [];
        const particleSystem = new ParticleSystem();
        const particleRenderer = new ParticleRenderer(scene);
        const projectileRenderer = new ProjectileRenderer(scene);

        // 1:1 shared 3D orbiting yellow stars mesh for SLOWED zombies & bosses
        const studioSlowStarGeo = createSlowStarGeometry();
        const studioSlowStarMat = new THREE.MeshBasicMaterial({ color: 0xffdd22, side: THREE.DoubleSide });
        const studioSlowStarsMesh = new THREE.InstancedMesh(studioSlowStarGeo, studioSlowStarMat, 3);
        studioSlowStarsMesh.frustumCulled = false;
        studioSlowStarsMesh.count = 0;
        studioSlowStarsMesh.visible = false;
        scene.add(studioSlowStarsMesh);

        FXSystem.clearActive(studioParticles, studioDecals);
        FXSystem.preload(scene);
        WeaponFX.reAttach(scene);
        WeaponFX.clear();
        clearParticles();
        ProjectileSystem.clear();
        EnemyAttackHandler.clearWorldFX();

        const spawnStudioParticle = (
            x: number, y: number, z: number,
            type: FXParticleType, count: number,
            mesh?: any, vel?: THREE.Vector3, color?: number,
            scale?: number, life?: number, weight?: number
        ) => {
            FXSystem.spawnParticle(scene, studioParticles, x, y, z, type, count, mesh, vel, color, scale, life, weight);
        };
        const spawnStudioDecal = (x: number, z: number, scale: number, mat?: any, type?: FXDecalType) => {
            FXSystem.spawnDecal(scene, studioDecals, x, z, scale, mat, type);
        };
        const setTargetRing = (visible: boolean, radius = 3.8, colorHex = 0x55ddff, pulse = 0.5) => {
            targetRingGroup.visible = visible;
            if (!visible) return;
            targetRingGroup.scale.setScalar(radius);
            targetRingFillMat.color.setHex(colorHex);
            targetRingFillMat.opacity = 0.16 + pulse * 0.16;
            targetRingBorderMat.color.setHex(pulse > 0.5 ? 0xffffff : colorHex);
            targetRingBorderMat.opacity = 0.65 + pulse * 0.35;
        };
        const clearStudioFX = () => {
            FXSystem.clearActive(studioParticles, studioDecals);
            clearParticles();
            ProjectileSystem.clear();
            projectileRenderer.clear();
            WeaponFX.clear();
            EnemyAttackHandler.clearWorldFX();
            targetRingGroup.visible = false;
        };

        const hasActiveStudioFX = () => (
            studioParticles.length > 0 ||
            studioDecals.length > 0 ||
            FXSystem.hasActiveInstancedVisuals() ||
            ProjectilePoolState.activeCount > 0 ||
            targetRingGroup.visible
        );

        const studioFxCtx = {
            scene,
            spawnParticle: spawnStudioParticle,
            spawnDecal: spawnStudioDecal,
            clear: clearStudioFX,
            hasActiveFX: hasActiveStudioFX,
            setTargetRing,
            systems: { wind: null },
        };
        studioFxCtxRef.current = studioFxCtx;

        // Zero-GC scratch structs for shared gameplay animators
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
            isFiring: false,
            isReloading: false,
            reloadProgress: 0,
            lastShotTime: 0,
            baseScale: 1,
            baseY: 0,
            nodes: undefined,
        };

        const bossAnimScratch: BossAnimState = {
            mode: 'idle',
            attackType: EnemyAttackType.HIT,
            attackProgress: 0,
            walkPhase: 0,
            seed: 0,
            baseY: 0,
            driveRootTransform: true,
        };

        const deathPoseScratch: EnemyDeathPoseParams = {
            mesh: null as any,
            deathState: EnemyDeathState.ALIVE,
            ageMs: 0,
            deathStartMs: 0,
            renderTimeMs: 0,
            delta: 0.016,
            seed: 0,
            baseY: 0,
            floorY: 0,
            waterLevelY: 0.48,
            scale: 1,
            isBoss: false,
            fallForward: true,
            headingYaw: 0,
            rig: null,
            scene,
            spawnParticle: spawnStudioParticle,
            externalBallistics: false,
            anchorX: 0,
            anchorZ: 0,
        };

        const mapStudioDeathToEnemyState = (m: StudioDeathMode): EnemyDeathState => {
            if (m === 'burned') return EnemyDeathState.BURNED;
            if (m === 'electrocuted') return EnemyDeathState.ELECTROCUTED;
            if (m === 'drowned') return EnemyDeathState.DROWNED;
            if (m === 'gibbed') return EnemyDeathState.GIBBED;
            if (m === 'exploded') return EnemyDeathState.EXPLODED;
            return EnemyDeathState.SHOT;
        };

        let rafId = 0;
        let lastTime = performance.now();
        let zombieWalkPhase = 0;
        const _tmpFwd = new THREE.Vector3(0, 0, 1);
        const _lShPos = new THREE.Vector3();
        const _rShPos = new THREE.Vector3();
        const _lHandPos = new THREE.Vector3();
        const _rHandPos = new THREE.Vector3();
        const _boltStart = new THREE.Vector3();
        const _boltEnd = new THREE.Vector3();
        const _fxBox = new THREE.Box3();
        const _muzzleWorld = new THREE.Vector3();
        const _dirWorld = new THREE.Vector3();
        const _zTintColor = new THREE.Color(0xffffff);
        const _studioPerkPos = new THREE.Vector3();
        const _studioPerkCtx: PerkFXContext = {
            scene,
            playerPos: _studioPerkPos,
            playerRotY: 0,
            flags: 0,
            isMoving: false,
            isWading: false,
            particlesList: studioParticles,
            decalList: studioDecals,
            allowDynamicLights: false,
        };
        const _studioEnemyFxCtx: EnemyStatusFXContext = {
            scene,
            x: 0,
            feetY: 0,
            z: 0,
            height: 2.2,
            scale: 1,
            isBoss: false,
            flags: 0,
            spawnParticle: spawnStudioParticle,
            playAudio: true,
        };

        const tick = (now: number) => {
            rafId = requestAnimationFrame(tick);
            const delta = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
            lastTime = now;

            studioSlowStarsMesh.count = 0;
            studioSlowStarsMesh.visible = false;

            const model = activeModelRef.current;
            const entry = activeEntryRef.current;
            const dMode = deathModeRef.current;

            if (model && entry && animateRef.current) {
                const tSec = now * 0.001;
                const dElapsedMs = Math.max(0, now - deathStartTimeRef.current);
                const dElapsed = dElapsedMs * 0.001;
                const studioMotion = entry.category === 'characters'
                    ? (charAnimModeRef.current === 'run' ? 1.6 : (charAnimModeRef.current === 'walk' || charAnimModeRef.current === 'strafe' ? 0.85 : 0.0))
                    : (enemyMoveModeRef.current === 'chase' ? 1.4 : (enemyMoveModeRef.current === 'wander' ? 0.7 : 0.0));
                HairShader.update(tSec, dMode === 'alive' ? studioMotion : 0.0);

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

                // Character death FX using real FXSystem + WeaponFX (matches DeathSystem.ts 1:1!)
                if (entry.category === 'characters' && dMode !== 'alive') {
                    deathFxTimerRef.current += delta;
                    const fxInterval = dMode === 'electrocuted' ? 0.07 : 0.12;
                    if (deathFxTimerRef.current >= fxInterval) {
                        deathFxTimerRef.current = 0;
                        _fxBox.setFromObject(model);
                        const sx = Math.max(0.3, _fxBox.max.x - _fxBox.min.x);
                        const sy = Math.max(0.3, _fxBox.max.y - _fxBox.min.y);
                        const sz = Math.max(0.3, _fxBox.max.z - _fxBox.min.z);
                        if (dMode === 'burned') {
                            if (dElapsed < 2.65) {
                                const fi = dElapsed < 1.85 ? 1.0 : Math.max(0, 1.0 - (dElapsed - 1.85) / 0.80);
                                if (Math.random() < fi) {
                                    spawnStudioParticle(_fxBox.min.x + Math.random() * sx, _fxBox.min.y + Math.random() * sy * 0.85, _fxBox.min.z + Math.random() * sz, FXParticleType.ENEMY_EFFECT_FLAME, 1);
                                }
                                if (Math.random() < 0.45 * fi) {
                                    spawnStudioParticle(_fxBox.min.x + Math.random() * sx, _fxBox.min.y + Math.random() * sy, _fxBox.min.z + Math.random() * sz, FXParticleType.SPARK, 1);
                                }
                            }
                            if (dElapsed >= 1.5 && dElapsed < 7.8 && Math.random() < 0.65) {
                                spawnStudioParticle(_fxBox.min.x + Math.random() * sx, _fxBox.min.y + 0.25, _fxBox.min.z + Math.random() * sz, FXParticleType.CAMPFIRE_SMOKE, 1);
                            }
                        } else if (dMode === 'electrocuted' && dElapsed < 2.45) {
                            _boltStart.set(_fxBox.min.x + Math.random() * sx, _fxBox.min.y + Math.random() * sy, _fxBox.min.z + Math.random() * sz);
                            _boltEnd.set(_fxBox.min.x + Math.random() * sx, _fxBox.min.y + Math.random() * sy, _fxBox.min.z + Math.random() * sz);
                            WeaponFX.drawArcLightning(scene, _boltStart, _boltEnd, false);
                            spawnStudioParticle(_boltStart.x, _boltStart.y, _boltStart.z, FXParticleType.SPARK, 2, undefined, undefined, 0x55eeff, 0.9);
                            spawnStudioParticle(_boltEnd.x, _boltEnd.y, _boltEnd.z, FXParticleType.ELECTRIC_FLASH, 1, undefined, undefined, 0x77ffff, 0.85);
                        } else if (dMode === 'drowned' && dElapsed < 3.5) {
                            spawnStudioParticle(0, 0.2, 0, FXParticleType.SPLASH, 3);
                        }
                    }
                }

                if (entry.category === 'characters' && entry.isHumanCharacter && model.userData?.rig) {
                    const mode = charAnimModeRef.current;
                    const isDead = dMode !== 'alive';
                    const cFlags = isDead ? PlayerStatusFlags.DEAD : charStatusFlagsRef.current;
                    animScratch.isDead = isDead;
                    animScratch.deathStartTime = deathStartTimeRef.current;
                    (animScratch as any).isBurningDead = dMode === 'burned';
                    (animScratch as any).isElectrocuted = dMode === 'electrocuted';
                    (animScratch as any).isDrowned = dMode === 'drowned';
                    animScratch.isBurning = dMode === 'burned' || (cFlags & PlayerStatusFlags.BURNING) !== 0;
                    animScratch.isShocked = !isDead && (cFlags & PlayerStatusFlags.ELECTRIFIED) !== 0;
                    animScratch.isFreezing = !isDead && (cFlags & PlayerStatusFlags.FREEZING) !== 0;
                    animScratch.isMoving = !isDead && (mode === 'walk' || mode === 'run' || mode === 'strafe' || mode === 'swim');
                    animScratch.isRushing = !isDead && mode === 'run';
                    animScratch.isStrafing = !isDead && mode === 'strafe';
                    animScratch.strafeDirection = mode === 'strafe' ? (Math.sin(tSec * 0.9) >= 0 ? 1 : -1) : 0;
                    // Studio is indoors/calm: keep world wind at zero so hair stays still unless moving/running!
                    TREE_WIND_UNIFORMS.uWind.value.set(0, 0);
                    animScratch.isDodging = !isDead && mode === 'dodge';
                    animScratch.dodgeStartTime = mode === 'dodge' ? Math.floor(now / 440) * 440 : 0;
                    animScratch.isSwimming = !isDead && (mode === 'swim' || (cFlags & PlayerStatusFlags.DROWNING) !== 0);
                    animScratch.isCampfire = !isDead && mode === 'campfire';
                    animScratch.isIdleLong = !isDead && mode === 'idle';
                    animScratch.moveForward = (mode === 'walk' || mode === 'run' || mode === 'swim') ? 1.0 : 0.0;
                    animScratch.moveRight = mode === 'strafe' ? animScratch.strafeDirection : 0;
                    let spdMult = 1.0;
                    if ((cFlags & PlayerStatusFlags.ADRENALINE_PATCH) !== 0) spdMult += 0.30;
                    if ((cFlags & PlayerStatusFlags.SLOWED) !== 0) spdMult -= 0.40;
                    if ((cFlags & PlayerStatusFlags.FREEZING) !== 0) spdMult -= 0.20;
                    if ((cFlags & PlayerStatusFlags.DISORIENTED) !== 0) spdMult -= 0.20;
                    if ((cFlags & PlayerStatusFlags.STUNNED) !== 0) spdMult = 0.25;
                    animScratch.currentSpeedRatio = Math.max(0.25, (mode === 'run' ? 1.85 : 1.0) * spdMult);

                    if (weaponReloadTimerRef.current > 0) {
                        weaponReloadTimerRef.current = Math.max(0, weaponReloadTimerRef.current - delta);
                        animScratch.isReloading = true;
                        animScratch.reloadProgress = 1.0 - (weaponReloadTimerRef.current / 1.1);
                    } else {
                        animScratch.isReloading = false;
                        animScratch.reloadProgress = 0;
                    }

                    const baseY = model.userData.viewerBaseY ?? 0;
                    const targetSwimY = (!isDead && mode === 'swim') ? baseY + 0.12 : baseY;
                    model.position.y += (targetSwimY - model.position.y) * Math.min(1, delta * 10);

                    animScratch.renderTime = now;
                    animScratch.simTime = now;
                    animScratch.baseScale = model.userData.baseScale || 1.0;
                    animScratch.baseY = baseY;
                    animScratch.activeWeapon = entry.isPlayerCharacter ? equippedWeaponRef.current : WeaponID.NONE;
                    animScratch.isFiring = false;
                    animScratch.lastShotTime = charLastShotTimeRef.current;
                    animScratch.nodes = { rig: model.userData.rig, mesh: model } as any;

                    if (dMode === 'gibbed') {
                        model.visible = false;
                    } else if (dMode === 'frozen') {
                        // 1:1 SSoT glossy light-blue ice material + circulating frost particles (identical to FREEZING debuff & gameplay DeathSystem!)
                        _studioPerkPos.set(model.position.x, 0, model.position.z);
                        PerkFX.applyFrozenDeathFX(scene, studioParticles, _studioPerkPos, delta, now);
                    } else {
                        PlayerAnimator.update(model, animScratch, now, delta);
                    }

                    // 1:1 SSoT PerkFX — exact same visuals & ongoing status audio as live gameplay!
                    if (dMode !== 'frozen') {
                        _studioPerkPos.set(model.position.x, 0, model.position.z);
                        _studioPerkCtx.playerRotY = model.rotation.y;
                        _studioPerkCtx.flags = cFlags;
                        _studioPerkCtx.isMoving = animScratch.isMoving;
                        _studioPerkCtx.isWading = animScratch.isSwimming;
                        PerkFX.stepStatusFX(_studioPerkCtx, delta, now);
                    }
                } else if (entry.category === 'characters' && entry.isPixel) {
                    const baseY = model.userData.viewerBaseY ?? 0;
                    model.position.y = baseY;
                    PixelAnimator.update(model, pixelAnimModeRef.current, now, delta);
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
                    // Drive the EXACT SAME ZombieRenderer GPU shader + shared EnemyDeathAnimator!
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
                        } else {
                            // 1:1 shared SSoT EnemyDeathAnimator!
                            const bs = model.userData.baseScaleVec as THREE.Vector3 | undefined;
                            if (bs) model.scale.copy(bs);
                            deathPoseScratch.mesh = model;
                            deathPoseScratch.deathState = mapStudioDeathToEnemyState(dMode);
                            deathPoseScratch.ageMs = dElapsedMs;
                            deathPoseScratch.deathStartMs = deathStartTimeRef.current;
                            deathPoseScratch.renderTimeMs = now;
                            deathPoseScratch.delta = delta;
                            deathPoseScratch.seed = deathStartTimeRef.current * 0.0013;
                            deathPoseScratch.baseY = baseY;
                            deathPoseScratch.floorY = 0;
                            deathPoseScratch.waterLevelY = 0.48;
                            deathPoseScratch.scale = bs ? bs.y : 1.0;
                            deathPoseScratch.isBoss = false;
                            deathPoseScratch.fallForward = true;
                            deathPoseScratch.headingYaw = 0;
                            deathPoseScratch.rig = null;
                            deathPoseScratch.scene = scene;
                            deathPoseScratch.spawnParticle = spawnStudioParticle;
                            deathPoseScratch.externalBallistics = false;
                            deathPoseScratch.anchorX = 0;
                            deathPoseScratch.anchorZ = 0;

                            const out = EnemyDeathAnimator.update(deathPoseScratch);
                            atkId = out.atkId;
                            atkProg = out.atkProg;
                            moveWeight = out.ragDir;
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

                            // Pulsing AoE indicator ring matching exact gameplay AoE radius (Tank SMASH = 4.5m, Bloater EXPLODE = 10m)
                            if (a.attack.radius) {
                                const flashFreq = 5.0 + (p * p * 40.0);
                                const pulse = Math.sin(now * 0.01 * flashFreq) * 0.5 + 0.5;
                                const ringHex = attType === EnemyAttackType.SMASH
                                    ? (pulse > 0.5 ? 0xffaa44 : 0xff2211)
                                    : (attType === EnemyAttackType.EXPLODE
                                        ? (pulse > 0.5 ? 0xff7777 : 0xcc1118)
                                        : (pulse > 0.5 ? 0xffffff : 0xff0000));
                                setTargetRing(true, a.attack.radius, ringHex, pulse);
                            }

                            if (a.timer <= 0) {
                                a.phase = 'strike';
                                a.timer = a.strikeDur;
                                a.landed = false;
                                setTargetRing(false);
                                if (attType !== EnemyAttackType.SMASH) {
                                    EnemyAttackHandler.spawnAttackImpactFX(scene, attType, 0, 0.0, 0, _tmpFwd, a.attack.radius || 3.5, spawnStudioParticle, spawnStudioDecal);
                                }
                                if (attType === EnemyAttackType.HIT) audioEngine.playSound(SoundID.ZOMBIE_ATTACK_HIT, 0.72);
                                else if (attType === EnemyAttackType.BITE) audioEngine.playSound(SoundID.ZOMBIE_ATTACK_BITE, 0.75);
                                else if (attType === EnemyAttackType.JUMP) audioEngine.playSound(SoundID.ZOMBIE_ATTACK_SMASH, 0.80);
                                else if (attType === EnemyAttackType.EXPLODE) {
                                    audioEngine.playSound(SoundID.ZOMBIE_DEATH_EXPLODE, 0.85);
                                    GamePlaySounds.playGoreExplode();
                                    spawnStudioDecal(0, 0, 3.2, MATERIALS.bloodDecal, FXDecalType.SPLATTER);
                                    EnemyManager.spawnGoreBurst(0, 0, 0, entry.bodyWeightKg || 140, 1.25, true, true, false, DamageID.EXPLOSION, studioFxCtx);
                                    model.visible = false;
                                }
                            }
                        } else {
                            const p = 1.0 - Math.max(0, a.timer / a.strikeDur);
                            atkProg = p;
                            atkLunge = Math.sin(p * Math.PI);
                            if (attType === EnemyAttackType.SMASH && p >= 0.12 && !a.landed) {
                                a.landed = true;
                                audioEngine.playSound(SoundID.ZOMBIE_ATTACK_SMASH, 0.88);
                                EnemyAttackHandler.spawnAttackImpactFX(scene, attType, 0, 0.0, 0, _tmpFwd, a.attack.radius || 4.5, spawnStudioParticle, spawnStudioDecal);
                            }
                            if (attType === EnemyAttackType.JUMP) {
                                model.position.y = baseY + Math.sin(p * Math.PI) * 1.4;
                            }
                            if (a.timer <= 0) {
                                model.position.y = baseY;
                                activeAttackRef.current = null;
                            }
                        }
                    } else if (moveMode === 'drown' || (enemyDebuffFlagsRef.current & EnemyFlags.DROWNING) !== 0) {
                        atkId = 6;
                        atkProg = 1.0;
                        const dPhase = tSec * 9.5;
                        model.rotation.z = Math.sin(dPhase) * 0.52;
                        model.rotation.x = -0.28 + Math.sin(dPhase * 0.78) * 0.36;
                        model.position.y = baseY - 0.25 + Math.sin(dPhase * 1.15) * 0.16;
                        if (moveMode === 'drown') {
                            deathFxTimerRef.current += delta;
                            if (deathFxTimerRef.current >= 0.22) {
                                deathFxTimerRef.current = 0;
                                spawnStudioParticle(0, 0.15, 0, FXParticleType.SPLASH, 5);
                            }
                        }
                    } else {
                        const eFlags = enemyDebuffFlagsRef.current;
                        const slowMult = (eFlags & EnemyFlags.SLOWED) !== 0 ? 0.5 : 1.0;
                        const stunWobble = (eFlags & EnemyFlags.STUNNED) !== 0 ? Math.sin(tSec * 14.0) * 0.18 : 0;
                        const elecJitter = (eFlags & EnemyFlags.ELECTROCUTED) !== 0 ? (Math.random() - 0.5) * 0.12 : 0;
                        model.rotation.x += ((elecJitter * 0.5) - model.rotation.x) * Math.min(1, delta * 12);
                        model.rotation.y += (((eFlags & EnemyFlags.BLINDED) !== 0 ? Math.sin(tSec * 2.8) * 0.55 : 0) - model.rotation.y) * Math.min(1, delta * 8);
                        model.rotation.z += ((stunWobble + elecJitter) - model.rotation.z) * Math.min(1, delta * 14);
                        model.position.x += (0 - model.position.x) * Math.min(1, delta * 10);
                        model.position.y += (baseY - model.position.y) * Math.min(1, delta * 10);

                        if ((eFlags & EnemyFlags.STUNNED) === 0) {
                            if (moveMode === 'wander') {
                                moveWeight = 0.75 * slowMult;
                                reachWeight = 0.0;
                                zombieWalkPhase += delta * 5.2 * slowMult;
                            } else if (moveMode === 'chase') {
                                moveWeight = (entry.zombieType === EnemyType.RUNNER ? 1.32 : 1.0) * slowMult;
                                reachWeight = 1.0;
                                zombieWalkPhase += delta * (entry.zombieType === EnemyType.RUNNER ? 9.5 : 6.8) * slowMult;
                            }
                        }
                    }

                    // 1:1 SSoT EnemyStatusFX for live zombies (debuff particles, arcs, color tint, 3D SLOWED stars & audio)
                    const zInst = model.userData.zombieInst as THREE.InstancedMesh | undefined;
                    if (dMode === 'alive') {
                        const eFlags = enemyDebuffFlagsRef.current;
                        const bs = model.userData.baseScaleVec as THREE.Vector3 | undefined;
                        const s = bs ? bs.y : 1.0;
                        const vh = model.userData.viewerHeight || (2.4 * s);
                        if (eFlags !== 0) {
                            _studioEnemyFxCtx.x = model.position.x;
                            _studioEnemyFxCtx.feetY = 0;
                            _studioEnemyFxCtx.z = model.position.z;
                            _studioEnemyFxCtx.height = vh;
                            _studioEnemyFxCtx.scale = s;
                            _studioEnemyFxCtx.isBoss = false;
                            _studioEnemyFxCtx.flags = eFlags;
                            EnemyStatusFX.stepVisuals(_studioEnemyFxCtx, delta, now);
                        }
                        if ((eFlags & EnemyFlags.SLOWED) !== 0) {
                            studioSlowStarsMesh.count = EnemyStatusFX.updateSlowStars(
                                studioSlowStarsMesh, 0, 3, model.position.x, vh + 0.18 * s, model.position.z, s, tSec, 0
                            );
                            studioSlowStarsMesh.visible = true;
                            studioSlowStarsMesh.instanceMatrix.needsUpdate = true;
                        }
                        if (zInst) {
                            if (!EnemyStatusFX.applyZombieDebuffColor(eFlags, now, 0xffffff, _zTintColor)) {
                                _zTintColor.setHex(0xffffff);
                            }
                            zInst.setColorAt(0, _zTintColor);
                            if (zInst.instanceColor) zInst.instanceColor.needsUpdate = true;
                        }
                    } else if (zInst) {
                        _zTintColor.setHex(0xffffff);
                        zInst.setColorAt(0, _zTintColor);
                        if (zInst.instanceColor) zInst.instanceColor.needsUpdate = true;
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
                        } else {
                            // 1:1 shared SSoT EnemyDeathAnimator (BossRig + RagdollPhysics + FXSystem + WeaponFX)!
                            const bs = model.userData.baseScaleVec as THREE.Vector3 | undefined;
                            if (bs) model.scale.copy(bs);
                            deathPoseScratch.mesh = model;
                            deathPoseScratch.deathState = mapStudioDeathToEnemyState(dMode);
                            deathPoseScratch.ageMs = dElapsedMs;
                            deathPoseScratch.deathStartMs = deathStartTimeRef.current;
                            deathPoseScratch.renderTimeMs = now;
                            deathPoseScratch.delta = delta;
                            deathPoseScratch.seed = deathStartTimeRef.current * 0.0013;
                            deathPoseScratch.baseY = baseY;
                            deathPoseScratch.floorY = 0;
                            deathPoseScratch.waterLevelY = 0.37;
                            deathPoseScratch.scale = bs ? bs.y : 1.8;
                            deathPoseScratch.isBoss = true;
                            deathPoseScratch.fallForward = true;
                            deathPoseScratch.headingYaw = 0;
                            deathPoseScratch.rig = rig || null;
                            deathPoseScratch.scene = scene;
                            deathPoseScratch.spawnParticle = spawnStudioParticle;
                            deathPoseScratch.externalBallistics = false;
                            deathPoseScratch.anchorX = 0;
                            deathPoseScratch.anchorZ = 0;
                            EnemyDeathAnimator.update(deathPoseScratch);
                        }
                    } else if (rig) {
                        // 1:1 shared SSoT BossAnimator + shared EnemyAttackHandler / WeaponFX!
                        if (activeAttackRef.current) {
                            const a = activeAttackRef.current;
                            a.timer -= delta;
                            const attType = a.attack.type;

                            if (a.phase === 'charge') {
                                const p = 1.0 - Math.max(0, a.timer / a.chargeDur);
                                bossAnimScratch.mode = 'attack_charge';
                                bossAnimScratch.attackType = attType;
                                bossAnimScratch.attackProgress = p;

                                if (attType === EnemyAttackType.FREEZE_JUMP) {
                                    setTargetRing(true, 3.8, 0x55ddff, Math.sin(now * 0.02) * 0.5 + 0.5);
                                }
                                a.fxTickTimer = (a.fxTickTimer || 0) + delta;
                                if (a.fxTickTimer >= 0.075) {
                                    a.fxTickTimer = 0;
                                    EnemyAttackHandler.updateBossChargeFX(scene, attType, rig, spawnStudioParticle);
                                }
                                if (a.timer <= 0) {
                                    a.phase = 'strike';
                                    a.timer = a.strikeDur;
                                    a.landed = false;
                                    a.fxTickTimer = 0;
                                    a.screechCount = 0;
                                    if (attType === EnemyAttackType.SCREECH) {
                                        audioEngine.playSound(SoundID.BOSS_ATTACK_SCREECH, 0.85);
                                        spawnStudioParticle(0, 0.08, 0, FXParticleType.SCREECH_WAVE, 1, undefined, undefined, 0xff22aa, 6.2, 0.72);
                                        a.screechCount = 1;
                                    } else if (attType === EnemyAttackType.ELECTRIC_BEAM) {
                                        audioEngine.playSound(SoundID.BOSS_ATTACK_ELECTRIC_BEAM, 0.85);
                                    } else if (attType === EnemyAttackType.MAGNETIC_CHAIN) {
                                        audioEngine.playSound(SoundID.BOSS_ATTACK_MAGNETIC_CHAIN, 0.85);
                                    } else if (attType !== EnemyAttackType.FREEZE_JUMP) {
                                        audioEngine.playSound(attType === EnemyAttackType.HIT ? SoundID.ZOMBIE_ATTACK_HIT : SoundID.ZOMBIE_ATTACK_SMASH, 0.82);
                                        EnemyAttackHandler.spawnAttackImpactFX(scene, attType, 0, 0.0, 0, _tmpFwd, a.attack.radius || 4.0, spawnStudioParticle);
                                    }
                                }
                            } else {
                                const p = 1.0 - Math.max(0, a.timer / a.strikeDur);
                                bossAnimScratch.mode = 'attack_strike';
                                bossAnimScratch.attackType = attType;
                                bossAnimScratch.attackProgress = p;

                                if (attType === EnemyAttackType.FREEZE_JUMP) {
                                    if (p < 0.78) {
                                        setTargetRing(true, 3.8, 0x55ddff, Math.sin(now * 0.028) * 0.5 + 0.5);
                                    } else if (!a.landed) {
                                        a.landed = true;
                                        setTargetRing(false);
                                        audioEngine.playSound(SoundID.BOSS_ATTACK_FREEZE_JUMP, 0.90);
                                        EnemyAttackHandler.spawnFreezeJumpLanding(scene, 0, 0, 0, 3.8, spawnStudioParticle);
                                    }
                                } else if (attType === EnemyAttackType.SCREECH) {
                                    a.fxTickTimer = (a.fxTickTimer || 0) + delta;
                                    const interval = Math.max(0.12, a.strikeDur / 15.0);
                                    if (a.fxTickTimer >= interval && (a.screechCount || 0) < 15) {
                                        a.fxTickTimer = 0;
                                        const idx = a.screechCount || 0;
                                        a.screechCount = idx + 1;
                                        const col = idx % 3 === 0 ? 0xff22aa : (idx % 3 === 1 ? 0xff66dd : 0xcc44ff);
                                        spawnStudioParticle(0, 0.08, 0, FXParticleType.SCREECH_WAVE, 1, undefined, undefined, col, 6.2, 0.72);
                                    }
                                } else if (attType === EnemyAttackType.ELECTRIC_BEAM) {
                                    a.fxTickTimer = (a.fxTickTimer || 0) + delta;
                                    if (a.fxTickTimer >= 0.065) {
                                        a.fxTickTimer = 0;
                                        rig.leftShoulder.getWorldPosition(_lShPos);
                                        rig.rightShoulder.getWorldPosition(_rShPos);
                                        _lHandPos.set(_lShPos.x + 0.08, _lShPos.y - 0.05, _lShPos.z + 1.35);
                                        _rHandPos.set(_rShPos.x - 0.08, _rShPos.y - 0.05, _rShPos.z + 1.35);
                                        WeaponFX.drawArmCrackles(scene, _lShPos, _lHandPos, _rShPos, _rHandPos, spawnStudioParticle);
                                        WeaponFX.drawCompositeElectricBeam(scene, _lHandPos, _rHandPos, _tmpFwd, 7.5, spawnStudioParticle);
                                    }
                                } else if (attType === EnemyAttackType.MAGNETIC_CHAIN && p < 0.78) {
                                    a.fxTickTimer = (a.fxTickTimer || 0) + delta;
                                    if (a.fxTickTimer >= 0.065) {
                                        a.fxTickTimer = 0;
                                        EnemyAttackHandler.spawnFlamingChainFX(rig, spawnStudioParticle);
                                    }
                                }

                                if (a.timer <= 0) {
                                    model.position.y = baseY;
                                    model.rotation.y = 0;
                                    setTargetRing(false);
                                    activeAttackRef.current = null;
                                }
                            }
                        } else if (enemyMoveModeRef.current === 'wander' || enemyMoveModeRef.current === 'chase') {
                            const isChase = enemyMoveModeRef.current === 'chase';
                            const slowMult = (enemyDebuffFlagsRef.current & EnemyFlags.SLOWED) !== 0 ? 0.5 : 1.0;
                            if ((enemyDebuffFlagsRef.current & EnemyFlags.STUNNED) === 0) {
                                zombieWalkPhase += delta * (isChase ? 5.8 : 3.8) * slowMult;
                                bossAnimScratch.mode = isChase ? 'chase' : 'wander';
                            } else {
                                bossAnimScratch.mode = 'idle';
                            }
                            bossAnimScratch.attackProgress = 0;
                        } else {
                            bossAnimScratch.mode = 'idle';
                            bossAnimScratch.attackProgress = 0;
                        }

                        bossAnimScratch.walkPhase = zombieWalkPhase;
                        bossAnimScratch.seed = 0;
                        bossAnimScratch.baseY = baseY;
                        bossAnimScratch.driveRootTransform = true;
                        BossAnimator.update(model, rig, bossAnimScratch, now, delta);
                        const bossMovingStudio = bossAnimScratch.mode === 'wander' || bossAnimScratch.mode === 'chase';
                        EnemyAttackHandler.updateBossAmbientFX(scene, entry.bossId, model, rig, now, delta, spawnStudioParticle, bossMovingStudio);

                        // 1:1 SSoT EnemyStatusFX for live bosses (debuff particles, arcs, emissive glow, 3D SLOWED stars & audio)
                        const bFlags = enemyDebuffFlagsRef.current;
                        const bs = model.userData.baseScaleVec as THREE.Vector3 | undefined;
                        const s = bs ? bs.y : 1.8;
                        const vh = model.userData.viewerHeight || (3.8 * s);
                        if (bFlags !== 0) {
                            _studioEnemyFxCtx.x = model.position.x;
                            _studioEnemyFxCtx.feetY = 0;
                            _studioEnemyFxCtx.z = model.position.z;
                            _studioEnemyFxCtx.height = vh;
                            _studioEnemyFxCtx.scale = s;
                            _studioEnemyFxCtx.isBoss = true;
                            _studioEnemyFxCtx.flags = bFlags;
                            EnemyStatusFX.stepVisuals(_studioEnemyFxCtx, delta, now);
                        }
                        if ((bFlags & EnemyFlags.SLOWED) !== 0) {
                            studioSlowStarsMesh.count = EnemyStatusFX.updateSlowStars(
                                studioSlowStarsMesh, 0, 3, model.position.x, vh + 0.22 * Math.min(2.0, s), model.position.z, Math.min(1.6, s * 0.7), tSec, 0
                            );
                            studioSlowStarsMesh.visible = true;
                            studioSlowStarsMesh.instanceMatrix.needsUpdate = true;
                        }
                        EnemyStatusFX.applyBossDebuffTint(model, bFlags, now);
                    }
                } else if (entry.category === 'pois') {
                    if (model.userData?.rotatingHub) {
                        model.userData.rotatingHub.rotation.y += delta * 2.8;
                    }
                    if (model.userData?.pulsingBeaconMat) {
                        const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.008);
                        const sharp = pulse * pulse * pulse;
                        model.userData.pulsingBeaconMat.emissiveIntensity = 0.5 + sharp * 9.5;
                        if (model.userData.pulsingBeamMat) {
                            model.userData.pulsingBeamMat.opacity = 0.1 + sharp * 0.52;
                        }
                        if (model.userData.pulsingBeaconLight) {
                            model.userData.pulsingBeaconLight.intensity = 1.5 + sharp * 22.0;
                        }
                    }
                    // Emit live campfire / POI fire, smoke & spark particles via the studio FX pool (1:1 with gameplay)
                    const fxCtx = studioFxCtxRef.current;
                    const effects = model.userData?.effects;
                    if (fxCtx && Array.isArray(effects) && effects.length > 0) {
                        const px = model.position.x;
                        const py = model.position.y;
                        const pz = model.position.z;
                        for (let ei = 0; ei < effects.length; ei++) {
                            const eff = effects[ei];
                            if (eff.particle !== undefined) {
                                const interval = (eff.interval || 120) * 0.001;
                                const key = `_mvEffT_${ei}`;
                                model.userData[key] = (model.userData[key] || 0) + delta;
                                if (model.userData[key] >= interval) {
                                    model.userData[key] = 0;
                                    const ox = eff.offset?.x || 0;
                                    const oy = eff.offset?.y || 0;
                                    const oz = eff.offset?.z || 0;
                                    const spread = eff.spread || 0.4;
                                    fxCtx.spawnParticle(
                                        px + ox + (Math.random() - 0.5) * spread,
                                        py + oy,
                                        pz + oz + (Math.random() - 0.5) * spread,
                                        eff.particle,
                                        eff.count || 1,
                                        undefined,
                                        undefined,
                                        eff.color
                                    );
                                }
                            }
                        }
                    }
                    if (typeof model.userData?.animateCampfire === 'function') {
                        model.userData.animateCampfire(performance.now());
                    }
                } else if (entry.category === 'vehicles') {
                    const baseY = model.userData.viewerBaseY ?? 0;
                    const started = vehicleStartedRef.current;
                    const gassing = vehicleGasRef.current;
                    const braking = vehicleBrakeRef.current;
                    if (vehicleHornFlashRef.current > 0) {
                        vehicleHornFlashRef.current = Math.max(0, vehicleHornFlashRef.current - delta);
                    }
                    const hornFlash = vehicleHornFlashRef.current > 0;

                    // Discover wheels / lights once
                    if (!model.userData._mvNodes) {
                        model.userData._mvNodes = VehicleManager.discoverNodes(model);
                    }
                    const vNodes = model.userData._mvNodes;

                    // Engine rumble & acceleration squat / brake nose-dive
                    const rumbleY = started ? Math.sin(now * (gassing ? 0.065 : 0.032)) * (gassing ? 0.025 : 0.01) : 0;
                    model.position.y = baseY + rumbleY;
                    const targetPitch = gassing ? -0.045 : (braking ? 0.055 : 0);
                    model.rotation.x += (targetPitch - model.rotation.x) * Math.min(1, delta * 10);

                    // Spin wheels when gassing
                    if (gassing && vNodes?.wheels && vNodes.wheels.length > 0) {
                        for (let wi = 0; wi < vNodes.wheels.length; wi++) {
                            vNodes.wheels[wi].rotation.x += delta * 14.0;
                        }
                    }

                    // Headlights & brake lights emissive response
                    model.traverse((child: any) => {
                        if (!child.isMesh || !child.material) return;
                        const nm = child.name || '';
                        if (nm.includes('headlight') && child.material.emissiveIntensity !== undefined) {
                            child.material.emissiveIntensity = hornFlash ? 6.0 : (started ? (gassing ? 3.2 : 2.0) : 0.15);
                        } else if (nm.includes('brake') && child.material.emissiveIntensity !== undefined) {
                            child.material.emissiveIntensity = braking ? 5.0 : (started ? 0.8 : 0.1);
                        }
                    });

                    // Exhaust smoke puffs while running / gassing
                    if (started) {
                        vehicleExhaustTimerRef.current += delta;
                        const interval = gassing ? 0.09 : 0.35;
                        if (vehicleExhaustTimerRef.current >= interval) {
                            vehicleExhaustTimerRef.current = 0;
                            const fxCtx = studioFxCtxRef.current;
                            const vDef = entry.vehicleId !== undefined ? VEHICLES[entry.vehicleId] : undefined;
                            const rearZ = -(vDef?.size?.z ? vDef.size.z * 0.48 : 3.2);
                            if (fxCtx) {
                                fxCtx.spawnParticle(model.position.x - 0.6, baseY + 0.45, model.position.z + rearZ, FXParticleType.SMOKE, gassing ? 2 : 1, undefined, undefined, 0xaaaaaa);
                            }
                        }
                    }
                } else if (entry.category === 'weapons') {
                    const baseY = model.userData.viewerBaseY ?? 1.25;
                    const wid = entry.weaponId!;
                    const stats = (WEAPONS as any)[wid];
                    const fireInterval = stats?.fireRate ? Math.max(0.06, stats.fireRate * 0.001) : 0.45;

                    // Auto-fire loop via 1:1 gameplay WeaponFX!
                    if (weaponAutoFireRef.current && weaponReloadTimerRef.current <= 0 && !weaponOverheatRef.current) {
                        weaponFireCooldownRef.current -= delta;
                        if (weaponFireCooldownRef.current <= 0) {
                            weaponFireCooldownRef.current = fireInterval;
                            const offset = (model.userData.muzzleOffset as THREE.Vector3) || new THREE.Vector3(0, 0.08, 0.65);
                            _muzzleWorld.copy(offset).applyMatrix4(model.matrixWorld);
                            _dirWorld.set(0, 0, 1).transformDirection(model.matrixWorld).normalize();
                            WeaponFX.triggerWeaponPreview(scene, wid, _muzzleWorld, _dirWorld, studioFxCtx);
                            weaponRecoilRef.current = 1.0;
                            charLastShotTimeRef.current = now;
                            weaponHeatLevelRef.current = Math.min(1.0, weaponHeatLevelRef.current + 0.08);
                        }
                    }

                    // Overheat / Cooldown visual smoke via real FXSystem!
                    if (weaponOverheatRef.current) {
                        weaponHeatLevelRef.current = Math.min(1.0, weaponHeatLevelRef.current + delta * 0.8);
                    } else {
                        weaponHeatLevelRef.current = Math.max(0, weaponHeatLevelRef.current - delta * 0.35);
                    }

                    if (weaponHeatLevelRef.current > 0.35 && Math.random() > 0.72) {
                        const offset = (model.userData.muzzleOffset as THREE.Vector3) || new THREE.Vector3(0, 0.08, 0.65);
                        _muzzleWorld.copy(offset).applyMatrix4(model.matrixWorld);
                        spawnStudioParticle(_muzzleWorld.x, _muzzleWorld.y, _muzzleWorld.z, FXParticleType.SMOKE, 1, undefined, undefined, 0xdce4ee, 0.25, 0.75);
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

                    // Shared Minigun barrel spin (1:1 PlayerAnimator.animateHeldWeapon!)
                    PlayerAnimator.animateHeldWeapon(model, wid as number, weaponAutoFireRef.current, charLastShotTimeRef.current, now, delta);
                } else if (entry.category === 'wildlife' && entry.wildlifeSpecies !== undefined) {
                    const baseY = model.userData.viewerBaseY ?? 0;
                    const mode = wildlifeAnimModeRef.current;
                    const rate = WildlifeAnimator.getPhaseRate(entry.wildlifeSpecies, mode);
                    wildlifePhaseRef.current += delta * rate;
                    WildlifeAnimator.update(
                        model as THREE.Group,
                        entry.wildlifeSpecies,
                        mode,
                        wildlifePhaseRef.current,
                        tSec,
                        delta,
                        baseY,
                        true
                    );
                }
            }

            // Step 1:1 gameplay FX engines inside Studio scene!
            // 1) Ballistic projectile preview tracers
            const pPool = ProjectilePoolState;
            for (let pi = pPool.activeCount - 1; pi >= 0; pi--) {
                pPool.posX[pi] += pPool.velX[pi] * delta;
                pPool.posY[pi] += pPool.velY[pi] * delta;
                pPool.posZ[pi] += pPool.velZ[pi] * delta;
                pPool.life[pi] -= delta;
                if (pPool.life[pi] <= 0) {
                    const last = pPool.activeCount - 1;
                    if (pi < last) {
                        pPool.posX[pi] = pPool.posX[last]; pPool.posY[pi] = pPool.posY[last]; pPool.posZ[pi] = pPool.posZ[last];
                        pPool.velX[pi] = pPool.velX[last]; pPool.velY[pi] = pPool.velY[last]; pPool.velZ[pi] = pPool.velZ[last];
                        pPool.life[pi] = pPool.life[last]; pPool.type[pi] = pPool.type[last]; pPool.weaponId[pi] = pPool.weaponId[last];
                    }
                    pPool.activeCount--;
                }
            }
            projectileRenderer.syncTransforms();

            // 2) Flamethrower / muzzle / spark SoA ParticlePool
            particleSystem.update(null, delta);
            particleRenderer.render();

            // 3) Main FXSystem (gore, blood splatters, fire, smoke, pulsating screech rings, frost nova, decals)
            FXSystem.updateFX(scene, studioParticles, studioDecals, studioFxCtx, delta, now, now, null, camera.quaternion);

            // 4) WeaponFX lightning bolts & composite 3D plasma beams
            WeaponFX.updateFX(null, delta);

            // 5) EnemyAttackHandler world FX (Gårdsherren erupting 3D icicle ring)
            EnemyAttackHandler.updateWorldFX(delta);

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
            if (activeModelRef.current) {
                EnemyStatusFX.clearBossTint(activeModelRef.current, true);
            }
            PerkFX.clear();
            EnemyStatusFX.resetAudioTimers();
            TREE_WIND_UNIFORMS.uWind.value.set(prevWindX, prevWindY);
            cancelAnimationFrame(rafId);
            ro.disconnect();
            clearStudioFX();
            studioFxCtxRef.current = null;
            studioSceneRef.current = null;
            controls.dispose();
            particleRenderer.dispose();
            projectileRenderer.dispose();
            studioSlowStarsMesh.dispose();
            studioSlowStarGeo.dispose();
            studioSlowStarMat.dispose();
            pedestalGeo.dispose();
            pedestalMat.dispose();
            ringGeo.dispose();
            ringMat.dispose();
            targetRingFillMat.dispose();
            targetRingBorderMat.dispose();
            renderer.dispose();
            if (renderer.domElement.parentNode === container) {
                container.removeChild(renderer.domElement);
            }
            // Re-attach global FXSystem & WeaponFX back to the main WinterEngine scene so live gameplay never renders into the destroyed studio scene!
            const mainScene = WinterEngine.getInstance()?.scene;
            if (mainScene) {
                FXSystem.preload(mainScene);
                WeaponFX.reAttach(mainScene);
            }
        };
    }, []);

    // 2. Swap active 3D model when category / selectedIndex / gender / texture changes
    useEffect(() => {
        const stage = stageGroupRef.current;
        const camera = cameraRef.current;
        const controls = controlsRef.current;
        if (!stage || !camera || !controls || !currentItem) return;

        PerkFX.clear();
        if (activeModelRef.current) {
            EnemyStatusFX.clearBossTint(activeModelRef.current, true);
        }
        EnemyStatusFX.resetAudioTimers();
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

        if (currentItem.category === 'weapons' || currentItem.category === 'collectibles') {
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
        model.userData.viewerHeight = size.y;

        // POI & VEHICLE FRONT INDICATOR: Clearly marks the FRONT direction (+Z / heroYaw) on the ground!
        if (currentItem.category === 'pois' || currentItem.category === 'vehicles') {
            const heroYaw = currentItem.category === 'pois' ? ((currentItem as any).poiHeroYaw ?? 0) : 0;
            const frontGroup = new THREE.Group();
            frontGroup.name = 'poi_front_indicator';
            const distFromCenter = Math.max(2.6, Math.max(size.x, size.z) * 0.5 + 1.8);
            const arrowLen = Math.max(1.4, Math.min(3.5, distFromCenter * 0.25));

            // Glowing emerald arrow pointing outward along heroYaw (where the cutscene camera looks from)
            const arrowMat = new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide });
            const shaft = new THREE.Mesh(new THREE.BoxGeometry(arrowLen * 0.22, 0.08, arrowLen * 0.72), arrowMat);
            shaft.position.set(0, 0.12, distFromCenter - arrowLen * 0.2);
            frontGroup.add(shaft);

            const headShape = new THREE.Shape();
            headShape.moveTo(0, arrowLen * 0.55);
            headShape.lineTo(-arrowLen * 0.42, -arrowLen * 0.15);
            headShape.lineTo(arrowLen * 0.42, -arrowLen * 0.15);
            headShape.closePath();
            const headGeo = new THREE.ShapeGeometry(headShape);
            headGeo.rotateX(Math.PI / 2);
            const headMesh = new THREE.Mesh(headGeo, arrowMat);
            headMesh.position.set(0, 0.14, distFromCenter + arrowLen * 0.28);
            frontGroup.add(headMesh);

            // Crisp canvas "FRONT" plaque on the ground right in front of the arrow
            const c = document.createElement('canvas');
            c.width = 256;
            c.height = 80;
            const c2d = c.getContext('2d');
            if (c2d) {
                c2d.fillStyle = 'rgba(6, 78, 59, 0.92)';
                c2d.fillRect(4, 4, 248, 72);
                c2d.strokeStyle = '#34d399';
                c2d.lineWidth = 6;
                c2d.strokeRect(4, 4, 248, 72);
                c2d.fillStyle = '#ecfdf5';
                c2d.font = '900 42px monospace';
                c2d.textAlign = 'center';
                c2d.textBaseline = 'middle';
                c2d.fillText('FRONT', 128, 42);
            }
            const labelTex = new THREE.CanvasTexture(c);
            const labelW = Math.max(2.2, arrowLen * 1.45);
            const labelH = labelW * (80 / 256);
            const labelMesh = new THREE.Mesh(
                new THREE.PlaneGeometry(labelW, labelH),
                new THREE.MeshBasicMaterial({ map: labelTex, transparent: true, side: THREE.DoubleSide })
            );
            labelMesh.rotation.x = -Math.PI / 2;
            labelMesh.position.set(0, 0.16, distFromCenter + arrowLen * 1.05);
            frontGroup.add(labelMesh);

            frontGroup.rotation.y = heroYaw;
            stage.add(frontGroup);
        }

        // Auto-frame camera nicely for tiny collectibles, vehicles, and massive 68m POIs (like the Mast)
        if (cameraRef.current && controlsRef.current) {
            if (currentItem.category === 'pois' || currentItem.category === 'collectibles' || currentItem.category === 'vehicles') {
                const framedBox = computeVisibleBox(model);
                const sphere = framedBox.getBoundingSphere(new THREE.Sphere());
                const r = Math.max(currentItem.category === 'collectibles' ? 0.45 : 3.0, sphere.radius);
                const dist = (r / Math.sin(THREE.MathUtils.degToRad(cameraRef.current.fov * 0.5))) * 1.18;
                const tgt = sphere.center.clone();
                const pos = new THREE.Vector3(tgt.x + dist * 0.65, tgt.y + dist * 0.35, tgt.z + dist * 0.75);
                defaultCamStateRef.current = { pos: pos.clone(), target: tgt.clone() };
                cameraRef.current.position.copy(pos);
                controlsRef.current.target.copy(tgt);
                controlsRef.current.update();
            } else {
                const tgt = new THREE.Vector3(0, currentItem.category === 'weapons' ? 1.25 : Math.max(0.9, size.y * 0.48), 0);
                const dist = currentItem.category === 'bosses' ? 11.5 : (currentItem.category === 'weapons' ? 2.6 : 4.8);
                const pos = new THREE.Vector3(dist * 0.42, tgt.y + dist * 0.28, dist);
                defaultCamStateRef.current = { pos: pos.clone(), target: tgt.clone() };
                cameraRef.current.position.copy(pos);
                controlsRef.current.target.copy(tgt);
                controlsRef.current.update();
            }
        }

        // Attach 1:1 SSoT PerkFX (shield aura + body emissive tint cache) for human characters
        if (currentItem.category === 'characters' && currentItem.isHumanCharacter) {
            PerkFX.init(model as THREE.Group);
        }

        model.updateMatrixWorld(true);

        activeModelRef.current = model;
        activeEntryRef.current = currentItem;
        if (currentItem.category === 'vehicles' && vehicleSeatedRef.current) {
            rebuildVehiclePassengers(true);
        }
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
        { id: 'vehicles', label: t('ui.mv_vehicles'), count: catalog.vehicles.length },
        { id: 'pois', label: t('ui.mv_pois'), count: catalog.pois.length },
        { id: 'collectibles', label: t('ui.mv_collectibles'), count: catalog.collectibles.length },
        { id: 'wildlife', label: t('ui.mv_wildlife'), count: catalog.wildlife.length },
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
            ? 'flex flex-nowrap items-center gap-1 overflow-x-auto w-full bg-black/85 border border-white/10 px-2 py-1'
            : 'flex flex-wrap items-center justify-end gap-1 bg-black/85 border border-white/10 px-2 py-1';
        const redRowWrap = compact
            ? 'flex flex-nowrap items-center gap-1 overflow-x-auto w-full bg-black/85 border border-red-900/40 px-2 py-1'
            : 'flex flex-wrap items-center justify-end gap-1 bg-black/85 border border-red-900/40 px-2 py-1';
        const amberRowWrap = compact
            ? 'flex flex-nowrap items-center gap-1 overflow-x-auto w-full bg-black/85 border border-amber-500/30 px-2 py-1'
            : 'flex flex-wrap items-center justify-end gap-1 bg-black/85 border border-amber-500/30 px-2 py-1';
        const greenRowWrap = compact
            ? 'flex flex-nowrap items-center gap-1 overflow-x-auto w-full bg-black/85 border border-emerald-500/35 px-2 py-1'
            : 'flex flex-wrap items-center justify-end gap-1 bg-black/85 border border-emerald-500/35 px-2 py-1';
        const purpleRowWrap = compact
            ? 'flex flex-nowrap items-center gap-1 overflow-x-auto w-full bg-black/85 border border-purple-500/35 px-2 py-1'
            : 'flex flex-wrap items-center justify-end gap-1 bg-black/85 border border-purple-500/35 px-2 py-1';

        return (
            <>
                {/* Camera / Display Row */}
                <div className={compact ? 'flex flex-nowrap items-center gap-1 overflow-x-auto w-full' : 'flex flex-wrap justify-end gap-1.5'}>
                    <button
                        onClick={() => { UISounds.playClick(); setAutoRotate((v) => !v); }}
                        className={`shrink-0 px-2 py-1 text-[10px] sm:text-[11px] font-mono uppercase tracking-wider border backdrop-blur-none cursor-pointer transition-colors ${
                            autoRotate ? 'bg-blue-600/80 border-blue-400 text-white' : 'bg-black/70 border-white/15 text-zinc-400 hover:text-white'
                        }`}
                    >
                        {t('ui.mv_auto_rotate')}
                    </button>
                    <button
                        onClick={() => { UISounds.playClick(); setAnimateModel((v) => !v); }}
                        className={`shrink-0 px-2 py-1 text-[10px] sm:text-[11px] font-mono uppercase tracking-wider border backdrop-blur-none cursor-pointer transition-colors ${
                            animateModel ? 'bg-emerald-600/80 border-emerald-400 text-white' : 'bg-black/70 border-white/15 text-zinc-400 hover:text-white'
                        }`}
                    >
                        {t('ui.mv_animate')}
                    </button>
                    <button
                        onClick={() => { UISounds.playClick(); setWireframe((v) => !v); }}
                        className={`shrink-0 px-2 py-1 text-[10px] sm:text-[11px] font-mono uppercase tracking-wider border backdrop-blur-none cursor-pointer transition-colors ${
                            wireframe ? 'bg-amber-600/80 border-amber-400 text-white' : 'bg-black/70 border-white/15 text-zinc-400 hover:text-white'
                        }`}
                    >
                        {t('ui.mv_wireframe')}
                    </button>
                    <button
                        onClick={handleResetCamera}
                        className="shrink-0 px-2 py-1 text-[10px] sm:text-[11px] font-mono uppercase tracking-wider border bg-black/70 border-white/15 text-zinc-300 hover:text-white hover:border-white/40 backdrop-blur-none cursor-pointer transition-colors"
                    >
                        {t('ui.mv_reset_view')}
                    </button>
                </div>

                {/* PIXEL: All 14 Dog Animations */}
                {currentItem?.isPixel && animateModel && (
                    <div className={rowWrap}>
                        <span className="shrink-0 text-[9px] font-mono uppercase text-sky-400 mr-1">Pixel:</span>
                        {PIXEL_ANIMATIONS.map((anim) => (
                            <button
                                key={anim.id}
                                onClick={() => {
                                    UISounds.playClick();
                                    setPixelAnimMode(anim.id);
                                    pixelAnimModeRef.current = anim.id;
                                }}
                                className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                    pixelAnimMode === anim.id ? 'bg-sky-400 text-black font-bold' : 'text-zinc-400 hover:text-white'
                                }`}
                            >
                                {anim.labelSv}
                            </button>
                        ))}
                    </div>
                )}

                {/* WILDLIFE: Species-Specific Animations (1:1 SSoT with Gameplay WildlifeAnimator) */}
                {currentItem?.category === 'wildlife' && currentItem.wildlifeSpecies !== undefined && animateModel && (
                    <div className={rowWrap}>
                        <span className="shrink-0 text-[9px] font-mono uppercase text-emerald-400 mr-1">{currentItem.name}:</span>
                        {getWildlifeAnimations(currentItem.wildlifeSpecies).map((anim) => (
                            <button
                                key={anim.id}
                                onClick={() => {
                                    UISounds.playClick();
                                    setWildlifeAnimMode(anim.id);
                                    wildlifeAnimModeRef.current = anim.id;
                                }}
                                className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                    wildlifeAnimMode === anim.id ? 'bg-emerald-400 text-black font-bold' : 'text-zinc-400 hover:text-white'
                                }`}
                            >
                                {anim.labelSv}
                            </button>
                        ))}
                    </div>
                )}

                {/* CHARACTERS: Movement + Buffs + Debuffs + Death + Weapon */}
                {currentItem?.isHumanCharacter && animateModel && (
                    <>
                        <div className={rowWrap}>
                            <span className="shrink-0 text-[9px] font-mono uppercase text-zinc-500 mr-1">{t('ui.mv_movement')}:</span>
                            {(['idle', 'walk', 'run', 'strafe', 'dodge', 'swim', 'campfire'] as CharAnimMode[]).map((mode) => (
                                <button
                                    key={mode}
                                    onClick={() => triggerCharMoveMode(mode)}
                                    className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                        charAnimMode === mode && deathMode === 'alive' ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
                                    }`}
                                >
                                    {mode}
                                </button>
                            ))}
                        </div>

                        <div className={greenRowWrap}>
                            <span className="shrink-0 text-[9px] font-mono uppercase text-emerald-400/90 mr-1">{t('ui.mv_buffs')}:</span>
                            {CHAR_BUFF_OPTIONS.map((b) => {
                                const isOn = deathMode === 'alive' && (charStatusFlags & b.flag) !== 0;
                                return (
                                    <button
                                        key={b.statusId}
                                        onClick={() => toggleCharStatus(b.statusId, b.flag)}
                                        className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                            isOn ? b.activeCls : 'text-zinc-400 hover:text-white'
                                        }`}
                                    >
                                        {t(b.labelKey)}
                                    </button>
                                );
                            })}
                        </div>

                        <div className={purpleRowWrap}>
                            <span className="shrink-0 text-[9px] font-mono uppercase text-purple-300/90 mr-1">{t('ui.mv_debuffs')}:</span>
                            {CHAR_DEBUFF_OPTIONS.map((d) => {
                                const isOn = deathMode === 'alive' && (charStatusFlags & d.flag) !== 0;
                                return (
                                    <button
                                        key={d.statusId}
                                        onClick={() => toggleCharStatus(d.statusId, d.flag)}
                                        className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                            isOn ? d.activeCls : 'text-zinc-400 hover:text-white'
                                        }`}
                                    >
                                        {t(d.labelKey)}
                                    </button>
                                );
                            })}
                        </div>

                        <div className={redRowWrap}>
                            <span className="shrink-0 text-[9px] font-mono uppercase text-red-400/80 mr-1">{t('ui.mv_death')}:</span>
                            {DEATH_MODES_CHAR.map((dm) => (
                                <button
                                    key={dm.id}
                                    onClick={() => triggerDeathMode(dm.id)}
                                    className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                        deathMode === dm.id ? 'bg-red-600 text-white font-bold' : 'text-zinc-400 hover:text-white'
                                    }`}
                                >
                                    {t(dm.labelKey)}
                                </button>
                            ))}
                        </div>
                    </>
                )}

                {/* Robert Equipped Weapon Switcher + Live Fire */}
                {currentItem?.isPlayerCharacter && (
                    <div className={compact ? 'flex items-center justify-between gap-2 w-full bg-black/85 border border-white/10 px-2.5 py-1' : 'flex items-center gap-2 bg-black/85 border border-white/10 px-2.5 py-1'}>
                        <div className="flex items-center gap-2">
                            <span className="text-[10px] font-mono uppercase text-zinc-400">{t('ui.mv_weapons')}:</span>
                            <select
                                value={equippedWeapon}
                                onChange={(e) => { UISounds.playClick(); setEquippedWeapon(Number(e.target.value) as HoldableID); }}
                                className="bg-zinc-900 border border-white/20 text-white text-xs font-mono px-2 py-0.5 outline-none cursor-pointer"
                            >
                                {CHARACTER_HOLDABLES.map((w) => (
                                    <option key={w.id} value={w.id}>{t(w.labelKey)}</option>
                                ))}
                            </select>
                        </div>
                        {equippedWeapon !== WeaponID.NONE && (
                            <button
                                onClick={triggerWeaponFire}
                                className="shrink-0 px-2.5 py-0.5 bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-mono font-bold uppercase cursor-pointer"
                            >
                                {t('ui.mv_fire')}
                            </button>
                        )}
                    </div>
                )}

                {/* ZOMBIES & BOSSES: Movement Row + Attacks Row + Death Row */}
                {(currentItem?.category === 'zombies' || currentItem?.category === 'bosses') && (
                    <>
                        {/* Row 1: Movement */}
                        <div className={rowWrap}>
                            <span className="shrink-0 text-[9px] font-mono uppercase text-zinc-500 mr-1">{t('ui.mv_movement')}:</span>
                            {enemyMoveModes.map((m) => (
                                <button
                                    key={m.id}
                                    onClick={() => triggerEnemyMoveMode(m.id)}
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
                                <span className="shrink-0 text-[9px] font-mono uppercase text-amber-400 mr-1">{t('ui.mv_attacks')}:</span>
                                {currentItem.attacks.map((att, i) => (
                                    <button
                                        key={`${att.type}_${i}`}
                                        onClick={() => triggerEnemyAttack(att)}
                                        className="shrink-0 px-2.5 py-0.5 text-[10px] font-mono uppercase bg-amber-600/80 hover:bg-amber-500 text-white font-bold cursor-pointer transition-colors"
                                    >
                                        {t(DataResolver.getAttackName(att.type))}
                                    </button>
                                ))}
                            </div>
                        )}

                        {/* Row 2b: Debuffs (1:1 SSoT EnemyStatusFX — Visuals + Audio) */}
                        <div className={purpleRowWrap}>
                            <span className="shrink-0 text-[9px] font-mono uppercase text-purple-300/90 mr-1">{t('ui.mv_debuffs')}:</span>
                            {ENEMY_DEBUFF_OPTIONS
                                .filter((opt) => !opt.zombiesOnly || currentItem.category === 'zombies')
                                .map((opt) => {
                                    const isOn = deathMode === 'alive' && (enemyDebuffFlags & opt.flag) !== 0;
                                    return (
                                        <button
                                            key={opt.flag}
                                            onClick={() => toggleEnemyDebuff(opt.flag)}
                                            className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                                isOn ? opt.activeCls : 'text-zinc-400 hover:text-white'
                                            }`}
                                        >
                                            {t(opt.labelKey)}
                                        </button>
                                    );
                                })}
                        </div>

                        {/* Row 3: Death Animations */}
                        <div className={redRowWrap}>
                            <span className="shrink-0 text-[9px] font-mono uppercase text-red-400/80 mr-1">{t('ui.mv_death')}:</span>
                            {DEATH_MODES_ENEMY.map((dm) => (
                                <button
                                    key={dm.id}
                                    onClick={() => triggerDeathMode(dm.id)}
                                    className={`shrink-0 px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                        deathMode === dm.id ? 'bg-red-600 text-white font-bold' : 'text-zinc-400 hover:text-white'
                                    }`}
                                >
                                    {t(dm.labelKey)}
                                </button>
                            ))}
                        </div>

                        {/* Row 4 (Zombies only): Gender & Flesh-Wound Texture */}
                        {currentItem.category === 'zombies' && (
                            <div className={compact ? 'flex flex-nowrap items-center gap-1.5 overflow-x-auto w-full' : 'flex flex-wrap items-center justify-end gap-1.5'}>
                                {currentItem.supportsGender && (
                                    <div className="shrink-0 flex items-center gap-1 bg-black/85 border border-white/10 p-1">
                                        {(['male', 'female'] as ZombieGender[]).map((g) => (
                                            <button
                                                key={g}
                                                onClick={() => { UISounds.playClick(); setZombieGender(g); }}
                                                className={`px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer transition-colors ${
                                                    zombieGender === g ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
                                                }`}
                                            >
                                                {g === 'male' ? t('ui.mv_male') : t('ui.mv_female')}
                                            </button>
                                        ))}
                                    </div>
                                )}
                                <div className="shrink-0 flex items-center gap-1 bg-black/85 border border-white/10 p-1">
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

                {/* VEHICLES: Start / Gas / Brake / Horn / Seat */}
                {currentItem?.category === 'vehicles' && (
                    <div className={amberRowWrap}>
                        <span className="shrink-0 text-[9px] font-mono uppercase text-sky-400 mr-1">{t('ui.mv_vehicles')}:</span>
                        <button
                            onClick={toggleVehicleStart}
                            className={`shrink-0 px-2.5 py-1 text-[10px] font-mono uppercase border cursor-pointer transition-colors ${
                                vehicleStarted ? 'bg-emerald-600 border-emerald-400 text-white font-bold' : 'bg-zinc-900 border-white/15 text-zinc-300 hover:text-white'
                            }`}
                        >
                            {t('ui.mv_vehicle_start')}
                        </button>
                        <button
                            onClick={toggleVehicleGas}
                            className={`shrink-0 px-2.5 py-1 text-[10px] font-mono uppercase border cursor-pointer transition-colors ${
                                vehicleGas ? 'bg-amber-500 border-amber-300 text-black font-bold' : 'bg-zinc-900 border-white/15 text-zinc-300 hover:text-white'
                            }`}
                        >
                            {t('ui.mv_vehicle_gas')}
                        </button>
                        <button
                            onClick={toggleVehicleBrake}
                            className={`shrink-0 px-2.5 py-1 text-[10px] font-mono uppercase border cursor-pointer transition-colors ${
                                vehicleBrake ? 'bg-red-600 border-red-400 text-white font-bold' : 'bg-zinc-900 border-white/15 text-zinc-300 hover:text-white'
                            }`}
                        >
                            {t('ui.mv_vehicle_brake')}
                        </button>
                        <button
                            onClick={triggerVehicleHorn}
                            className="shrink-0 px-2.5 py-1 text-[10px] font-mono uppercase bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-zinc-200 cursor-pointer transition-colors"
                        >
                            {t('ui.mv_vehicle_horn')}
                        </button>
                        <button
                            onClick={toggleVehicleSeated}
                            className={`shrink-0 px-2.5 py-1 text-[10px] font-mono uppercase border cursor-pointer transition-colors ${
                                vehicleSeated ? 'bg-sky-500 border-sky-300 text-black font-bold' : 'bg-zinc-900 border-white/15 text-zinc-300 hover:text-white'
                            }`}
                        >
                            {t('ui.mv_vehicle_seat')}
                        </button>
                    </div>
                )}

                {/* WEAPONS: Fire / Auto-Fire / Reload / Overheat Studio Controls */}
                {currentItem?.category === 'weapons' && (
                    <div className={amberRowWrap}>
                        <span className="shrink-0 text-[9px] font-mono uppercase text-amber-400 mr-1">{t('ui.mv_weapon_fx')}:</span>
                        <button
                            onClick={triggerWeaponFire}
                            className="shrink-0 px-3 py-1 text-[10px] font-mono font-bold uppercase bg-amber-600 hover:bg-amber-500 text-white cursor-pointer transition-colors"
                        >
                            {t('ui.mv_fire_trigger')}
                        </button>
                        <button
                            onClick={toggleWeaponAutoFire}
                            className={`shrink-0 px-2.5 py-1 text-[10px] font-mono uppercase border cursor-pointer transition-colors ${
                                weaponAutoFire ? 'bg-red-600 border-red-400 text-white font-bold' : 'bg-zinc-900 border-white/15 text-zinc-300 hover:text-white'
                            }`}
                        >
                            {t('ui.mv_auto_fire')}
                        </button>
                        <button
                            onClick={triggerWeaponReload}
                            className="shrink-0 px-2.5 py-1 text-[10px] font-mono uppercase bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-zinc-200 cursor-pointer transition-colors"
                        >
                            {t('ui.mv_reload')}
                        </button>
                        <button
                            onClick={toggleWeaponOverheat}
                            className={`shrink-0 px-2.5 py-1 text-[10px] font-mono uppercase border cursor-pointer transition-colors ${
                                weaponOverheat ? 'bg-orange-600 border-orange-400 text-white font-bold' : 'bg-zinc-900 border-white/15 text-zinc-300 hover:text-white'
                            }`}
                        >
                            {t('ui.mv_overheat')}
                        </button>
                    </div>
                )}
            </>
        );
    };

    return (
        <div className="fixed inset-0 z-[2100] flex flex-col bg-[#070b12] text-white select-none cursor-default overflow-hidden">
            {/* Top Header Bar */}
            <header className="relative z-20 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 px-3 sm:px-6 py-2 sm:py-3 bg-black/90 border-b border-white/10">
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

            {/* Top Model & Sector Sub-Menu (directly underneath the selected Category bar!) */}
            <nav className="relative z-20 bg-black/92 border-b border-white/10 px-3 sm:px-4 py-1.5 sm:py-2 flex flex-col gap-1.5">
                {isSectorFiltered && availableSectors.length > 0 && (
                    <div className={`flex items-center gap-1.5 overflow-x-auto ${isMobileDevice ? 'justify-start' : 'justify-center'}`}>
                        {availableSectors.map((sec) => {
                            const active = sec === (availableSectors.includes(selectedSector) ? selectedSector : availableSectors[0]);
                            return (
                                <button
                                    key={sec}
                                    onClick={() => handleSectorChange(sec)}
                                    className={`shrink-0 px-2.5 py-1 text-[10px] sm:text-[11px] font-mono uppercase tracking-widest border transition-all cursor-pointer ${
                                        active
                                            ? 'bg-amber-500/90 border-amber-300 text-black font-black shadow-[0_0_12px_rgba(245,158,11,0.35)]'
                                            : 'bg-zinc-900/80 border-white/10 text-zinc-400 hover:text-white hover:border-white/30'
                                    }`}
                                >
                                    {t('ui.sector')} {sec}
                                </button>
                            );
                        })}
                    </div>
                )}
                <div className={`flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-0.5 ${isMobileDevice ? 'justify-start' : 'justify-center'}`}>
                    {items.map((item, idx) => {
                        const isSelected = idx === selectedIndex;
                        return (
                            <button
                                key={item.id}
                                onClick={() => {
                                    UISounds.playClick();
                                    cancelPendingAnim();
                                    audioEngine.stopAllGameplayLoops(0.1);
                                    setSelectedIndex(idx);
                                    setDeathMode('alive');
                                    deathModeRef.current = 'alive';
                                    setCharAnimMode('idle');
                                    charAnimModeRef.current = 'idle';
                                    setPixelAnimMode('stand');
                                    pixelAnimModeRef.current = 'stand';
                                    setCharStatusFlags(0);
                                    charStatusFlagsRef.current = 0;
                                    setEnemyMoveMode('idle');
                                    enemyMoveModeRef.current = 'idle';
                                    setEnemyDebuffFlags(0);
                                    enemyDebuffFlagsRef.current = 0;
                                    PerkFX.reset();
                                    EnemyStatusFX.resetAudioTimers();
                                    activeAttackRef.current = null;
                                    setWeaponAutoFire(false);
                                    weaponAutoFireRef.current = false;
                                    setWeaponOverheat(false);
                                    weaponOverheatRef.current = false;
                                    studioFxCtxRef.current?.clear();
                                }}
                                className={`shrink-0 px-2.5 sm:px-3 py-1 sm:py-1.5 border text-left transition-all cursor-pointer flex items-center gap-1.5 ${
                                    isSelected
                                        ? 'bg-white text-black border-white font-black shadow-[0_0_15px_rgba(255,255,255,0.25)]'
                                        : 'bg-zinc-900/90 text-zinc-300 border-white/10 hover:border-white/35 hover:text-white'
                                }`}
                            >
                                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.accentColor }} />
                                <span className="text-[10px] sm:text-xs font-mono uppercase tracking-wider whitespace-nowrap">{item.name}</span>
                            </button>
                        );
                    })}
                </div>
            </nav>

            {/* Main 3D Viewport + Desktop Overlay Controls */}
            <div className="relative flex-1 w-full overflow-hidden">
                <div ref={mountRef} className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing" />

                {/* Top-Left Model Info Card (ultra-compact on mobile so model head is 100% unobstructed!) */}
                {currentItem && (
                    <div className="pointer-events-none absolute top-2.5 left-2.5 sm:top-4 sm:left-4 z-10 max-w-[70vw] sm:max-w-xs bg-black/80 border border-white/15 px-2.5 py-1.5 sm:px-4 sm:py-3">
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
                    className="absolute left-2 sm:left-5 top-1/2 -translate-y-1/2 z-10 w-9 h-12 sm:w-12 sm:h-16 flex items-center justify-center bg-black/60 hover:bg-white/15 border border-white/15 hover:border-white/40 text-xl sm:text-2xl font-bold text-white transition-all cursor-pointer"
                >
                    ‹
                </button>
                <button
                    onClick={handleNext}
                    aria-label="Next model"
                    className="absolute right-2 sm:right-5 top-1/2 -translate-y-1/2 z-10 w-9 h-12 sm:w-12 sm:h-16 flex items-center justify-center bg-black/60 hover:bg-white/15 border border-white/15 hover:border-white/40 text-xl sm:text-2xl font-bold text-white transition-all cursor-pointer"
                >
                    ›
                </button>
            </div>

            {/* Mobile Portrait Bottom Controls Dock (keeping 3D viewport clean!) */}
            <div className="flex sm:hidden flex-col gap-1 px-2.5 py-2 bg-black/90 border-t border-white/10 z-20">
                {renderStudioControls(true)}
            </div>
        </div>
    );
};

export default ScreenModelViewer;
