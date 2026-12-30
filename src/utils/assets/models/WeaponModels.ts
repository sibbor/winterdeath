import * as THREE from 'three';
import { HoldableID, ToolID, WeaponID } from '../../../entities/player/CombatTypes';

export enum WeaponHoldStyle {
    NONE = 0,
    TWO_HAND_RIFLE = 1,
    ONE_HAND_PISTOL = 2,
    HEAVY_UNDERSLUNG = 3,
    THROWABLE = 4,
    RADIO = 5
}

export interface WeaponModelResult {
    mesh: THREE.Group;
    muzzleOffset: THREE.Vector3;
    holdStyle: WeaponHoldStyle;
}

// --- SHARED LOW-POLY WEAPON MATERIALS (Zero-GC reuse) ---
const W_MAT = {
    gunmetal: new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.42, metalness: 0.72, flatShading: true }),
    darkSteel: new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.5, metalness: 0.65, flatShading: true }),
    chrome: new THREE.MeshStandardMaterial({ color: 0x9aa4b0, roughness: 0.25, metalness: 0.88, flatShading: true }),
    wood: new THREE.MeshStandardMaterial({ color: 0x6b4428, roughness: 0.78, metalness: 0.05, flatShading: true }),
    polymer: new THREE.MeshStandardMaterial({ color: 0x2a2d32, roughness: 0.8, metalness: 0.12, flatShading: true }),
    olive: new THREE.MeshStandardMaterial({ color: 0x45543a, roughness: 0.75, metalness: 0.15, flatShading: true }),
    redTank: new THREE.MeshStandardMaterial({ color: 0xb83227, roughness: 0.45, metalness: 0.35, flatShading: true }),
    orangeAccent: new THREE.MeshStandardMaterial({ color: 0xe07020, roughness: 0.5, metalness: 0.2, flatShading: true }),
    copper: new THREE.MeshStandardMaterial({ color: 0xb87333, roughness: 0.35, metalness: 0.82, flatShading: true }),
    brass: new THREE.MeshStandardMaterial({ color: 0xc9a24b, roughness: 0.35, metalness: 0.8, flatShading: true }),
    glassAmber: new THREE.MeshStandardMaterial({ color: 0x9c5518, roughness: 0.2, metalness: 0.1, transparent: true, opacity: 0.88, flatShading: true }),
    clothRag: new THREE.MeshStandardMaterial({ color: 0xd4ccb8, roughness: 0.9, metalness: 0.0, flatShading: true }),
    glowFire: new THREE.MeshStandardMaterial({ color: 0xff8822, emissive: 0xff5500, emissiveIntensity: 1.4, roughness: 0.3, flatShading: true }),
    glowCyan: new THREE.MeshStandardMaterial({ color: 0x66eeff, emissive: 0x00ccff, emissiveIntensity: 1.5, roughness: 0.2, flatShading: true }),
    glowGreen: new THREE.MeshStandardMaterial({ color: 0x44ff66, emissive: 0x22dd44, emissiveIntensity: 1.2, roughness: 0.3, flatShading: true }),
    yellowBand: new THREE.MeshStandardMaterial({ color: 0xd9b326, roughness: 0.5, metalness: 0.15, flatShading: true }),
};
for (const mat of Object.values(W_MAT)) {
    mat.userData.isSharedAsset = true;
}

function addBox(
    parent: THREE.Object3D,
    mat: THREE.Material,
    w: number, h: number, d: number,
    x: number, y: number, z: number,
    rx = 0, ry = 0, rz = 0
): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    m.castShadow = false;
    parent.add(m);
    return m;
}

function addCyl(
    parent: THREE.Object3D,
    mat: THREE.Material,
    rt: number, rb: number, len: number, segs: number,
    x: number, y: number, z: number,
    rx = Math.PI / 2, ry = 0, rz = 0
): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, len, segs), mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    m.castShadow = false;
    parent.add(m);
    return m;
}

/**
 * All weapons are built in local grip-space:
 *  - Origin (0, 0, 0) = primary hand grip center
 *  - +Z = barrel / forward aiming direction
 *  - +Y = up
 */
export const WeaponModels = {
    createWeapon(id: HoldableID): WeaponModelResult {
        const group = new THREE.Group();
        group.name = `weapon_${id}`;
        let muzzleOffset = new THREE.Vector3(0, 0.08, 0.75);
        let holdStyle = WeaponHoldStyle.TWO_HAND_RIFLE;

        switch (id) {
            case WeaponID.SMG: {
                holdStyle = WeaponHoldStyle.TWO_HAND_RIFLE;
                // Compact tactical SMG (MP5 / UMP silhouette)
                addBox(group, W_MAT.darkSteel, 0.085, 0.12, 0.44, 0, 0.08, 0.12);     // Receiver
                addBox(group, W_MAT.polymer, 0.075, 0.09, 0.22, 0, 0.06, 0.36);       // Handguard
                addCyl(group, W_MAT.gunmetal, 0.022, 0.024, 0.20, 7, 0, 0.085, 0.52); // Barrel + suppressor/shroud
                addBox(group, W_MAT.polymer, 0.06, 0.16, 0.08, 0, -0.04, 0.0, 0.22);  // Pistol grip
                addBox(group, W_MAT.darkSteel, 0.055, 0.26, 0.07, 0, -0.07, 0.24, 0.14); // Curved magazine
                addBox(group, W_MAT.polymer, 0.05, 0.05, 0.26, 0, 0.08, -0.22);       // Collapsible stock rail
                addBox(group, W_MAT.polymer, 0.065, 0.14, 0.05, 0, 0.05, -0.35);      // Buttpad
                addBox(group, W_MAT.gunmetal, 0.04, 0.05, 0.08, 0, 0.16, 0.10);       // Compact sight
                muzzleOffset.set(0, 0.085, 0.64);
                break;
            }

            case WeaponID.SHOTGUN: {
                holdStyle = WeaponHoldStyle.TWO_HAND_RIFLE;
                // Pump-action tactical / hunting shotgun
                addBox(group, W_MAT.darkSteel, 0.09, 0.12, 0.32, 0, 0.07, 0.12);      // Receiver
                addCyl(group, W_MAT.gunmetal, 0.026, 0.028, 0.68, 8, 0, 0.11, 0.58);  // Top barrel
                addCyl(group, W_MAT.darkSteel, 0.022, 0.022, 0.56, 8, 0, 0.055, 0.52);// Under-barrel ammo tube
                addBox(group, W_MAT.wood, 0.085, 0.08, 0.24, 0, 0.05, 0.46);          // Wooden pump forend
                addBox(group, W_MAT.wood, 0.075, 0.11, 0.36, 0, 0.01, -0.18, -0.18);  // Wooden stock
                addBox(group, W_MAT.polymer, 0.08, 0.15, 0.04, 0, -0.02, -0.36);      // Rubber buttpad
                muzzleOffset.set(0, 0.11, 0.94);
                break;
            }

            case WeaponID.RIFLE: {
                holdStyle = WeaponHoldStyle.TWO_HAND_RIFLE;
                // Tactical assault rifle / carbine
                addBox(group, W_MAT.darkSteel, 0.085, 0.13, 0.42, 0, 0.08, 0.12);     // Upper/lower receiver
                addBox(group, W_MAT.polymer, 0.08, 0.095, 0.36, 0, 0.085, 0.48);      // Railed handguard
                addCyl(group, W_MAT.gunmetal, 0.022, 0.024, 0.36, 8, 0, 0.09, 0.78);  // Long barrel
                addCyl(group, W_MAT.darkSteel, 0.032, 0.028, 0.08, 6, 0, 0.09, 0.96); // Muzzle brake
                addBox(group, W_MAT.polymer, 0.06, 0.16, 0.08, 0, -0.04, 0.0, 0.25);  // Pistol grip
                addBox(group, W_MAT.gunmetal, 0.055, 0.25, 0.09, 0, -0.08, 0.23, 0.18); // Banana magazine
                addBox(group, W_MAT.polymer, 0.075, 0.12, 0.32, 0, 0.06, -0.24);      // Tactical stock
                addCyl(group, W_MAT.darkSteel, 0.032, 0.032, 0.22, 8, 0, 0.185, 0.14);// Optic scope
                muzzleOffset.set(0, 0.09, 1.02);
                break;
            }

            case WeaponID.PISTOL: {
                holdStyle = WeaponHoldStyle.ONE_HAND_PISTOL;
                // Tactical 9mm semi-auto pistol
                addBox(group, W_MAT.gunmetal, 0.06, 0.08, 0.32, 0, 0.09, 0.11);       // Slide
                addBox(group, W_MAT.polymer, 0.055, 0.05, 0.26, 0, 0.04, 0.09);       // Lower frame
                addBox(group, W_MAT.polymer, 0.055, 0.15, 0.08, 0, -0.04, -0.01, 0.24);// Grip
                addBox(group, W_MAT.darkSteel, 0.02, 0.02, 0.03, 0, 0.135, 0.24);     // Front sight
                muzzleOffset.set(0, 0.09, 0.29);
                break;
            }

            case WeaponID.REVOLVER: {
                holdStyle = WeaponHoldStyle.ONE_HAND_PISTOL;
                // Heavy Magnum Revolver
                addBox(group, W_MAT.chrome, 0.06, 0.09, 0.16, 0, 0.08, 0.08);         // Frame
                addCyl(group, W_MAT.gunmetal, 0.048, 0.048, 0.10, 7, 0, 0.09, 0.11);  // Rotating cylinder
                addBox(group, W_MAT.chrome, 0.048, 0.065, 0.28, 0, 0.105, 0.28);      // Vented heavy barrel
                addBox(group, W_MAT.wood, 0.058, 0.15, 0.08, 0, -0.03, -0.02, 0.35);  // Curved wood grip
                muzzleOffset.set(0, 0.105, 0.44);
                break;
            }

            case WeaponID.GRENADE: {
                holdStyle = WeaponHoldStyle.THROWABLE;
                // Fragmentation grenade
                const body = new THREE.Mesh(new THREE.DodecahedronGeometry(0.11, 0), W_MAT.olive);
                body.scale.set(0.9, 1.15, 0.9);
                body.position.set(0, 0.02, 0.04);
                body.castShadow = true;
                group.add(body);
                addCyl(group, W_MAT.gunmetal, 0.035, 0.04, 0.06, 6, 0, 0.14, 0.04, 0, 0, 0); // Fuse cap
                addBox(group, W_MAT.brass, 0.025, 0.12, 0.02, 0.05, 0.08, 0.04, 0, 0, -0.2); // Lever spoon
                muzzleOffset.set(0, 0.05, 0.16);
                break;
            }

            case WeaponID.MOLOTOV: {
                holdStyle = WeaponHoldStyle.THROWABLE;
                // Molotov cocktail bottle
                addCyl(group, W_MAT.glassAmber, 0.075, 0.08, 0.22, 7, 0, 0.0, 0.04, 0, 0, 0);  // Bottle body
                addCyl(group, W_MAT.glassAmber, 0.028, 0.055, 0.11, 7, 0, 0.16, 0.04, 0, 0, 0);// Bottle neck
                addBox(group, W_MAT.clothRag, 0.04, 0.11, 0.04, 0, 0.24, 0.04, 0.15, 0, 0.2);  // Cloth wick
                const flame = new THREE.Mesh(new THREE.DodecahedronGeometry(0.055, 0), W_MAT.glowFire);
                flame.position.set(0.02, 0.30, 0.05);
                group.add(flame);
                muzzleOffset.set(0, 0.15, 0.18);
                break;
            }

            case WeaponID.FLASHBANG: {
                holdStyle = WeaponHoldStyle.THROWABLE;
                // Cylindrical tactical stun grenade
                addCyl(group, W_MAT.gunmetal, 0.065, 0.065, 0.22, 8, 0, 0.02, 0.04, 0, 0, 0);
                addCyl(group, W_MAT.yellowBand, 0.068, 0.068, 0.035, 8, 0, 0.06, 0.04, 0, 0, 0);
                addCyl(group, W_MAT.darkSteel, 0.035, 0.04, 0.05, 6, 0, 0.15, 0.04, 0, 0, 0);
                muzzleOffset.set(0, 0.05, 0.16);
                break;
            }

            case WeaponID.MINIGUN: {
                holdStyle = WeaponHoldStyle.HEAVY_UNDERSLUNG;
                // Rotary 6-barrel Gatling Minigun
                addCyl(group, W_MAT.darkSteel, 0.14, 0.14, 0.34, 8, 0, 0.04, 0.10);   // Motor housing
                addCyl(group, W_MAT.olive, 0.13, 0.13, 0.22, 8, 0.14, -0.06, 0.08, 0, 0, Math.PI / 2); // Side ammo drum
                // 6 rotary barrels
                const barrelRingR = 0.072;
                for (let i = 0; i < 6; i++) {
                    const a = (i / 6) * Math.PI * 2;
                    addCyl(
                        group,
                        W_MAT.gunmetal,
                        0.02, 0.02, 0.72, 6,
                        Math.cos(a) * barrelRingR,
                        0.04 + Math.sin(a) * barrelRingR,
                        0.60
                    );
                }
                // Barrel clamp rings
                addCyl(group, W_MAT.chrome, 0.105, 0.105, 0.04, 8, 0, 0.04, 0.50);
                addCyl(group, W_MAT.chrome, 0.105, 0.105, 0.04, 8, 0, 0.04, 0.84);
                // Top chainsaw carry handle
                addBox(group, W_MAT.polymer, 0.04, 0.12, 0.04, 0, 0.20, 0.28);
                addBox(group, W_MAT.polymer, 0.22, 0.04, 0.04, 0, 0.25, 0.28);
                addBox(group, W_MAT.polymer, 0.06, 0.16, 0.07, 0, 0.02, -0.10, 0.15); // Rear grip
                muzzleOffset.set(0, 0.04, 0.98);
                break;
            }

            case WeaponID.FLAMETHROWER: {
                holdStyle = WeaponHoldStyle.TWO_HAND_RIFLE;
                // Industrial Flamethrower with dual pressurized fuel tanks
                addBox(group, W_MAT.darkSteel, 0.11, 0.13, 0.46, 0, 0.07, 0.16);      // Main chassis
                addCyl(group, W_MAT.redTank, 0.075, 0.075, 0.34, 8, -0.09, -0.02, 0.26); // Right fuel tank
                addCyl(group, W_MAT.redTank, 0.075, 0.075, 0.34, 8, 0.09, -0.02, 0.26);  // Left fuel tank
                addCyl(group, W_MAT.orangeAccent, 0.04, 0.045, 0.44, 8, 0, 0.09, 0.60);  // Flame projector tube
                addCyl(group, W_MAT.gunmetal, 0.058, 0.045, 0.12, 8, 0, 0.09, 0.84);     // Nozzle shroud
                const pilot = new THREE.Mesh(new THREE.OctahedronGeometry(0.045, 0), W_MAT.glowFire);
                pilot.position.set(0, 0.04, 0.88);
                group.add(pilot);
                addBox(group, W_MAT.polymer, 0.06, 0.15, 0.08, 0, -0.04, -0.02, 0.2); // Grip
                muzzleOffset.set(0, 0.09, 0.94);
                break;
            }

            case WeaponID.ARC_CANNON: {
                holdStyle = WeaponHoldStyle.TWO_HAND_RIFLE;
                // Sci-Fi Tesla / Arc Cannon
                addBox(group, W_MAT.darkSteel, 0.13, 0.16, 0.48, 0, 0.08, 0.16);      // Heavy chassis
                addBox(group, W_MAT.glowCyan, 0.09, 0.09, 0.22, 0, 0.10, 0.20);       // Glowing capacitor core
                // Copper induction coils along barrel
                for (let i = 0; i < 3; i++) {
                    addCyl(group, W_MAT.copper, 0.085, 0.085, 0.055, 8, 0, 0.09, 0.46 + i * 0.13);
                }
                // Twin emitter rails
                addBox(group, W_MAT.chrome, 0.03, 0.04, 0.48, -0.055, 0.09, 0.64);
                addBox(group, W_MAT.chrome, 0.03, 0.04, 0.48, 0.055, 0.09, 0.64);
                const emitter = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), W_MAT.glowCyan);
                emitter.position.set(0, 0.09, 0.88);
                group.add(emitter);
                addBox(group, W_MAT.polymer, 0.06, 0.16, 0.08, 0, -0.04, -0.02, 0.2); // Grip
                addBox(group, W_MAT.gunmetal, 0.09, 0.13, 0.22, 0, 0.06, -0.18);      // Heavy rear battery stock
                muzzleOffset.set(0, 0.09, 0.94);
                break;
            }

            case WeaponID.CRYO_CANNON: {
                holdStyle = WeaponHoldStyle.TWO_HAND_RIFLE;
                // Industrial Liquid-Nitrogen Cryo Cannon (twin frosted blue canisters + flared cryo nozzle)
                const cryoTankMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.55 });
                const frostRimMat = new THREE.MeshStandardMaterial({ color: 0xcffafe, emissive: 0x38bdf8, emissiveIntensity: 0.55, roughness: 0.25 });
                addBox(group, W_MAT.darkSteel, 0.12, 0.14, 0.48, 0, 0.08, 0.16);       // Main chassis
                // Twin pressurized liquid-nitrogen canisters on sides
                addCyl(group, cryoTankMat, 0.072, 0.072, 0.38, 8, -0.095, -0.01, 0.24);
                addCyl(group, cryoTankMat, 0.072, 0.072, 0.38, 8, 0.095, -0.01, 0.24);
                // Top brass pressure gauge & cryo valve
                addCyl(group, W_MAT.brass, 0.038, 0.038, 0.04, 8, 0, 0.17, 0.22, 0, 0, 0);
                // Frosted barrel + 3 glowing cyan cryo-cooling fins
                addCyl(group, W_MAT.chrome, 0.042, 0.048, 0.48, 8, 0, 0.09, 0.60);
                for (let i = 0; i < 3; i++) {
                    addCyl(group, frostRimMat, 0.078, 0.078, 0.035, 8, 0, 0.09, 0.46 + i * 0.11);
                }
                // Flared cryogenic diffuser cone nozzle
                addCyl(group, W_MAT.gunmetal, 0.095, 0.052, 0.16, 8, 0, 0.09, 0.86);
                const cryoCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.052, 0), W_MAT.glowCyan);
                cryoCore.position.set(0, 0.09, 0.90);
                group.add(cryoCore);
                // Grip & rear cryo stock
                addBox(group, W_MAT.polymer, 0.06, 0.16, 0.08, 0, -0.04, -0.02, 0.2);
                addBox(group, W_MAT.gunmetal, 0.085, 0.12, 0.20, 0, 0.06, -0.17);
                muzzleOffset.set(0, 0.09, 0.96);
                break;
            }

            case ToolID.RADIO: {
                holdStyle = WeaponHoldStyle.RADIO;
                // Military Walkie-Talkie matching Robban.jpg
                addBox(group, W_MAT.olive, 0.09, 0.20, 0.06, 0, 0.06, 0.04);          // Body
                addBox(group, W_MAT.darkSteel, 0.07, 0.07, 0.015, 0, 0.09, 0.072);    // Speaker grille
                addCyl(group, W_MAT.darkSteel, 0.008, 0.012, 0.26, 6, 0.03, 0.26, 0.04, 0, 0, 0); // Antenna
                const led = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.02), W_MAT.glowGreen);
                led.position.set(-0.025, 0.14, 0.072);
                group.add(led);
                muzzleOffset.set(0, 0.20, 0.10);
                break;
            }

            default: {
                holdStyle = WeaponHoldStyle.ONE_HAND_PISTOL;
                addBox(group, W_MAT.gunmetal, 0.07, 0.09, 0.35, 0, 0.08, 0.12);
                muzzleOffset.set(0, 0.08, 0.32);
                break;
            }
        }

        const barrelTip = new THREE.Object3D();
        barrelTip.name = 'weaponMuzzleTip';
        barrelTip.position.copy(muzzleOffset);
        group.add(barrelTip);

        group.userData.weaponId = id;
        group.userData.holdStyle = holdStyle;
        group.userData.muzzleOffset = muzzleOffset;

        return { mesh: group, muzzleOffset, holdStyle };
    }
};
