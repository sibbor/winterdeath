import * as THREE from 'three';
import { WEAPONS, DEFAULT_MUZZLE } from '../content/weapons';
import { WeaponID, ToolID, HoldableID, EnemyAttackType } from '../entities/player/CombatTypes';
import { COLORS } from '../utils/ui/ColorUtils';

export type StudioParticleKind =
    | 'blood'
    | 'gore'
    | 'flame'
    | 'smoke'
    | 'spark'
    | 'electric'
    | 'splash'
    | 'frost'
    | 'tracer'
    | 'flash';

interface StudioParticle {
    mesh: THREE.Object3D;
    vel: THREE.Vector3;
    rotVel: THREE.Vector3;
    life: number;
    maxLife: number;
    gravity: number;
    drag: number;
    bounce: number;
    grow: number;
    startScale: number;
    maxOpacity: number;
    fadeOut: boolean;
    isSprite?: boolean;
}

/**
 * Generates the exact same soft radial billowing smoke texture used by Campfire smoke (MATERIALS.smoke).
 */
function createCampfireSmokeTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const c = size * 0.5;
    const grad = ctx.createRadialGradient(c, c, size * 0.04, c, c, c);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.92)');
    grad.addColorStop(0.38, 'rgba(235,240,248,0.52)');
    grad.addColorStop(0.72, 'rgba(200,208,220,0.16)');
    grad.addColorStop(1.0, 'rgba(180,188,200,0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
}

interface StudioRing {
    mesh: THREE.Mesh;
    life: number;
    maxLife: number;
    maxRadius: number;
    pulsate?: boolean;
    baseColor?: number;
}

interface StudioBolt {
    line: THREE.Line;
    life: number;
    maxLife: number;
}

interface StudioIcicle {
    mesh: THREE.Mesh;
    life: number;
    maxLife: number;
    targetHeight: number;
}

interface StudioBeamMesh {
    mesh: THREE.Mesh;
    life: number;
    maxLife: number;
}

/**
 * Shared glossy translucent Ice Crystal material for erupting icicles (Gårdsherren).
 */
export function createIceMaterial(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
        color: 0xbaf2ff,
        emissive: 0x1e88c8,
        emissiveIntensity: 0.55,
        roughness: 0.12,
        metalness: 0.18,
        transparent: true,
        opacity: 0.88,
        flatShading: true
    });
}

/**
 * Self-contained, clean-disposing 3D FX engine for the Model Viewer.
 * Reads the exact same WEAPONS muzzle profiles & gameplay FX aesthetics (gore physics,
 * volumetric fire/smoke, electric bolts, shockwaves, frost novas, splashes, tracers)
 * without interfering with the main game session's global FXSystem pools.
 */
export class StudioFX {
    private root = new THREE.Group();
    private particles: StudioParticle[] = [];
    private rings: StudioRing[] = [];
    private bolts: StudioBolt[] = [];
    private icicles: StudioIcicle[] = [];
    private beamMeshes: StudioBeamMesh[] = [];
    private targetRingGroup: THREE.Group;
    private targetRingFillMat: THREE.MeshBasicMaterial;
    private targetRingBorderMat: THREE.MeshBasicMaterial;
    private flashLight: THREE.PointLight;
    private flashLife = 0;
    private flashMaxLife = 0.1;
    private flashBaseIntensity = 0;

    // Shared geometries & materials (disposed cleanly on destroy)
    private geoBox = new THREE.BoxGeometry(1, 1, 1);
    private geoDod = new THREE.DodecahedronGeometry(0.5, 0);
    private geoIco = new THREE.IcosahedronGeometry(0.5, 1);
    private geoTracer = new THREE.BoxGeometry(0.04, 0.04, 0.65);
    private geoRing = new THREE.RingGeometry(0.75, 1.0, 32);
    private geoIcicle = new THREE.ConeGeometry(0.24, 1.0, 5);
    private geoBeamCyl = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
    private iceMat = createIceMaterial();
    private smokeTex = createCampfireSmokeTexture();

    constructor(scene: THREE.Scene) {
        this.geoRing.rotateX(-Math.PI * 0.5);
        this.geoIcicle.translate(0, 0.5, 0); // Base at y = 0 so scale.y erupts cleanly upward!
        this.geoBeamCyl.rotateX(Math.PI * 0.5); // Align along +Z for lookAt()

        // Persistent ground target circle (e.g. Gårdsherren FREEZE_JUMP landing zone)
        this.targetRingGroup = new THREE.Group();
        this.targetRingGroup.visible = false;
        const fillGeo = new THREE.CircleGeometry(1.0, 48);
        fillGeo.rotateX(-Math.PI * 0.5);
        this.targetRingFillMat = new THREE.MeshBasicMaterial({
            color: 0x44ccff,
            transparent: true,
            opacity: 0.22,
            side: THREE.DoubleSide,
            depthWrite: false
        });
        const fillMesh = new THREE.Mesh(fillGeo, this.targetRingFillMat);
        fillMesh.position.y = 0.03;

        const borderGeo = new THREE.RingGeometry(0.92, 1.0, 48);
        borderGeo.rotateX(-Math.PI * 0.5);
        this.targetRingBorderMat = new THREE.MeshBasicMaterial({
            color: 0xaaf4ff,
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });
        const borderMesh = new THREE.Mesh(borderGeo, this.targetRingBorderMat);
        borderMesh.position.y = 0.04;
        this.targetRingGroup.add(fillMesh, borderMesh);
        this.root.add(this.targetRingGroup);

        this.flashLight = new THREE.PointLight(0xffaa44, 0, 14, 1.6);
        this.flashLight.position.set(0, 1.5, 0);
        this.root.add(this.flashLight);
        scene.add(this.root);
    }

    public setTargetRing(visible: boolean, radius = 3.8, colorHex = 0x55ddff, pulse = 0.5) {
        this.targetRingGroup.visible = visible;
        if (!visible) return;
        this.targetRingGroup.scale.setScalar(radius);
        this.targetRingFillMat.color.setHex(colorHex);
        this.targetRingFillMat.opacity = 0.16 + pulse * 0.16;
        this.targetRingBorderMat.color.setHex(pulse > 0.5 ? 0xffffff : colorHex);
        this.targetRingBorderMat.opacity = 0.65 + pulse * 0.35;
    }

    public triggerFlashLight(x: number, y: number, z: number, color: number, intensity: number, duration = 0.12) {
        this.flashLight.position.set(x, y, z);
        this.flashLight.color.setHex(color);
        this.flashLight.intensity = intensity;
        this.flashBaseIntensity = intensity;
        this.flashLife = duration;
        this.flashMaxLife = duration;
    }

    public spawnParticle(
        kind: StudioParticleKind,
        x: number, y: number, z: number,
        vx: number, vy: number, vz: number,
        colorHex?: number,
        scale = 0.15,
        life = 0.7
    ) {
        if (this.particles.length > 260) {
            const oldest = this.particles.shift();
            if (oldest) {
                this.root.remove(oldest.mesh);
                ((oldest.mesh as any).material as THREE.Material).dispose();
            }
        }

        let geo: THREE.BufferGeometry = this.geoDod;
        let color = colorHex ?? 0xffffff;
        let gravity = -16;
        let drag = 0.98;
        let bounce = 0.35;
        let grow = 0;
        let additive = false;
        let emissive = 0x000000;
        let emissiveIntensity = 0;
        let opacity = 1.0;

        switch (kind) {
            case 'blood':
                geo = this.geoDod;
                color = colorHex ?? 0x8c0c12;
                gravity = -22;
                bounce = 0.15;
                break;
            case 'gore':
                geo = this.geoBox;
                color = colorHex ?? 0x7a1014;
                gravity = -26;
                bounce = 0.42;
                break;
            case 'flame':
                geo = this.geoDod;
                color = colorHex ?? 0xff7711;
                emissive = 0xff4400;
                emissiveIntensity = 1.6;
                gravity = 3.2; // Rises!
                drag = 0.95;
                grow = 1.1;
                additive = true;
                opacity = 0.88;
                break;
            case 'smoke': {
                // Exact Campfire soft billowing radial billboard sprite (matches CAMPFIRE_SMOKE in FXSystem!)
                const smMat = new THREE.SpriteMaterial({
                    map: this.smokeTex || undefined,
                    color: colorHex ?? 0x484c54,
                    transparent: true,
                    opacity: 0.36,
                    depthWrite: false
                });
                const sprite = new THREE.Sprite(smMat);
                sprite.position.set(x, y, z);
                const s0 = scale * 2.2;
                sprite.scale.set(s0, s0, 1);
                this.root.add(sprite);
                this.particles.push({
                    mesh: sprite,
                    vel: new THREE.Vector3(vx, vy, vz),
                    rotVel: new THREE.Vector3(0, 0, 0),
                    life,
                    maxLife: life,
                    gravity: 0.35,
                    drag: 0.96,
                    bounce: 0,
                    grow: 2.2,
                    startScale: s0,
                    maxOpacity: 0.36,
                    fadeOut: true,
                    isSprite: true
                });
                return;
            }
            case 'spark':
                geo = this.geoBox;
                color = colorHex ?? 0xffdd55;
                emissive = color;
                emissiveIntensity = 2.0;
                gravity = -18;
                bounce = 0.55;
                additive = true;
                break;
            case 'electric':
                geo = this.geoDod;
                color = colorHex ?? 0x55eeff;
                emissive = 0x00ddff;
                emissiveIntensity = 2.4;
                gravity = 0;
                drag = 0.90;
                additive = true;
                break;
            case 'splash':
                geo = this.geoDod;
                color = colorHex ?? 0xcceeff;
                gravity = -19;
                bounce = 0.1;
                opacity = 0.85;
                break;
            case 'frost':
                geo = this.geoDod;
                color = colorHex ?? 0x88e6ff;
                emissive = 0x2299dd;
                emissiveIntensity = 1.2;
                gravity = -6;
                grow = 0.6;
                opacity = 0.85;
                break;
            case 'tracer':
                geo = this.geoTracer;
                color = colorHex ?? 0xffee88;
                emissive = 0xffcc33;
                emissiveIntensity = 2.2;
                gravity = 0;
                drag = 1.0;
                additive = true;
                break;
            case 'flash':
                geo = this.geoIco;
                color = colorHex ?? 0xffffff;
                emissive = color;
                emissiveIntensity = 2.5;
                gravity = 0;
                grow = 3.5;
                additive = true;
                opacity = 0.95;
                break;
        }

        const mat = new THREE.MeshStandardMaterial({
            color,
            emissive,
            emissiveIntensity,
            roughness: 0.6,
            metalness: 0.1,
            transparent: opacity < 1.0 || additive || true,
            opacity,
            blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
            depthWrite: !additive && opacity >= 0.99,
            flatShading: true
        });

        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(x, y, z);
        if (kind === 'tracer') {
            mesh.scale.set(scale, scale, scale);
            mesh.lookAt(x + vx, y + vy, z + vz);
        } else if (kind === 'gore') {
            mesh.scale.set(scale * (0.7 + Math.random() * 0.8), scale * (0.6 + Math.random() * 0.7), scale * (0.7 + Math.random() * 0.8));
        } else {
            mesh.scale.setScalar(scale);
        }
        this.root.add(mesh);

        this.particles.push({
            mesh,
            vel: new THREE.Vector3(vx, vy, vz),
            rotVel: new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10),
            life,
            maxLife: life,
            gravity,
            drag,
            bounce,
            grow,
            startScale: scale,
            maxOpacity: opacity,
            fadeOut: true
        });
    }

    public spawnRing(x: number, y: number, z: number, colorHex: number, maxRadius: number, life = 0.45, pulsate = false) {
        const mat = new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0.9,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false
        });
        const mesh = new THREE.Mesh(this.geoRing, mat);
        mesh.position.set(x, y, z);
        mesh.scale.setScalar(0.18);
        this.root.add(mesh);
        this.rings.push({ mesh, life, maxLife: life, maxRadius, pulsate, baseColor: colorHex });
    }

    public spawnElectricBolt(start: THREE.Vector3, end: THREE.Vector3, colorHex = 0x55eeff, life = 0.12) {
        const segs = 7;
        const pts = new Float32Array((segs + 1) * 3);
        for (let i = 0; i <= segs; i++) {
            const t = i / segs;
            const jitter = (i === 0 || i === segs) ? 0 : 0.24;
            pts[i * 3] = THREE.MathUtils.lerp(start.x, end.x, t) + (Math.random() - 0.5) * jitter;
            pts[i * 3 + 1] = THREE.MathUtils.lerp(start.y, end.y, t) + (Math.random() - 0.5) * jitter;
            pts[i * 3 + 2] = THREE.MathUtils.lerp(start.z, end.z, t) + (Math.random() - 0.5) * jitter;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
        const mat = new THREE.LineBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0.95,
            blending: THREE.AdditiveBlending
        });
        const line = new THREE.Line(geo, mat);
        this.root.add(line);
        this.bolts.push({ line, life, maxLife: life });
    }

    // --- HIGH-LEVEL STUDIO BURSTS (Matching Gameplay FX!) ---

    public spawnBloodBurst(x: number, y: number, z: number, count = 18, explosive = false) {
        for (let i = 0; i < count; i++) {
            const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
            const spd = explosive ? (2.8 + Math.random() * 5.8) : (1.5 + Math.random() * 4.2);
            const vy = explosive ? (3.5 + Math.random() * 6.0) : (1.8 + Math.random() * 3.8);
            this.spawnParticle('blood', x + (Math.random() - 0.5) * 0.3, y, z + (Math.random() - 0.5) * 0.3, Math.cos(ang) * spd, vy, Math.sin(ang) * spd, i % 3 === 0 ? 0xb51218 : 0x8c0b12, 0.08 + Math.random() * 0.09, 0.65 + Math.random() * 0.45);
        }
    }

    /**
     * 1:1 Mass-conserving gib / explosion gore burst:
     * - Scales chunk COUNT with bodyWeightKg (more chunks for Bosses so chunks stay realistic 1:1 size!)
     * - On explosion (isExploded=true), blasts chunks & blood 360° UPWARD & OUTWARD (never downward!)
     */
    public spawnGibBurst(x: number, y: number, z: number, bodyWeightKg = 75, isExploded = false) {
        const weightRatio = Math.max(0.55, bodyWeightKg / 75.0);
        const goreCount = Math.round(Math.min(44, Math.max(11, weightRatio * 11.5)));
        const bloodCount = Math.round(Math.min(54, Math.max(22, goreCount * 1.45)));

        this.spawnBloodBurst(x, y, z, bloodCount, isExploded);

        // Realistic per-chunk scale (slightly larger for massive bodies, never giant blocks!)
        const baseChunkScale = Math.min(0.22, 0.12 + Math.cbrt(weightRatio) * 0.035);
        for (let i = 0; i < goreCount; i++) {
            const ang = (i / goreCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
            const spd = isExploded ? (3.6 + Math.random() * 5.6) : (1.8 + Math.random() * 4.4);
            // Strictly UPWARD & OUTWARD (360°), never downward!
            const vy = isExploded ? (4.5 + Math.random() * 5.8) : (2.6 + Math.random() * 4.4);
            const col = i % 4 === 0 ? 0xd0c6b0 : (i % 2 === 0 ? 0x8f1218 : 0x5c0a0e);
            const ox = (Math.random() - 0.5) * 0.5;
            const oy = (Math.random() - 0.2) * 0.8;
            const oz = (Math.random() - 0.5) * 0.5;
            this.spawnParticle('gore', x + ox, Math.max(0.35, y + oy), z + oz, Math.cos(ang) * spd, vy, Math.sin(ang) * spd, col, baseChunkScale * (0.72 + Math.random() * 0.55), 1.45 + Math.random() * 0.85);
        }
        this.triggerFlashLight(x, y, z, 0xff2222, 7.0, 0.16);
    }

    public spawnExplosion(x: number, y: number, z: number, radius = 3.2) {
        this.triggerFlashLight(x, y + 0.5, z, COLORS.FIRE_ORANGE.num, 18.0, 0.28);
        this.spawnRing(x, 0.08, z, 0xff8822, radius, 0.42);
        this.spawnParticle('flash', x, y, z, 0, 0.4, 0, 0xffdd88, 0.7, 0.18);
        for (let i = 0; i < 18; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 1.2 + Math.random() * 4.5;
            this.spawnParticle('flame', x, y, z, Math.cos(ang) * spd, 1.5 + Math.random() * 4.0, Math.sin(ang) * spd, i % 2 === 0 ? 0xff7711 : 0xffcc22, 0.35 + Math.random() * 0.35, 0.45 + Math.random() * 0.35);
        }
        for (let i = 0; i < 12; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 2.5 + Math.random() * 6.0;
            this.spawnParticle('spark', x, y, z, Math.cos(ang) * spd, 2.5 + Math.random() * 5.0, Math.sin(ang) * spd, 0xffee66, 0.06, 0.55 + Math.random() * 0.35);
        }
        for (let i = 0; i < 8; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 0.5 + Math.random() * 1.8;
            this.spawnParticle('smoke', x, y + 0.3, z, Math.cos(ang) * spd, 1.2 + Math.random() * 1.6, Math.sin(ang) * spd, 0x2a2d33, 0.45, 1.1 + Math.random() * 0.5);
        }
    }

    public spawnBurnTick(x: number, y: number, z: number, spread = 0.45, intensity = 1.0) {
        const ox = (Math.random() - 0.5) * spread;
        const oz = (Math.random() - 0.5) * spread;
        if (intensity > 0.05) {
            this.spawnParticle('flame', x + ox, y, z + oz, (Math.random() - 0.5) * 0.6, 1.0 + Math.random() * 1.6 * intensity, (Math.random() - 0.5) * 0.6, Math.random() > 0.4 ? 0xff6600 : 0xffbb22, (0.18 + Math.random() * 0.18) * (0.4 + 0.6 * intensity), 0.42);
            if (Math.random() > 0.6) {
                this.spawnParticle('spark', x + ox, y + 0.2, z + oz, (Math.random() - 0.5) * 2.0, 1.8 + Math.random() * 2.2, (Math.random() - 0.5) * 2.0, 0xffaa33, 0.045, 0.45);
            }
        }
        if (Math.random() > 0.45) {
            this.spawnParticle('smoke', x + ox, y + 0.35, z + oz, (Math.random() - 0.5) * 0.35, 0.9 + Math.random() * 0.9, (Math.random() - 0.5) * 0.35, 0x2c3038, 0.26, 0.95);
        }
    }

    /** Spawns flames & sparks distributed across the ENTIRE 3D bounding box of a burning model (head, torso, limbs). */
    public spawnBurnBox(box: THREE.Box3, intensity = 1.0) {
        const min = box.min;
        const max = box.max;
        const sx = Math.max(0.25, max.x - min.x);
        const sy = Math.max(0.25, max.y - min.y);
        const sz = Math.max(0.25, max.z - min.z);
        const count = intensity > 0.5 ? 3 : 2;
        for (let i = 0; i < count; i++) {
            const px = min.x + Math.random() * sx;
            const py = min.y + Math.random() * sy * 0.85;
            const pz = min.z + Math.random() * sz;
            if (intensity > 0.05) {
                this.spawnParticle('flame', px, py, pz, (Math.random() - 0.5) * 0.5, 1.1 + Math.random() * 1.7 * intensity, (Math.random() - 0.5) * 0.5, Math.random() > 0.4 ? 0xff6600 : 0xffbb22, (0.19 + Math.random() * 0.19) * (0.4 + 0.6 * intensity), 0.44);
                if (Math.random() > 0.55) {
                    this.spawnParticle('spark', px, py + 0.12, pz, (Math.random() - 0.5) * 2.0, 1.8 + Math.random() * 2.2, (Math.random() - 0.5) * 2.0, 0xffaa33, 0.045, 0.45);
                }
            }
        }
        if (Math.random() > 0.4) {
            const px = min.x + Math.random() * sx;
            const py = min.y + sy * 0.65;
            const pz = min.z + Math.random() * sz;
            this.spawnParticle('smoke', px, py, pz, (Math.random() - 0.5) * 0.35, 0.95 + Math.random() * 0.85, (Math.random() - 0.5) * 0.35, 0x2c3038, 0.28, 1.0);
        }
    }

    public spawnSmokeBox(box: THREE.Box3) {
        const min = box.min;
        const max = box.max;
        const px = min.x + Math.random() * Math.max(0.25, max.x - min.x);
        const py = min.y + Math.random() * Math.max(0.2, max.y - min.y) * 0.7 + 0.1;
        const pz = min.z + Math.random() * Math.max(0.25, max.z - min.z);
        this.spawnParticle('smoke', px, py, pz, (Math.random() - 0.5) * 0.35, 1.15 + Math.random() * 0.65, (Math.random() - 0.5) * 0.35, 0x484c54, 0.38 + Math.random() * 0.16, 2.2 + Math.random() * 0.4);
    }

    /** Spawns crackling electric arcs jumping across the ENTIRE 3D body of the electrocuted model (head, torso, arms, legs). */
    public spawnElectricBox(box: THREE.Box3) {
        const min = box.min;
        const max = box.max;
        const sx = Math.max(0.3, max.x - min.x);
        const sy = Math.max(0.3, max.y - min.y);
        const sz = Math.max(0.3, max.z - min.z);
        const bolts = 3;
        for (let i = 0; i < bolts; i++) {
            const s = new THREE.Vector3(
                min.x + Math.random() * sx,
                min.y + Math.random() * sy,
                min.z + Math.random() * sz
            );
            const e = new THREE.Vector3(
                min.x + Math.random() * sx,
                min.y + Math.random() * sy,
                min.z + Math.random() * sz
            );
            this.spawnElectricBolt(s, e, i % 2 === 0 ? 0x55eeff : 0xccffff, 0.11);
            this.spawnParticle('electric', s.x, s.y, s.z, (Math.random() - 0.5) * 3.2, 0.8 + Math.random() * 2.2, (Math.random() - 0.5) * 3.2, 0x77ffff, 0.06, 0.26);
        }
        const cx = (min.x + max.x) * 0.5;
        const cy = (min.y + max.y) * 0.5;
        const cz = (min.z + max.z) * 0.5;
        this.triggerFlashLight(cx, cy, cz, 0x44ddff, 6.0, 0.08);
    }

    public spawnSmokeTick(x: number, y: number, z: number, spread = 0.55) {
        const ox = (Math.random() - 0.5) * spread;
        const oz = (Math.random() - 0.5) * spread;
        // Exact Campfire smoke look: soft grey billboard rising gently & expanding smoothly
        this.spawnParticle('smoke', x + ox, y, z + oz, (Math.random() - 0.5) * 0.35, 1.15 + Math.random() * 0.65, (Math.random() - 0.5) * 0.35, 0x484c54, 0.38 + Math.random() * 0.16, 2.2 + Math.random() * 0.4);
    }

    public spawnElectricTick(x: number, y: number, z: number, spread = 0.55) {
        const s = new THREE.Vector3(x + (Math.random() - 0.5) * spread, y + (Math.random() - 0.5) * spread, z + (Math.random() - 0.5) * spread);
        const e = new THREE.Vector3(x + (Math.random() - 0.5) * spread * 1.8, y + (Math.random() - 0.5) * spread * 1.8, z + (Math.random() - 0.5) * spread * 1.8);
        this.spawnElectricBolt(s, e, 0x55eeff, 0.10);
        this.spawnParticle('electric', s.x, s.y, s.z, (Math.random() - 0.5) * 3.5, 1.0 + Math.random() * 2.5, (Math.random() - 0.5) * 3.5, 0x77ffff, 0.06, 0.28);
        this.triggerFlashLight(x, y, z, 0x44ddff, 5.0, 0.08);
    }

    public spawnSplashTick(x: number, y: number, z: number, count = 4) {
        this.spawnRing(x, 0.05, z, 0x88ccff, 1.8, 0.55);
        for (let i = 0; i < count; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 1.0 + Math.random() * 2.6;
            this.spawnParticle('splash', x, y, z, Math.cos(ang) * spd, 1.8 + Math.random() * 2.6, Math.sin(ang) * spd, 0xcceeff, 0.09 + Math.random() * 0.07, 0.55);
        }
    }

    /**
     * Gårdsherren FREEZE_JUMP landing impact:
     * Heavy thud shockwave + spraying ice crystal shards + billowing frost clouds
     * + ring of 16 glossy ice-material icicles erupting around the entire circle!
     */
    public spawnFrostBurst(x: number, y: number, z: number, radius = 3.8) {
        this.spawnRing(x, 0.08, z, 0x88f0ff, radius * 1.18, 0.55);
        this.spawnRing(x, 0.12, z, 0xffffff, radius * 0.92, 0.35);
        this.triggerFlashLight(x, y + 0.6, z, 0x77eeff, 16.0, 0.32);

        // 1. Spray of sharp ice crystal particles shooting outward
        for (let i = 0; i < 28; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 2.6 + Math.random() * 5.8;
            const col = i % 3 === 0 ? 0xffffff : (i % 2 === 0 ? 0x99eeff : 0x55ccff);
            this.spawnParticle('frost', x + Math.cos(ang) * 0.5, 0.25, z + Math.sin(ang) * 0.5, Math.cos(ang) * spd, 2.2 + Math.random() * 4.5, Math.sin(ang) * spd, col, 0.14 + Math.random() * 0.14, 0.85 + Math.random() * 0.4);
        }

        // 2. Thick billowing frost clouds expanding across the circle
        for (let i = 0; i < 16; i++) {
            const ang = (i / 16) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
            const r = radius * (0.25 + Math.random() * 0.65);
            const spd = 1.0 + Math.random() * 2.2;
            this.spawnParticle('smoke', x + Math.cos(ang) * r, 0.22, z + Math.sin(ang) * r, Math.cos(ang) * spd, 0.7 + Math.random() * 1.1, Math.sin(ang) * spd, 0xc8f4ff, 0.48 + Math.random() * 0.35, 1.35 + Math.random() * 0.5);
        }

        // 3. Erupting ring of jagged glossy 3D icicles around the ENTIRE circle perimeter!
        const icicleCount = 16;
        for (let i = 0; i < icicleCount; i++) {
            const ang = (i / icicleCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.12;
            const r = radius * (0.86 + Math.random() * 0.18);
            const targetH = 1.15 + Math.random() * 1.15;
            const mesh = new THREE.Mesh(this.geoIcicle, this.iceMat);
            mesh.position.set(x + Math.cos(ang) * r, 0.0, z + Math.sin(ang) * r);
            // Tilt slightly outward like shattered erupting ice spikes
            mesh.rotation.set(
                Math.sin(ang) * (0.18 + Math.random() * 0.16),
                Math.random() * Math.PI * 2,
                -Math.cos(ang) * (0.18 + Math.random() * 0.16)
            );
            const baseW = 0.75 + Math.random() * 0.55;
            mesh.scale.set(baseW, 0.05, baseW);
            this.root.add(mesh);
            this.icicles.push({ mesh, life: 1.85, maxLife: 1.85, targetHeight: targetH });
        }
    }

    /**
     * Frekvensen arm & hand electric crackles/sparks (runs during charge & active beam).
     */
    public spawnArmCrackles(lShoulder: THREE.Vector3, lHand: THREE.Vector3, rShoulder: THREE.Vector3, rHand: THREE.Vector3) {
        // Lightning arcs dancing along both arms & hands
        this.spawnElectricBolt(lShoulder, lHand, 0x66f0ff, 0.09);
        this.spawnElectricBolt(rShoulder, rHand, 0x66f0ff, 0.09);
        if (Math.random() > 0.35) {
            this.spawnElectricBolt(lHand, rHand, 0xffffff, 0.08);
        }
        // Sparks flying off both hands & forearms
        for (let i = 0; i < 3; i++) {
            const src = i % 2 === 0 ? lHand : rHand;
            this.spawnParticle('spark', src.x, src.y, src.z, (Math.random() - 0.5) * 4.5, 0.8 + Math.random() * 2.5, (Math.random() - 0.5) * 4.5, i === 0 ? 0xffffff : 0x55eeff, 0.055, 0.24);
        }
    }

    /**
     * Frekvensen ELECTRIC_BEAM:
     * ~10 converging electric beams from BOTH hands meeting at a blazing focal point,
     * merging into 1 thick composite main beam blasting straight forward!
     */
    public spawnCompositeElectricBeam(lHand: THREE.Vector3, rHand: THREE.Vector3, forwardDir: THREE.Vector3, length = 7.5) {
        // Convergence focal node ~1.4m in front of midpoint between both hands
        const mid = new THREE.Vector3().addVectors(lHand, rHand).multiplyScalar(0.5);
        const focal = mid.clone().addScaledVector(forwardDir, 1.45);
        const targetEnd = focal.clone().addScaledVector(forwardDir, length);

        // 1. 10 converging electric beams (5 from left hand + 5 from right hand) -> focal point!
        for (let i = 0; i < 5; i++) {
            const spreadL = new THREE.Vector3((Math.random() - 0.5) * 0.22, (Math.random() - 0.5) * 0.22, (Math.random() - 0.5) * 0.16);
            const spreadR = new THREE.Vector3((Math.random() - 0.5) * 0.22, (Math.random() - 0.5) * 0.22, (Math.random() - 0.5) * 0.16);
            this.spawnElectricBolt(lHand.clone().add(spreadL), focal, i % 2 === 0 ? 0x55eeff : 0xffffff, 0.10);
            this.spawnElectricBolt(rHand.clone().add(spreadR), focal, i % 2 === 0 ? 0x55eeff : 0xffffff, 0.10);
        }

        // 2. Blazing convergence core flash
        this.spawnParticle('flash', focal.x, focal.y, focal.z, 0, 0, 0, 0xaaeeff, 0.42, 0.09);
        this.triggerFlashLight(focal.x, focal.y, focal.z, 0x44ddff, 14.0, 0.12);

        // 3. Thick composite main beam (white-hot core + cyan plasma outer sheath) from focal -> target
        const beamMid = new THREE.Vector3().addVectors(focal, targetEnd).multiplyScalar(0.5);
        const coreMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.95,
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });
        const coreMesh = new THREE.Mesh(this.geoBeamCyl, coreMat);
        coreMesh.position.copy(beamMid);
        coreMesh.lookAt(targetEnd);
        coreMesh.scale.set(0.11, 0.11, length);
        this.root.add(coreMesh);
        this.beamMeshes.push({ mesh: coreMesh, life: 0.10, maxLife: 0.10 });

        const sheathMat = new THREE.MeshBasicMaterial({
            color: 0x33ddff,
            transparent: true,
            opacity: 0.55,
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });
        const sheathMesh = new THREE.Mesh(this.geoBeamCyl, sheathMat);
        sheathMesh.position.copy(beamMid);
        sheathMesh.lookAt(targetEnd);
        sheathMesh.scale.set(0.28, 0.28, length);
        this.root.add(sheathMesh);
        this.beamMeshes.push({ mesh: sheathMesh, life: 0.11, maxLife: 0.11 });

        // 4. Braided high-voltage lightning bolts wrapped around the thick composite beam
        for (let b = 0; b < 3; b++) {
            this.spawnElectricBolt(focal, targetEnd, b === 0 ? 0xffffff : 0x55eeff, 0.11);
        }
    }

    /**
     * Valvväktaren SCREECH: violently pulsating ground-level sonic ring!
     */
    public spawnScreechGroundRing(x: number, z: number, radius = 6.2, idx = 0) {
        const col = idx % 3 === 0 ? 0xff22aa : (idx % 3 === 1 ? 0xff66dd : 0xcc44ff);
        this.spawnRing(x, 0.06, z, col, radius, 0.72, true);
        this.triggerFlashLight(x, 1.4, z, col, 9.0, 0.16);
    }

    public spawnAttackImpactFX(attackType: EnemyAttackType, x: number, y: number, z: number, forwardDir: THREE.Vector3) {
        if (attackType === EnemyAttackType.SMASH) {
            this.spawnRing(x, 0.08, z, 0xddccaa, 3.2, 0.45);
            for (let i = 0; i < 12; i++) {
                const ang = Math.random() * Math.PI * 2;
                this.spawnParticle('smoke', x + Math.cos(ang) * 0.5, 0.2, z + Math.sin(ang) * 0.5, Math.cos(ang) * 3.5, 1.5 + Math.random() * 2.0, Math.sin(ang) * 3.5, 0x8c8478, 0.28, 0.65);
            }
        } else if (attackType === EnemyAttackType.FREEZE_JUMP) {
            this.spawnFrostBurst(x, 0.3, z, 4.2);
        } else if (attackType === EnemyAttackType.SCREECH) {
            this.spawnRing(x, y + 1.4, z, 0xff33aa, 4.8, 0.55);
            this.triggerFlashLight(x, y + 1.4, z, 0xff33aa, 9.0, 0.25);
        } else if (attackType === EnemyAttackType.ELECTRIC_BEAM) {
            const start = new THREE.Vector3(x, y + 1.5, z);
            const end = start.clone().addScaledVector(forwardDir, 6.0);
            this.spawnElectricBolt(start, end, 0x55eeff, 0.14);
            this.spawnElectricBolt(start, end.clone().add(new THREE.Vector3(0.3, 0.1, -0.2)), 0xffffff, 0.10);
            this.triggerFlashLight(start.x, start.y, start.z, 0x00ddff, 10.0, 0.14);
        } else if (attackType === EnemyAttackType.MAGNETIC_CHAIN) {
            const start = new THREE.Vector3(x, y + 1.3, z);
            const end = start.clone().addScaledVector(forwardDir, 5.5);
            this.spawnElectricBolt(start, end, 0xff8833, 0.14);
            for (let i = 0; i < 6; i++) {
                this.spawnParticle('spark', start.x + forwardDir.x * (1 + i * 0.7), start.y, start.z + forwardDir.z * (1 + i * 0.7), (Math.random() - 0.5) * 2.5, 1.5, (Math.random() - 0.5) * 2.5, 0xffaa44, 0.06, 0.35);
            }
        } else if (attackType === EnemyAttackType.EXPLODE) {
            this.spawnExplosion(x, y + 0.8, z, 4.2);
            this.spawnGibBurst(x, y + 0.8, z, 150, true);
        } else if (attackType === EnemyAttackType.BITE) {
            // Spray blood forward directly from the zombie's mouth!
            const mx = x + forwardDir.x * 0.55;
            const my = y + 1.52;
            const mz = z + forwardDir.z * 0.55;
            for (let i = 0; i < 14; i++) {
                const vx = forwardDir.x * (2.6 + Math.random() * 3.5) + (Math.random() - 0.5) * 2.2;
                const vy = 0.6 + Math.random() * 2.2;
                const vz = forwardDir.z * (2.6 + Math.random() * 3.5) + (Math.random() - 0.5) * 2.2;
                this.spawnParticle('blood', mx, my, mz, vx, vy, vz, i % 3 === 0 ? 0xb8141a : 0x8a0b12, 0.06 + Math.random() * 0.06, 0.55 + Math.random() * 0.35);
            }
        } else {
            // HIT claw swipe sparks
            for (let i = 0; i < 5; i++) {
                this.spawnParticle('spark', x + forwardDir.x * 0.9, y + 1.2, z + forwardDir.z * 0.9, forwardDir.x * 2 + (Math.random() - 0.5) * 2, 1.2 + Math.random() * 1.5, forwardDir.z * 2 + (Math.random() - 0.5) * 2, 0xffaa66, 0.05, 0.25);
            }
        }
    }

    /**
     * Fires the exact weapon FX matching gameplay WEAPONS[weaponId] muzzle profiles!
     */
    public fireWeapon(weaponId: HoldableID, muzzlePos: THREE.Vector3, dir: THREE.Vector3) {
        const stats = (WEAPONS as any)[weaponId];
        const profile = stats?.muzzleProfile || DEFAULT_MUZZLE;

        if (weaponId === ToolID.RADIO) {
            this.spawnRing(muzzlePos.x, muzzlePos.y, muzzlePos.z, 0x22ee88, 2.8, 0.65);
            this.triggerFlashLight(muzzlePos.x, muzzlePos.y, muzzlePos.z, 0x22ee88, 4.5, 0.18);
            return;
        }

        if (weaponId === WeaponID.GRENADE) {
            const impact = muzzlePos.clone().addScaledVector(dir, 2.4);
            impact.y = 0.25;
            this.spawnExplosion(impact.x, impact.y, impact.z, 3.6);
            return;
        }

        if (weaponId === WeaponID.MOLOTOV) {
            const impact = muzzlePos.clone().addScaledVector(dir, 2.2);
            impact.y = 0.2;
            this.triggerFlashLight(impact.x, impact.y + 0.4, impact.z, 0xff6611, 12.0, 0.35);
            this.spawnRing(impact.x, 0.06, impact.z, 0xff5500, 2.8, 0.55);
            for (let i = 0; i < 20; i++) {
                const ang = Math.random() * Math.PI * 2;
                const r = Math.random() * 1.3;
                this.spawnParticle('flame', impact.x + Math.cos(ang) * r, 0.15, impact.z + Math.sin(ang) * r, (Math.random() - 0.5) * 0.8, 1.6 + Math.random() * 2.4, (Math.random() - 0.5) * 0.8, i % 2 === 0 ? 0xff5500 : 0xffaa22, 0.28 + Math.random() * 0.24, 0.75 + Math.random() * 0.5);
            }
            for (let i = 0; i < 8; i++) {
                this.spawnParticle('smoke', impact.x + (Math.random() - 0.5) * 1.4, 0.5, impact.z + (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 0.5, 1.4 + Math.random() * 1.2, (Math.random() - 0.5) * 0.5, 0x22252b, 0.35, 1.2);
            }
            return;
        }

        if (weaponId === WeaponID.FLASHBANG) {
            const impact = muzzlePos.clone().addScaledVector(dir, 2.2);
            impact.y = 0.4;
            this.triggerFlashLight(impact.x, impact.y, impact.z, 0xffffff, 26.0, 0.35);
            this.spawnParticle('flash', impact.x, impact.y, impact.z, 0, 0, 0, 0xffffff, 1.0, 0.28);
            this.spawnRing(impact.x, 0.1, impact.z, 0xffffff, 4.5, 0.38);
            for (let i = 0; i < 16; i++) {
                const ang = Math.random() * Math.PI * 2;
                const spd = 2.5 + Math.random() * 5.0;
                this.spawnParticle('spark', impact.x, impact.y, impact.z, Math.cos(ang) * spd, 1.5 + Math.random() * 3.5, Math.sin(ang) * spd, 0xffffff, 0.06, 0.45);
            }
            return;
        }

        if (weaponId === WeaponID.FLAMETHROWER) {
            this.triggerFlashLight(muzzlePos.x, muzzlePos.y, muzzlePos.z, 0xff6611, 8.0, 0.12);
            for (let i = 0; i < 4; i++) {
                const sp = 0.28;
                const vx = dir.x * (6.5 + Math.random() * 3.0) + (Math.random() - 0.5) * sp * 6;
                const vy = dir.y * 5.0 + (Math.random() - 0.5) * 1.2 + 0.6;
                const vz = dir.z * (6.5 + Math.random() * 3.0) + (Math.random() - 0.5) * sp * 6;
                this.spawnParticle('flame', muzzlePos.x, muzzlePos.y, muzzlePos.z, vx, vy, vz, i % 2 === 0 ? 0xff5500 : 0xffbb22, 0.22 + Math.random() * 0.18, 0.42);
            }
            if (Math.random() > 0.6) {
                this.spawnParticle('smoke', muzzlePos.x + dir.x * 0.6, muzzlePos.y + 0.1, muzzlePos.z + dir.z * 0.6, dir.x * 2.5, 1.4, dir.z * 2.5, 0x2c2f36, 0.25, 0.75);
            }
            return;
        }

        if (weaponId === WeaponID.ARC_CANNON) {
            const end = muzzlePos.clone().addScaledVector(dir, 5.2);
            this.spawnElectricBolt(muzzlePos, end, 0x44eeff, 0.12);
            this.spawnElectricBolt(muzzlePos, end.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.5)), 0xffffff, 0.08);
            this.triggerFlashLight(muzzlePos.x, muzzlePos.y, muzzlePos.z, 0x33ddff, 11.0, 0.12);
            for (let i = 0; i < 6; i++) {
                this.spawnParticle('electric', muzzlePos.x, muzzlePos.y, muzzlePos.z, dir.x * 4 + (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 2.5, dir.z * 4 + (Math.random() - 0.5) * 3, 0x66f5ff, 0.06, 0.25);
            }
            return;
        }

        // Ballistic firearms (Pistol, Revolver, SMG, Rifle, Shotgun, Minigun)
        const isShotgun = weaponId === WeaponID.SHOTGUN;
        const pelletCount = isShotgun ? 7 : 1;
        const spread = isShotgun ? 0.18 : (weaponId === WeaponID.MINIGUN ? 0.08 : 0.03);

        this.triggerFlashLight(muzzlePos.x, muzzlePos.y, muzzlePos.z, profile.colorHex || COLORS.FIRE_ORANGE.num, Math.min(14, profile.lightIntensity * 2.0), 0.08);
        this.spawnParticle('flash', muzzlePos.x, muzzlePos.y, muzzlePos.z, dir.x * 0.5, dir.y * 0.5, dir.z * 0.5, 0xffdd77, isShotgun ? 0.28 : 0.18, 0.07);

        // Muzzle sparks & smoke
        const sparkCount = isShotgun ? 8 : 4;
        for (let i = 0; i < sparkCount; i++) {
            this.spawnParticle('spark', muzzlePos.x, muzzlePos.y, muzzlePos.z, dir.x * (4 + Math.random() * 4) + (Math.random() - 0.5) * 2.5, (Math.random() - 0.5) * 2.0 + 0.5, dir.z * (4 + Math.random() * 4) + (Math.random() - 0.5) * 2.5, 0xffcc44, 0.04, 0.22);
        }
        this.spawnParticle('smoke', muzzlePos.x, muzzlePos.y, muzzlePos.z, dir.x * 1.4, 0.8 + Math.random() * 0.6, dir.z * 1.4, 0x6a7280, isShotgun ? 0.22 : 0.12, 0.55);

        // Flying tracer projectiles
        for (let i = 0; i < pelletCount; i++) {
            const dx = dir.x + (Math.random() - 0.5) * spread * 2;
            const dy = dir.y + (Math.random() - 0.5) * spread;
            const dz = dir.z + (Math.random() - 0.5) * spread * 2;
            const speed = 22 + Math.random() * 4;
            this.spawnParticle('tracer', muzzlePos.x, muzzlePos.y, muzzlePos.z, dx * speed, dy * speed, dz * speed, 0xffee88, 1.0, 0.26);
        }
    }

    public update(delta: number) {
        // Dynamic flash light decay
        if (this.flashLife > 0) {
            this.flashLife -= delta;
            this.flashLight.intensity = Math.max(0, (this.flashLife / this.flashMaxLife) * this.flashBaseIntensity);
        }

        // Particles physics + floor bounce at y = 0.02
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            p.life -= delta;
            if (p.life <= 0) {
                this.root.remove(p.mesh);
                ((p.mesh as any).material as THREE.Material).dispose();
                this.particles.splice(i, 1);
                continue;
            }
            p.vel.y += p.gravity * delta;
            p.vel.multiplyScalar(Math.pow(p.drag, delta * 60));
            p.mesh.position.addScaledVector(p.vel, delta);

            if (p.mesh.position.y < 0.03 && p.gravity < 0) {
                p.mesh.position.y = 0.03;
                p.vel.y = -p.vel.y * p.bounce;
                p.vel.x *= 0.72;
                p.vel.z *= 0.72;
            }

            if (p.grow !== 0) {
                const progress = 1.0 - (p.life / p.maxLife);
                const sc = p.startScale * (1.0 + progress * p.grow);
                if (p.isSprite) p.mesh.scale.set(sc, sc, 1);
                else p.mesh.scale.setScalar(sc);
            }

            if (!p.isSprite && p.gravity !== 0) {
                p.mesh.rotation.x += p.rotVel.x * delta;
                p.mesh.rotation.y += p.rotVel.y * delta;
                p.mesh.rotation.z += p.rotVel.z * delta;
            }

            if (p.fadeOut) {
                const mat = (p.mesh as any).material as THREE.Material & { opacity: number };
                const lifeRatio = Math.max(0, p.life / p.maxLife);
                mat.opacity = p.isSprite ? (lifeRatio * p.maxOpacity) : Math.min(1, lifeRatio * 1.4);
            }
        }

        // Expanding rings (shockwave / frost / screech / splash / radio)
        for (let i = this.rings.length - 1; i >= 0; i--) {
            const r = this.rings[i];
            r.life -= delta;
            if (r.life <= 0) {
                this.root.remove(r.mesh);
                (r.mesh.material as THREE.Material).dispose();
                this.rings.splice(i, 1);
                continue;
            }
            const t = 1.0 - (r.life / r.maxLife);
            const mat = r.mesh.material as THREE.MeshBasicMaterial;
            if (r.pulsate) {
                // Violent high-frequency sonic pulsation for Valvväktaren's Screech!
                const pulse = Math.sin(t * Math.PI * 16.0);
                const s = 0.22 + t * r.maxRadius + pulse * 0.24;
                r.mesh.scale.set(s, 1, s);
                mat.opacity = (1.0 - t) * (0.55 + 0.45 * Math.abs(pulse));
                if (r.baseColor !== undefined) {
                    mat.color.setHex(pulse > 0.45 ? 0xffffff : r.baseColor);
                }
            } else {
                const s = 0.15 + t * r.maxRadius;
                r.mesh.scale.setScalar(s);
                mat.opacity = (1.0 - t) * 0.85;
            }
        }

        // Erupting 3D icicles (shoot up rapidly -> hold -> shrink/shatter cleanly)
        for (let i = this.icicles.length - 1; i >= 0; i--) {
            const ic = this.icicles[i];
            ic.life -= delta;
            if (ic.life <= 0) {
                this.root.remove(ic.mesh);
                this.icicles.splice(i, 1);
                continue;
            }
            const age = ic.maxLife - ic.life;
            let hFactor = 1.0;
            if (age < 0.14) {
                hFactor = age / 0.14; // Rapid explosive eruption!
            } else if (ic.life < 0.35) {
                hFactor = ic.life / 0.35; // Retract / melt away
            }
            ic.mesh.scale.y = Math.max(0.02, ic.targetHeight * hFactor);
        }

        // Composite electric beam cylinders
        for (let i = this.beamMeshes.length - 1; i >= 0; i--) {
            const bm = this.beamMeshes[i];
            bm.life -= delta;
            if (bm.life <= 0) {
                this.root.remove(bm.mesh);
                (bm.mesh.material as THREE.Material).dispose();
                this.beamMeshes.splice(i, 1);
                continue;
            }
            (bm.mesh.material as THREE.MeshBasicMaterial).opacity = (bm.life / bm.maxLife) * 0.85;
        }

        // Electric bolts
        for (let i = this.bolts.length - 1; i >= 0; i--) {
            const b = this.bolts[i];
            b.life -= delta;
            if (b.life <= 0) {
                this.root.remove(b.line);
                b.line.geometry.dispose();
                (b.line.material as THREE.Material).dispose();
                this.bolts.splice(i, 1);
                continue;
            }
            (b.line.material as THREE.LineBasicMaterial).opacity = b.life / b.maxLife;
        }
    }

    public clear() {
        for (const p of this.particles) {
            this.root.remove(p.mesh);
            ((p.mesh as any).material as THREE.Material).dispose();
        }
        this.particles.length = 0;
        for (const r of this.rings) {
            this.root.remove(r.mesh);
            (r.mesh.material as THREE.Material).dispose();
        }
        this.rings.length = 0;
        for (const b of this.bolts) {
            this.root.remove(b.line);
            b.line.geometry.dispose();
            (b.line.material as THREE.Material).dispose();
        }
        this.bolts.length = 0;
        for (const ic of this.icicles) {
            this.root.remove(ic.mesh);
        }
        this.icicles.length = 0;
        for (const bm of this.beamMeshes) {
            this.root.remove(bm.mesh);
            (bm.mesh.material as THREE.Material).dispose();
        }
        this.beamMeshes.length = 0;
        this.targetRingGroup.visible = false;
        this.flashLight.intensity = 0;
        this.flashLife = 0;
    }

    public dispose(scene: THREE.Scene) {
        this.clear();
        scene.remove(this.root);
        this.geoBox.dispose();
        this.geoDod.dispose();
        this.geoIco.dispose();
        this.geoTracer.dispose();
        this.geoRing.dispose();
        this.geoIcicle.dispose();
        this.geoBeamCyl.dispose();
        this.iceMat.dispose();
        this.targetRingFillMat.dispose();
        this.targetRingBorderMat.dispose();
        if (this.smokeTex) this.smokeTex.dispose();
    }
}
