import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

// Minimal Node.js browser shims required before importing modules that touch AssetLoader / GLTFExporter
if (typeof (globalThis as any).document === 'undefined') {
    (globalThis as any).document = {
        createElement: () => {
            const c: any = {
                width: 16,
                height: 16,
                addEventListener: () => {},
                removeEventListener: () => {},
            };
            c.getContext = () => {
                const base: Record<string, any> = {
                    canvas: c,
                    fillStyle: '',
                    strokeStyle: '',
                    lineWidth: 1,
                    globalAlpha: 1,
                    createLinearGradient: () => ({ addColorStop: () => {} }),
                    createRadialGradient: () => ({ addColorStop: () => {} }),
                    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
                };
                return new Proxy(base, {
                    get(target, prop) {
                        if (prop in target) return target[prop as string];
                        return () => {};
                    }
                });
            };
            return c;
        },
        createElementNS: (_ns: string, _name: string) => ({
            addEventListener: () => {},
            removeEventListener: () => {},
            style: {},
        }),
    };
}

if (typeof (globalThis as any).FileReader === 'undefined') {
    (globalThis as any).FileReader = class NodeFileReader {
        result: ArrayBuffer | null = null;
        onloadend: (() => void) | null = null;
        onerror: ((err: any) => void) | null = null;
        readAsArrayBuffer(blob: Blob) {
            blob.arrayBuffer()
                .then((buf) => {
                    this.result = buf;
                    if (this.onloadend) this.onloadend();
                })
                .catch((err) => {
                    if (this.onerror) this.onerror(err);
                });
        }
    };
}

const exporter = new GLTFExporter();
const OUT_ROOT = path.resolve(process.cwd(), 'public/assets/models');

async function exportObjectToGLB(obj: THREE.Object3D, relPath: string): Promise<number> {
    const outPath = path.join(OUT_ROOT, relPath);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    obj.traverse((child) => {
        child.visible = true;
    });
    obj.updateMatrixWorld(true);

    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
        exporter.parse(
            obj,
            (result) => {
                if (result instanceof ArrayBuffer) {
                    resolve(result);
                } else {
                    reject(new Error(`Expected ArrayBuffer for ${relPath}`));
                }
            },
            (err) => reject(err),
            { binary: true }
        );
    });

    const nodeBuf = Buffer.from(buffer);
    fs.writeFileSync(outPath, nodeBuf);
    return nodeBuf.byteLength;
}

async function main() {
    const { CharacterModels } = await import('../src/utils/assets/models/CharacterModels');
    const { WeaponModels } = await import('../src/utils/assets/models/WeaponModels');
    const { ZombieModels } = await import('../src/utils/assets/models/ZombieModels');
    const { BossModels } = await import('../src/utils/assets/models/BossModels');
    const { FAMILY_MEMBERS, PLAYER_CHARACTER, BOSSES, ZOMBIE_TYPES } = await import('../src/content/constants');
    const { ToolID, WeaponID } = await import('../src/entities/player/CombatTypes');
    const { EnemyType } = await import('../src/entities/enemies/EnemyTypes');

    let count = 0;
    let totalBytes = 0;

    // 1. Characters (Robert + 4 Human Family Members)
    const chars = [
        { name: 'robert', data: PLAYER_CHARACTER },
        ...FAMILY_MEMBERS.filter((m) => m.race === 'human').map((m) => ({
            name: m.name.toLowerCase(),
            data: m
        }))
    ];
    for (const c of chars) {
        const mesh = CharacterModels.createFamilyMember(c.data);
        const bytes = await exportObjectToGLB(mesh, `characters/${c.name}.glb`);
        count++;
        totalBytes += bytes;
    }

    // 2. Weapons + Radio
    const weaponEntries: [string, number][] = [
        ['smg', WeaponID.SMG],
        ['shotgun', WeaponID.SHOTGUN],
        ['rifle', WeaponID.RIFLE],
        ['pistol', WeaponID.PISTOL],
        ['revolver', WeaponID.REVOLVER],
        ['grenade', WeaponID.GRENADE],
        ['molotov', WeaponID.MOLOTOV],
        ['flashbang', WeaponID.FLASHBANG],
        ['minigun', WeaponID.MINIGUN],
        ['flamethrower', WeaponID.FLAMETHROWER],
        ['arc_cannon', WeaponID.ARC_CANNON],
        ['radio', ToolID.RADIO],
    ];
    for (const [name, id] of weaponEntries) {
        const res = WeaponModels.createWeapon(id as any);
        const bytes = await exportObjectToGLB(res.mesh, `weapons/${name}.glb`);
        count++;
        totalBytes += bytes;
    }

    // 3. Zombies (grounded at y = 0 for standalone GLB viewing)
    const zombieEntries: [string, number][] = [
        ['walker', EnemyType.WALKER],
        ['runner', EnemyType.RUNNER],
        ['tank', EnemyType.TANK],
        ['bloater', EnemyType.BLOATER],
    ];
    for (const [name, type] of zombieEntries) {
        const z = ZombieModels.createZombie(type, ZOMBIE_TYPES[type]);
        const ash = z.getObjectByName('AshPile');
        if (ash) z.remove(ash);
        z.position.y = 1.0 * (ZOMBIE_TYPES[type].scale || 1.0);
        const bytes = await exportObjectToGLB(z, `zombies/${name}.glb`);
        count++;
        totalBytes += bytes;
    }

    // 4. Bosses (grounded at y = 0 for standalone GLB viewing)
    const bossNames = ['boss_0_frost', 'boss_1_banshee', 'boss_2_voltaic', 'boss_3_warden'];
    for (let i = 0; i < bossNames.length; i++) {
        const b = BossModels.createBoss('Boss', BOSSES[i]);
        b.position.y = 1.0 * (BOSSES[i].scale || 3.0);
        const bytes = await exportObjectToGLB(b, `bosses/${bossNames[i]}.glb`);
        count++;
        totalBytes += bytes;
    }

    console.log(`[export-glb] Exported ${count} GLB files (${(totalBytes / 1024).toFixed(1)} KB total) to ${OUT_ROOT}`);
}

main().catch((err) => {
    console.error('[export-glb] Failed:', err);
    process.exit(1);
});
