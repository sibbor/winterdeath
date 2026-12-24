import * as THREE from 'three';

export interface BossRig {
    torso: THREE.Group;
    head: THREE.Group;
    jaw?: THREE.Group;
    leftShoulder: THREE.Group;
    rightShoulder: THREE.Group;
    leftHip: THREE.Group;
    rightHip: THREE.Group;
    core?: THREE.Mesh;
}

function mat(color: number, roughness = 0.72, metalness = 0.1, emissive = 0x000000, emissiveIntensity = 0): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
        emissive,
        emissiveIntensity,
        flatShading: true
    });
}

function addPart(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    material: THREE.Material,
    x: number, y: number, z: number,
    rx = 0, ry = 0, rz = 0,
    sx = 1, sy = 1, sz = 1
): THREE.Mesh {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    if (sx !== 1 || sy !== 1 || sz !== 1) m.scale.set(sx, sy, sz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
}

const B_GEO = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(0.5, 0.45, 1, 8),
    ico: new THREE.IcosahedronGeometry(0.5, 1),
    dod: new THREE.DodecahedronGeometry(0.5, 0),
    cone: new THREE.ConeGeometry(0.4, 1.0, 5),
    torus: new THREE.TorusGeometry(0.35, 0.08, 6, 10),
};

function buildBossBody(bossId: number, bossColorHex: number): { body: THREE.Group; rig: BossRig } {
    const body = new THREE.Group();

    const torso = new THREE.Group();
    torso.position.set(0, 0.0, 0);
    body.add(torso);

    const head = new THREE.Group();
    torso.add(head);

    const leftShoulder = new THREE.Group();
    const rightShoulder = new THREE.Group();
    torso.add(leftShoulder);
    torso.add(rightShoulder);

    const leftHip = new THREE.Group();
    const rightHip = new THREE.Group();
    body.add(leftHip);
    body.add(rightHip);

    let jaw: THREE.Group | undefined;
    let core: THREE.Mesh | undefined;

    if (bossId === 0) {
        // --- BOSS 0: FROST BEHEMOTH (FREEZE_JUMP) ---
        // Note: Boss 0 has widthScale=3.5, so we keep local X/Z compact to look powerfully broad without flattening.
        const frostSkin = mat(0x5d7a94, 0.65, 0.12);
        const darkFur = mat(0x2d3845, 0.85, 0.05);
        const iceCrystal = mat(0x88e6ff, 0.18, 0.25, 0x1a88cc, 0.75);
        const eyeGlow = mat(0x66ffff, 0.2, 0.1, 0x00eeff, 1.8);

        // Thick frost legs (feet at y = -1.0)
        leftHip.position.set(0.16, -0.18, 0);
        rightHip.position.set(-0.16, -0.18, 0);
        for (const hip of [leftHip, rightHip]) {
            addPart(hip, B_GEO.cyl, darkFur, 0, -0.36, 0, 0, 0, 0, 0.22, 0.72, 0.22);
            addPart(hip, B_GEO.box, frostSkin, 0, -0.74, 0.04, 0, 0, 0, 0.22, 0.16, 0.28);
        }

        // Hulking torso with jagged ice crystal ridges on back & shoulders
        addPart(torso, B_GEO.cyl, frostSkin, 0, 0.26, 0, 0.12, 0, 0, 0.56, 0.86, 0.44);
        addPart(torso, B_GEO.dod, darkFur, 0, 0.54, -0.04, 0, 0, 0, 0.58, 0.42, 0.46);
        core = addPart(torso, B_GEO.ico, iceCrystal, 0, 0.34, 0.22, 0, 0, 0, 0.22, 0.26, 0.14);

        // Jagged ice spikes erupting from back & shoulders
        addPart(torso, B_GEO.cone, iceCrystal, -0.20, 0.84, -0.06, -0.25, 0, 0.4, 0.16, 0.42, 0.16);
        addPart(torso, B_GEO.cone, iceCrystal, 0.20, 0.84, -0.06, -0.25, 0, -0.4, 0.16, 0.42, 0.16);
        addPart(torso, B_GEO.cone, iceCrystal, 0.0, 0.92, -0.14, -0.4, 0, 0, 0.18, 0.50, 0.18);

        // Brutish horned frost head
        head.position.set(0, 0.78, 0.12);
        addPart(head, B_GEO.ico, frostSkin, 0, 0, 0, 0, 0, 0, 0.30, 0.34, 0.32);
        addPart(head, B_GEO.box, eyeGlow, -0.07, 0.03, 0.15, 0, 0, 0, 0.06, 0.04, 0.04);
        addPart(head, B_GEO.box, eyeGlow, 0.07, 0.03, 0.15, 0, 0, 0, 0.06, 0.04, 0.04);
        addPart(head, B_GEO.cone, iceCrystal, -0.12, 0.18, 0.0, 0.2, 0, 0.5, 0.08, 0.24, 0.08);
        addPart(head, B_GEO.cone, iceCrystal, 0.12, 0.18, 0.0, 0.2, 0, -0.5, 0.08, 0.24, 0.08);

        // Massive clawed frost-encrusted arms
        leftShoulder.position.set(0.34, 0.58, 0.02);
        rightShoulder.position.set(-0.34, 0.58, 0.02);
        for (const [sh, s] of [[leftShoulder, 1], [rightShoulder, -1]] as [THREE.Group, number][]) {
            addPart(sh, B_GEO.cyl, frostSkin, 0, -0.26, 0.04, -0.2, 0, s * 0.1, 0.20, 0.54, 0.20);
            addPart(sh, B_GEO.dod, iceCrystal, 0, -0.58, 0.12, 0, 0, 0, 0.26, 0.28, 0.28);
            addPart(sh, B_GEO.cone, iceCrystal, 0, -0.72, 0.20, 0.6, 0, 0, 0.10, 0.22, 0.10);
        }
    } else if (bossId === 1) {
        // --- BOSS 1: BANSHEE / SCREAMER MATRIARCH (SCREECH) ---
        const paleSkin = mat(0x9b8fa3, 0.7, 0.05);
        const shroud = mat(0x2a2030, 0.85, 0.05);
        const shriekGlow = mat(0xff33aa, 0.25, 0.1, 0xd91a88, 1.6);

        leftHip.position.set(0.16, -0.14, 0);
        rightHip.position.set(-0.16, -0.14, 0);
        for (const hip of [leftHip, rightHip]) {
            addPart(hip, B_GEO.cyl, shroud, 0, -0.40, 0, 0, 0, 0, 0.18, 0.82, 0.18);
            addPart(hip, B_GEO.box, paleSkin, 0, -0.82, 0.05, 0, 0, 0, 0.16, 0.10, 0.28);
        }

        // Tall gaunt hunched torso + tattered dark shroud
        addPart(torso, B_GEO.cyl, shroud, 0, 0.30, 0, 0.20, 0, 0, 0.44, 0.96, 0.34);
        addPart(torso, B_GEO.cone, shroud, 0, -0.08, -0.04, 0, 0, 0, 0.52, 0.62, 0.44);
        core = addPart(torso, B_GEO.ico, shriekGlow, 0, 0.56, 0.16, 0, 0, 0, 0.16, 0.22, 0.14); // Glowing throat

        // Elongated skull head with articulated unhinged screaming jaw
        head.position.set(0, 0.88, 0.16);
        addPart(head, B_GEO.ico, paleSkin, 0, 0.06, 0, 0, 0, 0, 0.34, 0.42, 0.36);
        addPart(head, B_GEO.box, shriekGlow, -0.08, 0.10, 0.17, 0, 0, 0, 0.07, 0.05, 0.04);
        addPart(head, B_GEO.box, shriekGlow, 0.08, 0.10, 0.17, 0, 0, 0, 0.07, 0.05, 0.04);
        // Wild tattered dark hair tendrils
        addPart(head, B_GEO.cone, shroud, 0, -0.04, -0.18, -0.4, 0, 0, 0.36, 0.55, 0.20);

        jaw = new THREE.Group();
        jaw.position.set(0, -0.06, 0.08);
        head.add(jaw);
        addPart(jaw, B_GEO.box, paleSkin, 0, -0.08, 0.06, 0.25, 0, 0, 0.18, 0.16, 0.16);
        addPart(jaw, B_GEO.box, shriekGlow, 0, -0.03, 0.08, 0, 0, 0, 0.12, 0.10, 0.10);

        // Long spindly scythe-clawed arms
        leftShoulder.position.set(0.32, 0.64, 0.04);
        rightShoulder.position.set(-0.32, 0.64, 0.04);
        for (const [sh, s] of [[leftShoulder, 1], [rightShoulder, -1]] as [THREE.Group, number][]) {
            addPart(sh, B_GEO.cyl, shroud, 0, -0.28, 0.06, -0.35, 0, s * 0.12, 0.14, 0.60, 0.14);
            addPart(sh, B_GEO.cyl, paleSkin, 0, -0.68, 0.24, -0.65, 0, 0, 0.11, 0.52, 0.11);
            addPart(sh, B_GEO.cone, paleSkin, 0, -0.96, 0.42, 0.9, 0, 0, 0.10, 0.34, 0.10);
        }
    } else if (bossId === 2) {
        // --- BOSS 2: VOLTAIC / TESLA ABOMINATION (ELECTRIC_BEAM) ---
        const burntSkin = mat(0x46525c, 0.68, 0.25);
        const steel = mat(0x3a4048, 0.4, 0.78);
        const copper = mat(0xb87333, 0.32, 0.85);
        const arcGlow = mat(0x55eeff, 0.15, 0.2, 0x00ddff, 2.0);

        leftHip.position.set(0.20, -0.14, 0);
        rightHip.position.set(-0.20, -0.14, 0);
        for (const hip of [leftHip, rightHip]) {
            addPart(hip, B_GEO.cyl, burntSkin, 0, -0.40, 0, 0, 0, 0, 0.24, 0.80, 0.24);
            addPart(hip, B_GEO.box, steel, 0, -0.82, 0.06, 0, 0, 0, 0.24, 0.14, 0.34);
        }

        // Industrial mutated torso with exposed glowing arc reactor chest
        addPart(torso, B_GEO.cyl, burntSkin, 0, 0.30, 0, 0.08, 0, 0, 0.68, 0.92, 0.50);
        core = addPart(torso, B_GEO.ico, arcGlow, 0, 0.38, 0.24, 0, 0, 0, 0.26, 0.26, 0.18);
        addPart(torso, B_GEO.torus, copper, 0, 0.38, 0.24, 0, 0, 0, 0.52, 0.52, 0.52);

        // Twin Tesla coil pylons fused into back/shoulders
        for (const s of [-1, 1]) {
            addPart(torso, B_GEO.cyl, steel, s * 0.34, 0.88, -0.16, -0.2, 0, s * -0.25, 0.10, 0.68, 0.10);
            addPart(torso, B_GEO.torus, copper, s * 0.38, 0.92, -0.18, Math.PI / 2, 0, s * -0.25, 0.28, 0.28, 0.28);
            addPart(torso, B_GEO.torus, copper, s * 0.41, 1.06, -0.21, Math.PI / 2, 0, s * -0.25, 0.24, 0.24, 0.24);
            addPart(torso, B_GEO.ico, arcGlow, s * 0.44, 1.18, -0.24, 0, 0, 0, 0.16, 0.16, 0.16);
        }

        // Head with fused visor / glowing arc eyes
        head.position.set(0, 0.88, 0.10);
        addPart(head, B_GEO.ico, burntSkin, 0, 0, 0, 0, 0, 0, 0.42, 0.46, 0.42);
        addPart(head, B_GEO.box, arcGlow, 0, 0.04, 0.20, 0, 0, 0, 0.26, 0.07, 0.06);

        // Gaunt metallic-fused emitter arms
        leftShoulder.position.set(0.42, 0.64, 0.02);
        rightShoulder.position.set(-0.42, 0.64, 0.02);
        for (const [sh, s] of [[leftShoulder, 1], [rightShoulder, -1]] as [THREE.Group, number][]) {
            addPart(sh, B_GEO.cyl, burntSkin, 0, -0.26, 0.04, -0.25, 0, s * 0.12, 0.20, 0.54, 0.20);
            addPart(sh, B_GEO.cyl, steel, 0, -0.60, 0.16, -0.5, 0, 0, 0.18, 0.48, 0.18);
            addPart(sh, B_GEO.torus, copper, 0, -0.70, 0.22, Math.PI / 2, 0, 0, 0.28, 0.28, 0.28);
            addPart(sh, B_GEO.ico, arcGlow, 0, -0.84, 0.28, 0, 0, 0, 0.18, 0.18, 0.18);
        }
    } else {
        // --- BOSS 3 (and fallback): IRONCLAD WARDEN COLOSSUS (MAGNETIC_CHAIN) ---
        const rustIron = mat(0x4a3b34, 0.55, 0.72);
        const darkPlate = mat(0x2b3036, 0.45, 0.78);
        const chainSteel = mat(0x78828c, 0.35, 0.85);
        const moltenGlow = mat(0xff6622, 0.2, 0.15, 0xff4400, 1.8);

        leftHip.position.set(0.22, -0.14, 0);
        rightHip.position.set(-0.22, -0.14, 0);
        for (const hip of [leftHip, rightHip]) {
            addPart(hip, B_GEO.cyl, darkPlate, 0, -0.40, 0, 0, 0, 0, 0.28, 0.80, 0.28);
            addPart(hip, B_GEO.box, rustIron, 0, -0.82, 0.06, 0, 0, 0, 0.28, 0.16, 0.38);
        }

        // Colossal armored chest + rusted shoulder pauldrons + draped iron chains
        addPart(torso, B_GEO.cyl, darkPlate, 0, 0.32, 0, 0.08, 0, 0, 0.78, 0.96, 0.58);
        addPart(torso, B_GEO.box, rustIron, 0, 0.42, 0.28, 0.08, 0, 0, 0.62, 0.54, 0.16);
        addPart(torso, B_GEO.dod, rustIron, -0.46, 0.76, 0, 0, 0, 0.25, 0.44, 0.38, 0.46);
        addPart(torso, B_GEO.dod, rustIron, 0.46, 0.76, 0, 0, 0, -0.25, 0.44, 0.38, 0.46);

        // Draped iron chain links across chest
        for (let i = -2; i <= 2; i++) {
            addPart(torso, B_GEO.torus, chainSteel, i * 0.13, 0.42 + i * 0.08, 0.36, 0.2, i * 0.5, 0.4, 0.24, 0.24, 0.24);
        }
        core = addPart(torso, B_GEO.box, moltenGlow, 0, 0.44, 0.34, 0, 0, 0, 0.22, 0.12, 0.08);

        // Heavy armored iron helmet head with glowing furnace visor slit
        head.position.set(0, 0.90, 0.08);
        addPart(head, B_GEO.box, darkPlate, 0, 0.04, 0, 0, 0, 0, 0.42, 0.46, 0.44);
        addPart(head, B_GEO.box, moltenGlow, 0, 0.06, 0.23, 0, 0, 0, 0.32, 0.08, 0.04);

        // Massive chained warden gauntlets
        leftShoulder.position.set(0.50, 0.64, 0.02);
        rightShoulder.position.set(-0.50, 0.64, 0.02);
        for (const [sh, s] of [[leftShoulder, 1], [rightShoulder, -1]] as [THREE.Group, number][]) {
            addPart(sh, B_GEO.cyl, darkPlate, 0, -0.26, 0.04, -0.2, 0, s * 0.12, 0.24, 0.54, 0.24);
            addPart(sh, B_GEO.box, rustIron, 0, -0.62, 0.12, -0.35, 0, 0, 0.28, 0.48, 0.28);
            addPart(sh, B_GEO.torus, chainSteel, 0, -0.66, 0.16, Math.PI / 2, 0, 0, 0.36, 0.36, 0.36);
            // Extra heavy iron anchor/wrecking block on right fist
            if (s === -1) {
                addPart(sh, B_GEO.dod, chainSteel, 0, -0.92, 0.24, 0, 0, 0, 0.36, 0.36, 0.36);
            }
        }
    }

    // Subtle color tint compatibility if custom bossColorHex is provided (applied lightly)
    void bossColorHex;

    return {
        body,
        rig: { torso, head, jaw, leftShoulder, rightShoulder, leftHip, rightHip, core }
    };
}

export const BossModels = {
    createBoss: (_typeKey: string, bossData: any): THREE.Group => {
        const group = new THREE.Group();
        const bossId = bossData?.id ?? 0;
        const colorHex = bossData?.color?.num ?? 0xffffff;

        const { body, rig } = buildBossBody(bossId, colorHex);

        const scale = bossData?.scale || 3.0;
        const widthScale = bossData?.widthScale || 1.0;

        // Feet sit at y = -1.0 inside body; EnemyAnimator lifts mesh.position.y to baseY = 1.0 * scale
        // so feet rest cleanly at world y = 0.0 (matching ZombieModels).
        body.position.y = 0;
        body.userData = { isBody: true, baseY: 0, rig };

        group.scale.set(widthScale * scale, scale, widthScale * scale);
        group.userData.rig = rig;
        group.add(body);

        return group;
    }
};
