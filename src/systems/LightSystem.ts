import * as THREE from 'three';
import { System, SystemID } from './System';
import { LIGHT_SYSTEM, LIGHT_SETTINGS } from '../content/constants';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { ChunkManager } from '../core/world/ChunkManager';
import { EffectPool, SubEffectType } from './EffectManager';

export interface LogicalLight {
    isLogicalLight: boolean;
    position?: THREE.Vector3;
    targetObject?: THREE.Object3D;
    offset?: THREE.Vector3;
    color: number;
    intensity: number;
    distance: number;
    flickerRate?: number;
    flickerSpeed?: number;
    flickerSpread?: number;
    castShadow?: boolean;
    shadowBias?: number;
    shadowNormalBias?: number;
    shadowMapSize?: number;
    decay?: number;

    // Zero-GC data
    currentChunkKey?: number;
    _sqDist?: number;
    _worldPos?: THREE.Vector3;
}

const _shadowLights: LogicalLight[] = [];
const _normalLights: LogicalLight[] = [];
const _effectLightPool: LogicalLight[] = Array.from({ length: 64 }, () => ({
    isLogicalLight: true,
    color: 0xffffff,
    intensity: 0,
    distance: 15,
    decay: 1.5,
    flickerRate: 0,
    _sqDist: 0,
    _worldPos: new THREE.Vector3()
}));
const _c1 = new THREE.Color();
const _v1 = new THREE.Vector3();
let _lastLightSource: (THREE.PointLight | LogicalLight)[] | null = null;

export class LightSystem implements System {
    readonly systemId = SystemID.LIGHT;
    public id: string = 'light_system';
    public enabled: boolean = true;
    public persistent: boolean = true;

    private scene: THREE.Scene;
    private proxyPool: THREE.PointLight[] = [];
    private maxProxies: number;
    private maxShadows: number;
    private _activeShadowLight: LogicalLight | null = null;
    private _indexedLightCount: number = 0;
    private _lastShadowX: number = Infinity;
    private _lastShadowY: number = Infinity;
    private _lastShadowZ: number = Infinity;
    private _shadowTickCounter: number = 0;

    // Internal spatial index for lights (O(1) Flat Layout)
    private readonly lightLists: LogicalLight[][] = Array.from({ length: ChunkManager.MAX_CHUNKS }, () => []);
    private dynamicLightsList: LogicalLight[] = [];

    constructor(scene: THREE.Scene, maxProxies: number = LIGHT_SYSTEM.MAX_VISIBLE_LIGHTS,
        maxShadows: number = LIGHT_SYSTEM.MAX_SHADOW_CASTING_LIGHTS) {
        this.scene = scene;
        this.maxProxies = maxProxies;
        this.maxShadows = maxShadows;
        this.initPool();
    }

    private initPool() {
        for (let i = 0; i < this.maxProxies; i++) {
            const proxy = new THREE.PointLight(
                LIGHT_SYSTEM.DEFAULT_COLOR,
                0,
                LIGHT_SYSTEM.DEFAULT_DISTANCE);
            proxy.name = `ProxyLight_${i}`;
            proxy.userData.isPersistent = true;
            proxy.userData.isProxy = true;
            proxy.userData.isEngineStatic = true;
            proxy.position.set(0, -1000, 0);
            proxy.decay = 1.0;

            // Shadow settings locked for all future — autoUpdate=false prevents 6 wasted cubemap passes/frame when idle!
            if (i < this.maxShadows) {
                proxy.castShadow = true;
                proxy.shadow.autoUpdate = false;
                proxy.shadow.needsUpdate = false;
                proxy.shadow.mapSize.set(LIGHT_SETTINGS.SHADOW_MAP_SIZE, LIGHT_SETTINGS.SHADOW_MAP_SIZE);
                proxy.shadow.bias = LIGHT_SETTINGS.SHADOW_BIAS;
                proxy.shadow.radius = LIGHT_SETTINGS.SHADOW_RADIUS;
            } else {
                proxy.castShadow = false;
            }

            this.scene.add(proxy);
            this.proxyPool.push(proxy);
        }
    }

    public update(context: any, delta: number, simTime: number, renderTime: number): void {
        if (!context) return;
        const state = context.state;
        const cullingCenter = context.engine?.camera?.lookAtTarget;
        const logicalLights = state?.world?.lights as any[];

        if (!cullingCenter) {
            this.hideAllProxies();
            return;
        }

        // Keep spatial buckets & dynamic list strictly in sync with logicalLights (handles late-pushed WeaponFX pools!)
        if (logicalLights) {
            if (_lastLightSource !== logicalLights || logicalLights.length < this._indexedLightCount) {
                this.rebuildBuckets(logicalLights);
            } else if (logicalLights.length > this._indexedLightCount) {
                for (let i = this._indexedLightCount; i < logicalLights.length; i++) {
                    this._indexSingleLight(logicalLights[i]);
                }
                this._indexedLightCount = logicalLights.length;
            }
        }

        // --- 2. SPATIAL AUDIT ---
        _shadowLights.length = 0;
        _normalLights.length = 0;

        // 3. Process Static Lights in Active Chunks (Optimized: Bounded Loop — each static light visited ONCE)
        for (let i = 0; i < ChunkManager.MAX_CHUNKS; i++) {
            if (ChunkManager.isActive(i)) {
                const bucket = this.lightLists[i];
                const bLen = bucket.length;
                for (let j = 0; j < bLen; j++) {
                    const l = bucket[j];
                    if (l.intensity <= 0.001) continue;
                    if (!l._worldPos) l._worldPos = new THREE.Vector3();
                    if (l.position) l._worldPos.copy(l.position);

                    const sqDist = l._worldPos.distanceToSquared(cullingCenter);
                    // Standard Light Culling (60 units)
                    if (sqDist < 3600) {
                        l._sqDist = sqDist;
                        if (l.castShadow) _shadowLights.push(l);
                        else _normalLights.push(l);
                    }
                }
            }
        }

        // 4. Process Dynamic Lights ONLY (WeaponFX flashes, attached lights — no longer double-scans static lights!)
        const dynList = this.dynamicLightsList;
        const dLen = dynList.length;
        for (let i = 0; i < dLen; i++) {
            const l = dynList[i];
            if (l.intensity <= 0.001) continue;

            if (!l._worldPos) l._worldPos = new THREE.Vector3();

            if (l.targetObject) {
                l.targetObject.getWorldPosition(l._worldPos);
                if (l.offset) {
                    l._worldPos.x += l.offset.x;
                    l._worldPos.y += l.offset.y;
                    l._worldPos.z += l.offset.z;
                }
            } else if (l.position) {
                l._worldPos.copy(l.position);
            }

            const sqDist = l._worldPos.distanceToSquared(cullingCenter);
            if (sqDist < 3600) {
                l._sqDist = sqDist;
                if (l.castShadow) _shadowLights.push(l);
                else _normalLights.push(l);
            }
        }

        // 4b. Collect EffectPool Lights (burning cars, fires, explosions) into the SAME distance-sorted pool!
        // Previously EffectPool ran AFTER static lights filled all proxy slots, starving nearby burning-car lights!
        let effSlotIdx = 0;
        const effectCount = EffectPool.activeCount;
        for (let i = 0; i < effectCount && effSlotIdx < _effectLightPool.length; i++) {
            if (EffectPool.type[i] !== SubEffectType.LIGHT) continue;

            const target = EffectPool.target[i];
            if (!target || !target.visible) continue;

            const tx = target.position.x + EffectPool.offsetX[i];
            const ty = target.position.y + EffectPool.offsetY[i];
            const tz = target.position.z + EffectPool.offsetZ[i];

            const dx = tx - cullingCenter.x;
            const dz = tz - cullingCenter.z;
            const distSq = dx * dx + dz * dz;

            const lightDist = EffectPool.distance[i];
            const cullRange = 60 + lightDist;
            const cullThreshold = cullRange * cullRange;
            if (distSq > cullThreshold) continue;

            let intensity = EffectPool.intensity[i];
            // Soft edge fade in outer 30% of range to prevent hard pop-off
            const fadeStart = cullThreshold * 0.70;
            if (distSq > fadeStart) {
                intensity *= Math.max(0, 1.0 - (distSq - fadeStart) / (cullThreshold - fadeStart));
            }
            if (EffectPool.flicker[i] > 0) {
                // Smooth deterministic-ish flicker (no jarring 50% drops)
                const flick = 0.86 + 0.14 * Math.sin(renderTime * 0.015 + i * 2.17) + 0.06 * Math.sin(renderTime * 0.037 + i * 4.1);
                intensity *= flick;
            }
            if (intensity <= 0.01) continue;

            const el = _effectLightPool[effSlotIdx++];
            el._worldPos!.set(tx, ty, tz);
            el.color = EffectPool.color[i];
            el.intensity = intensity;
            el.distance = lightDist;
            el.decay = 1.25;
            el.flickerSpeed = undefined;
            el.flickerRate = 0;
            // Prioritize active fire/explosion lights slightly over distant static lamps at similar distance
            el._sqDist = distSq * 0.65;
            (el as any)._isEffectLight = true;
            _normalLights.push(el);
        }

        // --- 4c. ZERO-GC INSERTION SORT BY DISTANCE TO CAMERA TARGET ---
        // Guarantees the closest lights in view (including nearby burning cars!) ALWAYS get proxy slots.
        const nLen = _normalLights.length;
        for (let i = 1; i < nLen; i++) {
            const key = _normalLights[i];
            const keyDist = key._sqDist ?? Infinity;
            let j = i - 1;
            while (j >= 0 && (_normalLights[j]._sqDist ?? Infinity) > keyDist) {
                _normalLights[j + 1] = _normalLights[j];
                j--;
            }
            _normalLights[j + 1] = key;
        }

        // --- 5. MAP TO PROXIES (Zero-GC Closest Shadow Selection with Hysteresis) ---
        let proxyIdx = 0;
        const prevShadowLight = this._activeShadowLight;

        // Priority 1: Pick closest shadow-casting light with 3m hysteresis to prevent shadow cubemap thrashing
        if (_shadowLights.length > 0 && proxyIdx < this.maxProxies) {
            let bestShadow: LogicalLight | null = null;
            let bestSqDist = Infinity;
            let activeStillVisible = false;
            let activeSqDist = Infinity;

            for (let i = 0; i < _shadowLights.length; i++) {
                const l = _shadowLights[i];
                const d2 = l._sqDist ?? Infinity;
                if (l === this._activeShadowLight) {
                    activeStillVisible = true;
                    activeSqDist = d2;
                }
                if (d2 < bestSqDist) {
                    bestSqDist = d2;
                    bestShadow = l;
                }
            }

            // Keep current shadow light unless another is meaningfully closer (hysteresis margin ~3m)
            if (activeStillVisible && bestShadow && bestShadow !== this._activeShadowLight) {
                if (bestSqDist + 9.0 >= activeSqDist) {
                    bestShadow = this._activeShadowLight;
                }
            }
            this._activeShadowLight = bestShadow;

            if (bestShadow) {
                const shadowProxy = this.proxyPool[proxyIdx];
                this.mapToProxy(shadowProxy, bestShadow, renderTime);

                // Lazy cubemap shadow update: only re-render the 6 shadow faces when light changed/moved or every 8th frame (~7.5Hz)
                const dx = shadowProxy.position.x - this._lastShadowX;
                const dy = shadowProxy.position.y - this._lastShadowY;
                const dz = shadowProxy.position.z - this._lastShadowZ;
                const moved = (dx * dx + dy * dy + dz * dz) > 0.0025;
                this._shadowTickCounter++;
                if (bestShadow !== prevShadowLight || moved || (this._shadowTickCounter & 7) === 0) {
                    shadowProxy.shadow.needsUpdate = shadowProxy.intensity > 0.01;
                    this._lastShadowX = shadowProxy.position.x;
                    this._lastShadowY = shadowProxy.position.y;
                    this._lastShadowZ = shadowProxy.position.z;
                }
                proxyIdx++;
            }

            // Ensure non-shadow lights never accidentally inherit shadow-casting proxy slots (6-pass cubemap!)
            while (proxyIdx < this.maxShadows && proxyIdx < this.maxProxies) {
                const p = this.proxyPool[proxyIdx];
                p.intensity = 0;
                p.position.set(0, -1000, 0);
                p.shadow.needsUpdate = false;
                proxyIdx++;
            }

            // Remaining shadow lights fall back to non-shadow proxies
            for (let i = 0; i < _shadowLights.length && proxyIdx < this.maxProxies; i++) {
                const l = _shadowLights[i];
                if (l === bestShadow) continue;
                this.mapToProxy(this.proxyPool[proxyIdx], l, renderTime);
                proxyIdx++;
            }
        } else {
            this._activeShadowLight = null;
            this._lastShadowX = Infinity;
            // Park shadow-casting proxy slots offscreen with shadow.needsUpdate=false (0 GPU cubemap passes!)
            while (proxyIdx < this.maxShadows && proxyIdx < this.maxProxies) {
                const p = this.proxyPool[proxyIdx];
                p.intensity = 0;
                p.position.set(0, -1000, 0);
                p.shadow.needsUpdate = false;
                proxyIdx++;
            }
        }

        // Priority 2: Closest standard + EffectPool lights (sorted ascending by distance!)
        for (let i = 0; i < _normalLights.length && proxyIdx < this.maxProxies; i++) {
            const proxy = this.proxyPool[proxyIdx];
            const l = _normalLights[i];
            if ((l as any)._isEffectLight) {
                proxy.position.copy(l._worldPos!);
                proxy.color.setHex(l.color);
                proxy.distance = l.distance;
                proxy.decay = l.decay ?? 1.25;
                proxy.intensity = l.intensity;
            } else {
                this.mapToProxy(proxy, l, renderTime);
            }
            proxyIdx++;
        }

        // Clean up remaining proxies
        for (let i = proxyIdx; i < this.maxProxies; i++) {
            this.proxyPool[i].intensity = 0;
            this.proxyPool[i].position.set(0, -1000, 0);
        }
    }

    private _indexSingleLight(l: any) {
        if (!l) return;
        if (!l._worldPos) l._worldPos = new THREE.Vector3();

        // Attached lights, pooled WeaponFX flash lights (active prop), or offscreen-parked dynamic lights go to dynamicLightsList
        if (l.targetObject || l.active !== undefined || (l.position && l.position.y < -500)) {
            this.dynamicLightsList.push(l);
        } else if (l.position) {
            const nx = ChunkManager.getCoordIndex(l.position.x);
            const nz = ChunkManager.getCoordIndex(l.position.z);
            const idx = (nz * ChunkManager.GRID_DIM) + nx;

            l.currentChunkKey = ChunkManager.getSmiKey(nx, nz);
            if (idx >= 0 && idx < ChunkManager.MAX_CHUNKS) {
                this.lightLists[idx].push(l);
            }
        }
    }

    public rebuildBuckets(lights: (THREE.PointLight | LogicalLight)[]) {
        // Optimization: Only rebuild if the reference or length shrank
        if (_lastLightSource === lights && lights.length === this._indexedLightCount) return;
        _lastLightSource = lights;

        for (let i = 0; i < ChunkManager.MAX_CHUNKS; i++) {
            this.lightLists[i].length = 0;
        }
        this.dynamicLightsList.length = 0;

        for (let i = 0; i < lights.length; i++) {
            this._indexSingleLight(lights[i]);
        }
        this._indexedLightCount = lights.length;
    }


    private mapToProxy(proxy: THREE.PointLight, logicLight: LogicalLight, renderTime: number) {
        if (!logicLight._worldPos) return;

        proxy.position.copy(logicLight._worldPos);
        proxy.color.setHex(logicLight.color);
        proxy.distance = logicLight.distance;
        proxy.decay = logicLight.decay !== undefined ? logicLight.decay : 1.0;

        let currentIntensity = logicLight.intensity;

        // --- EDGE PROTECTION: SOFT CULLING FADE (Prevents popping) ---
        // Fading starts at 42 units (1764 sqDist) and reaches zero at 60 units (3600 sqDist)
        const sqDist = logicLight._sqDist || 0;
        if (sqDist > 1764) {
            const fadeFactor = 1.0 - (sqDist - 1764) / (3600 - 1764);
            currentIntensity *= (fadeFactor < 0.0 ? 0.0 : (fadeFactor > 1.0 ? 1.0 : fadeFactor));
        }

        // --- FLICKER LOGIC ---
        if (logicLight.intensity > 0 && logicLight.flickerSpeed !== undefined) {
            const speed = logicLight.flickerSpeed;
            const spread = logicLight.flickerSpread || 0;
            const rate = logicLight.flickerRate || 1;
            currentIntensity += Math.sin(renderTime * speed) * spread;
            if (Math.random() < rate) currentIntensity += (Math.random() - 0.5) * spread * 0.5;
        }

        proxy.intensity = Math.max(0, currentIntensity);
    }

    private hideAllProxies() {

        for (let i = 0; i < this.maxProxies; i++) {
            this.proxyPool[i].intensity = 0;
            this.proxyPool[i].position.set(0, -1000, 0);
        }
    }

    public reAttach(newScene: THREE.Scene): void {
        this.scene = newScene;
        for (let i = 0; i < this.proxyPool.length; i++) {
            newScene.add(this.proxyPool[i]);
        }
    }

    public clear(): void {
        this.hideAllProxies();
        for (let i = 0; i < ChunkManager.MAX_CHUNKS; i++) {
            this.lightLists[i].length = 0;
        }
        this.dynamicLightsList.length = 0;
        this._activeShadowLight = null;
        this._indexedLightCount = 0;
        this._lastShadowX = Infinity;
        _lastLightSource = null;
    }

}
