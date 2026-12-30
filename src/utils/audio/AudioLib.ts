import * as THREE from 'three';
import { WeaponID } from '../../entities/player/CombatTypes';
import { SoundID, MusicID } from './AudioTypes';
import { MATERIAL_TYPE, FOOTSTEP_MAP, IMPACT_MAP } from '../../content/environment';
import { EnemyDeathState, EnemyGrowlType } from '../../entities/enemies/EnemyTypes';
import { VehicleCategory, VehicleImpactIntensity } from '../../entities/vehicles/VehicleTypes';
import { FamilyMemberID } from '../../content/constants';
import { audioEngine } from './AudioEngine';
import { DataResolver } from '../../core/data/DataResolver';
import { haptic } from '../HapticManager';

// ============================================================================
// AAA PROCEDURAL DSP TOOLKIT (Zero-GC Offline Buffer Synthesis)
// ============================================================================

const TWO_PI = Math.PI * 2;

/** Warm analog soft-clipping saturator (prevents harsh digital clipping & adds punch). */
function softClip(x: number, drive: number = 1.0): number {
    return Math.tanh(x * drive);
}

/** Applies a 2nd-order RBJ Biquad filter in-place on a mono sample buffer. */
function applyBiquad(
    data: Float32Array,
    sr: number,
    type: 'lp' | 'hp' | 'bp',
    freq: number,
    Q: number = 0.707
) {
    const f = Math.max(20, Math.min(sr * 0.45, freq));
    const w0 = TWO_PI * f / sr;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * Math.max(0.1, Q));

    let b0 = 0, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
    if (type === 'lp') {
        b0 = (1 - cosW) * 0.5;
        b1 = 1 - cosW;
        b2 = (1 - cosW) * 0.5;
        a0 = 1 + alpha;
        a1 = -2 * cosW;
        a2 = 1 - alpha;
    } else if (type === 'hp') {
        b0 = (1 + cosW) * 0.5;
        b1 = -(1 + cosW);
        b2 = (1 + cosW) * 0.5;
        a0 = 1 + alpha;
        a1 = -2 * cosW;
        a2 = 1 - alpha;
    } else {
        b0 = alpha;
        b1 = 0;
        b2 = -alpha;
        a0 = 1 + alpha;
        a1 = -2 * cosW;
        a2 = 1 - alpha;
    }

    const invA0 = 1 / a0;
    b0 *= invA0; b1 *= invA0; b2 *= invA0;
    a1 *= invA0; a2 *= invA0;

    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < data.length; i++) {
        const x0 = data[i];
        const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x0;
        y2 = y1; y1 = y0;
        data[i] = y0;
    }
}

/** Adds cold winter outdoor slapback reflections in-place. */
function addOutdoorEcho(data: Float32Array, sr: number, delay1Sec: number, gain1: number, delay2Sec: number, gain2: number) {
    const d1 = Math.floor(sr * delay1Sec);
    const d2 = Math.floor(sr * delay2Sec);
    let lp1 = 0, lp2 = 0;
    for (let i = data.length - 1; i >= 0; i--) {
        let echo = 0;
        if (i >= d1) {
            lp1 = lp1 + 0.18 * (data[i - d1] - lp1);
            echo += lp1 * gain1;
        }
        if (i >= d2) {
            lp2 = lp2 + 0.10 * (data[i - d2] - lp2);
            echo += lp2 * gain2;
        }
        data[i] = softClip(data[i] + echo, 1.0);
    }
}

/** Shapes a mono buffer through 2 parallel vocal-tract formant resonators for realistic organic voices/zombies. */
function applyVocalFormants(data: Float32Array, sr: number, f1: number, f2: number, q1: number, q2: number, dryMix: number = 0.18) {
    const len = data.length;
    const copy1 = new Float32Array(data);
    const copy2 = new Float32Array(data);
    applyBiquad(copy1, sr, 'bp', f1, q1);
    applyBiquad(copy2, sr, 'bp', f2, q2);
    for (let i = 0; i < len; i++) {
        data[i] = softClip(data[i] * dryMix + copy1[i] * 1.85 + copy2[i] * 1.15, 1.25);
    }
}

/** Creates a 100% click-free, dip-free overlap-add seamless loop by wrapping tail samples into the head. */
function makeSeamlessLoop(data: Float32Array, overlapSamples: number) {
    const len = data.length;
    const ov = Math.min(overlapSamples, Math.floor(len * 0.2));
    if (ov <= 1) return;
    for (let i = 0; i < ov; i++) {
        const t = i / ov;
        const fadeIn = Math.sin(t * Math.PI * 0.5);
        const fadeOut = Math.cos(t * Math.PI * 0.5);
        data[i] = data[i] * fadeIn + data[len - ov + i] * fadeOut;
    }
}

/** Normalizes peak amplitude cleanly to targetPeak if non-silent. */
function normalizePeak(data: Float32Array, targetPeak: number) {
    let maxAbs = 0;
    for (let i = 0; i < data.length; i++) {
        const a = Math.abs(data[i]);
        if (a > maxAbs) maxAbs = a;
    }
    if (maxAbs > 0.0001) {
        const scale = targetPeak / maxAbs;
        for (let i = 0; i < data.length; i++) data[i] *= scale;
    }
}

/** Helper to allocate an AudioBuffer + Float32Array channel view. */
function allocMono(ctx: AudioContext, durationSec: number): { buf: AudioBuffer; d: Float32Array; sr: number; len: number } {
    const sr = ctx.sampleRate;
    const len = Math.max(64, Math.floor(sr * durationSec));
    const buf = ctx.createBuffer(1, len, sr);
    return { buf, d: buf.getChannelData(0), sr, len };
}

/** Multi-layer AAA ballistic gunshot synthesizer (Crack + Sub-Punch + Mechanics + Nordic Winter Tail). */
function createAAAGunshot(
    ctx: AudioContext,
    opts: {
        dur: number;
        crackFreq: number;
        crackDecay: number;
        punchStart: number;
        punchEnd: number;
        punchDecay: number;
        bodyDecay: number;
        drive: number;
        tailGain: number;
        pumpDelay?: number;
        cylinderRingHz?: number;
        motorWhirHz?: number;
        vol?: number;
    }
): AudioBuffer {
    const { buf, d, sr, len } = allocMono(ctx, opts.dur);
    let lpBody = 0;
    let hpCrack = 0;
    let phase = 0;

    for (let i = 0; i < len; i++) {
        const t = i / sr;
        const noise = Math.random() * 2 - 1;

        // 1. Supersonic transient crack (first 8-20ms)
        hpCrack = noise - hpCrack * 0.65;
        const crackEnv = Math.exp(-opts.crackDecay * t);
        const crack = hpCrack * crackEnv * 0.95;

        // 2. Sub-bass muzzle blast punch (phase-continuous exponential pitch drop)
        const pFreq = opts.punchEnd + (opts.punchStart - opts.punchEnd) * Math.exp(-38 * t);
        phase += TWO_PI * pFreq / sr;
        const punchEnv = Math.exp(-opts.punchDecay * t);
        const punch = Math.sin(phase) * punchEnv * 0.85;

        // 3. Mid-low propellant body roar
        lpBody += 0.14 * (noise - lpBody);
        const bodyEnv = Math.exp(-opts.bodyDecay * t);
        const body = lpBody * bodyEnv * 1.15;

        // 4. Optional metallic revolver cylinder ring
        let mech = 0;
        if (opts.cylinderRingHz && t < 0.09) {
            mech += Math.sin(TWO_PI * opts.cylinderRingHz * t) * Math.exp(-42 * t) * 0.18;
        }
        // 5. Optional minigun electric rotary barrel whir
        if (opts.motorWhirHz) {
            mech += Math.sin(TWO_PI * opts.motorWhirHz * t) * 0.08 * Math.exp(-16 * t);
        }
        // 6. Optional shotgun pump-action "ka-chink!"
        if (opts.pumpDelay !== undefined) {
            const p1 = t - opts.pumpDelay;
            if (p1 >= 0 && p1 < 0.07) {
                const rack1 = (noise * 0.45 + Math.sin(TWO_PI * 1650 * p1) * 0.35 + Math.sin(TWO_PI * 3100 * p1) * 0.25) * Math.exp(-55 * p1);
                mech += rack1 * 0.36;
            }
            const p2 = t - (opts.pumpDelay + 0.085);
            if (p2 >= 0 && p2 < 0.075) {
                const rack2 = (noise * 0.40 + Math.sin(TWO_PI * 2200 * p2) * 0.42 + Math.sin(TWO_PI * 3900 * p2) * 0.28) * Math.exp(-50 * p2);
                mech += rack2 * 0.42;
            }
        }

        d[i] = softClip((crack + punch + body + mech) * 0.9, opts.drive);
    }

    // Outdoor Nordic winter slapback reflection tail
    if (opts.tailGain > 0) {
        addOutdoorEcho(d, sr, 0.065, opts.tailGain, 0.145, opts.tailGain * 0.45);
    }
    normalizePeak(d, opts.vol ?? 0.85);
    return buf;
}

/**
 * GENERATORS
 * Pure functions that synthesize AAA AudioBuffers on demand during Warmup.
 */
export const Generators = {
    // ========================================================================
    // 1. UI SOUNDS
    // ========================================================================
    ui_hover: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.045);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const env = Math.exp(-95 * t);
            const tick = Math.sin(TWO_PI * 1400 * t) * 0.5 + Math.sin(TWO_PI * 2800 * t) * 0.25 + (Math.random() * 2 - 1) * 0.15;
            d[i] = tick * env * 0.22;
        }
        return buf;
    },
    ui_click: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.065);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const env = Math.exp(-65 * t);
            const body = Math.sin(TWO_PI * (820 - t * 2600) * t) * 0.55;
            const snap = (Math.random() * 2 - 1) * Math.exp(-160 * t) * 0.45;
            d[i] = softClip(body + snap, 1.2) * env * 0.35;
        }
        return buf;
    },
    ui_confirm: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.16);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const n1 = Math.sin(TWO_PI * 523.25 * t) * Math.exp(-22 * t) * 0.45;
            const n2 = t > 0.045 ? Math.sin(TWO_PI * 783.99 * (t - 0.045)) * Math.exp(-18 * (t - 0.045)) * 0.55 : 0;
            const click = (Math.random() * 2 - 1) * Math.exp(-140 * t) * 0.15;
            d[i] = (n1 + n2 + click) * 0.4;
        }
        return buf;
    },
    ui_pickUp: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.14);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const f = 580 + t * 4200;
            const env = (t < 0.006 ? t / 0.006 : Math.exp(-22 * (t - 0.006)));
            d[i] = (Math.sin(TWO_PI * f * t) * 0.6 + Math.sin(TWO_PI * f * 1.5 * t) * 0.25) * env * 0.28;
        }
        return buf;
    },
    ui_chime: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.65);
        const notes = [523.25, 659.25, 783.99, 1046.5];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            let val = 0;
            for (let idx = 0; idx < notes.length; idx++) {
                const localT = t - idx * 0.085;
                if (localT >= 0) {
                    const env = localT < 0.015 ? localT / 0.015 : Math.exp(-6.5 * (localT - 0.015));
                    val += (Math.sin(TWO_PI * notes[idx] * localT) * 0.75 + Math.sin(TWO_PI * notes[idx] * 2 * localT) * 0.25) * env * 0.14;
                }
            }
            d[i] = val;
        }
        return buf;
    },
    ui_upgrade: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.75);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const baseFreq = t < 0.08 ? 440 : t < 0.16 ? 554.37 : t < 0.26 ? 659.25 : 880;
            const overtone = Math.sin(TWO_PI * (baseFreq * 2.0) * t);
            const env = Math.exp(-5.5 * t);
            const clunk = (Math.random() * 2 - 1) * Math.exp(-90 * t) * 0.22;
            d[i] = (Math.sin(TWO_PI * baseFreq * t) * 0.65 + overtone * 0.25 + clunk) * 0.25 * env;
        }
        return buf;
    },
    ui_open_screen: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.30);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const sweepFreq = 160 + t * 920;
            const baseHum = Math.sin(TWO_PI * 65 * t);
            const wave = Math.sin(TWO_PI * sweepFreq * t) + (Math.sin(TWO_PI * 32 * t) > 0 ? 0.22 : -0.22);
            const env = t < 0.012 ? t / 0.012 : Math.exp(-13 * (t - 0.012));
            const grit = (Math.random() - 0.5) * 0.07;
            d[i] = (wave * 0.48 + baseHum * 0.2 + grit) * 0.16 * env;
        }
        return buf;
    },
    ui_close_screen: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.26);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const sweepFreq = Math.max(55, 860 - t * 2400);
            const env = t < 0.005 ? t / 0.005 : Math.exp(-16 * (t - 0.005));
            const grit = (Math.random() - 0.5) * 0.1;
            d[i] = (Math.sin(TWO_PI * sweepFreq * t) * 0.45 + grit) * 0.16 * env;
        }
        return buf;
    },
    ui_victory: (ctx: AudioContext) => {
        // Nordic dark-triumphal brass/pad swell (D3 - A3 - D4 - F#4 + deep sub)
        const { buf, d, sr, len } = allocMono(ctx, 2.4);
        const freqs = [73.42, 146.83, 220.0, 293.66, 369.99];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const atk = Math.min(1, t / 0.14);
            const env = atk * Math.exp(-1.15 * Math.max(0, t - 0.14));
            let val = 0;
            for (let k = 0; k < freqs.length; k++) {
                const f = freqs[k];
                const det = 1.0 + (k % 2 === 0 ? 0.003 : -0.003);
                val += (Math.sin(TWO_PI * f * t) * 0.65 + Math.sin(TWO_PI * f * 2 * det * t) * 0.22);
            }
            const subHit = Math.sin(TWO_PI * 52 * t) * Math.exp(-10 * t) * 1.1;
            d[i] = softClip((val * 0.14 + subHit * 0.35) * env, 1.2);
        }
        applyBiquad(d, sr, 'lp', 2200, 0.8);
        normalizePeak(d, 0.72);
        return buf;
    },
    ui_defeat: (ctx: AudioContext) => {
        // Somber low minor cello/sub swell (D2 + F2 + C3)
        const { buf, d, sr, len } = allocMono(ctx, 2.8);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const atk = Math.min(1, t / 0.22);
            const env = atk * Math.exp(-0.85 * Math.max(0, t - 0.22));
            const s1 = Math.sin(TWO_PI * 73.42 * t) + 0.4 * Math.sin(TWO_PI * 146.83 * t);
            const s2 = Math.sin(TWO_PI * 87.31 * t) * 0.75;
            const s3 = Math.sin(TWO_PI * 65.41 * t) * 0.65;
            const air = (Math.random() * 2 - 1) * 0.06;
            d[i] = softClip((s1 + s2 + s3 + air) * 0.22 * env, 1.15);
        }
        applyBiquad(d, sr, 'lp', 850, 0.8);
        normalizePeak(d, 0.72);
        return buf;
    },
    ui_discovery: (ctx: AudioContext) => {
        // Mysterious cold fifth resonance (A3 -> E4 -> B4 shimmer)
        const { buf, d, sr, len } = allocMono(ctx, 1.6);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const e1 = Math.min(1, t / 0.03) * Math.exp(-2.2 * t);
            const e2 = t > 0.14 ? Math.min(1, (t - 0.14) / 0.04) * Math.exp(-2.0 * (t - 0.14)) : 0;
            const n1 = Math.sin(TWO_PI * 220 * t) * 0.55 + Math.sin(TWO_PI * 440 * t) * 0.22;
            const n2 = Math.sin(TWO_PI * 329.63 * t) * 0.50 + Math.sin(TWO_PI * 659.25 * t) * 0.18;
            const shimmer = Math.sin(TWO_PI * 987.77 * t) * 0.08 * e2;
            d[i] = (n1 * e1 + n2 * e2 + shimmer) * 0.36;
        }
        return buf;
    },
    ui_challenge: (ctx: AudioContext) => {
        // Distinct crisp tactical military triad (D4 -> F#4 -> A4 -> D5) — clearly distinct from ui_discovery!
        const { buf, d, sr, len } = allocMono(ctx, 1.4);
        const notes = [293.66, 369.99, 440.0, 587.33];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            let val = 0;
            for (let k = 0; k < notes.length; k++) {
                const lt = t - k * 0.095;
                if (lt >= 0) {
                    const env = Math.min(1, lt / 0.008) * Math.exp(-4.0 * lt);
                    const f = notes[k];
                    val += (Math.sin(TWO_PI * f * lt) * 0.65 + Math.sin(TWO_PI * f * 2 * lt) * 0.22) * env;
                }
            }
            const drum = Math.sin(TWO_PI * 95 * t) * Math.exp(-22 * t) * 0.4;
            d[i] = softClip(val * 0.22 + drum * 0.3, 1.1);
        }
        return buf;
    },
    level_up: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 1.4);
        const notes = [220, 329.63, 440, 659.25];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            let val = Math.sin(TWO_PI * 55 * t) * Math.exp(-3.5 * t) * 0.55;
            for (let k = 0; k < notes.length; k++) {
                const lt = t - k * 0.08;
                if (lt >= 0) {
                    const env = Math.min(1, lt / 0.02) * Math.exp(-2.8 * lt);
                    val += Math.sin(TWO_PI * notes[k] * lt) * env * 0.28;
                }
            }
            d[i] = softClip(val, 1.15) * 0.6;
        }
        return buf;
    },
    passive_gained: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.45);
        const notes = [587.33, 880, 1174.66];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            let val = 0;
            for (let k = 0; k < notes.length; k++) {
                const lt = t - k * 0.07;
                if (lt >= 0) val += Math.sin(TWO_PI * notes[k] * lt) * Math.exp(-16 * lt) * 0.18;
            }
            d[i] = val;
        }
        return buf;
    },
    buff_gained: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.45);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const prog = t / 0.45;
            const f = 260 + 520 * prog;
            const env = prog < 0.08 ? prog / 0.08 : Math.exp(-5.5 * (prog - 0.08));
            d[i] = (Math.sin(TWO_PI * f * t) * 0.7 + Math.sin(TWO_PI * f * 1.5 * t) * 0.3) * 0.22 * env;
        }
        return buf;
    },
    debuff_gained: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.5);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const prog = t / 0.5;
            const f = 175 - 115 * prog;
            const saw = ((t * f) % 1) * 2 - 1;
            d[i] = saw * 0.24 * Math.exp(-6.5 * prog);
        }
        applyBiquad(d, sr, 'lp', 650, 1.2);
        return buf;
    },

    // ========================================================================
    // 2. AAA WEAPONS & BALLISTICS
    // ========================================================================
    shot_pistol: (ctx: AudioContext) => createAAAGunshot(ctx, {
        dur: 0.42, crackFreq: 3200, crackDecay: 58, punchStart: 280, punchEnd: 65, punchDecay: 30,
        bodyDecay: 24, drive: 1.7, tailGain: 0.22, vol: 0.80
    }),
    shot_smg: (ctx: AudioContext) => createAAAGunshot(ctx, {
        dur: 0.28, crackFreq: 3600, crackDecay: 72, punchStart: 250, punchEnd: 75, punchDecay: 36,
        bodyDecay: 30, drive: 1.6, tailGain: 0.14, vol: 0.72
    }),
    shot_rifle: (ctx: AudioContext) => createAAAGunshot(ctx, {
        dur: 0.58, crackFreq: 2800, crackDecay: 44, punchStart: 220, punchEnd: 52, punchDecay: 22,
        bodyDecay: 17, drive: 2.1, tailGain: 0.30, vol: 0.88
    }),
    shot_revolver: (ctx: AudioContext) => createAAAGunshot(ctx, {
        dur: 0.82, crackFreq: 2200, crackDecay: 30, punchStart: 190, punchEnd: 38, punchDecay: 14,
        bodyDecay: 11, drive: 2.5, tailGain: 0.42, cylinderRingHz: 1180, vol: 0.94
    }),
    shot_shotgun: (ctx: AudioContext) => createAAAGunshot(ctx, {
        dur: 0.88, crackFreq: 1800, crackDecay: 24, punchStart: 165, punchEnd: 32, punchDecay: 11,
        bodyDecay: 9, drive: 2.7, tailGain: 0.45, pumpDelay: 0.21, vol: 0.96
    }),
    shot_minigun: (ctx: AudioContext) => createAAAGunshot(ctx, {
        dur: 0.24, crackFreq: 3000, crackDecay: 65, punchStart: 240, punchEnd: 68, punchDecay: 34,
        bodyDecay: 28, drive: 1.9, tailGain: 0.12, motorWhirHz: 420, vol: 0.68
    }),
    shot_arc_cannon: (ctx: AudioContext) => {
        // Seamless 2.0s continuous high-voltage plasma arc loop (ZERO rhythmic dropout!)
        const { buf, d, sr, len } = allocMono(ctx, 2.0);
        let crackleHold = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const hum = Math.sin(TWO_PI * 50 * t) * 0.32 + Math.sin(TWO_PI * 100 * t) * 0.24 + Math.sin(TWO_PI * 150 * t) * 0.14;
            const arcMod = 0.72 + 0.28 * Math.sin(TWO_PI * 14 * t) * Math.cos(TWO_PI * 6.5 * t);
            const buzz = Math.sin(TWO_PI * (920 + 260 * Math.sin(TWO_PI * 23 * t)) * t) * 0.16;
            if (Math.random() > 0.985) crackleHold = (Math.random() * 2 - 1) * 0.95;
            else crackleHold *= 0.92;
            const hiss = (Math.random() * 2 - 1) * 0.18;
            d[i] = softClip((hum + buzz + hiss + crackleHold) * arcMod, 1.6);
        }
        makeSeamlessLoop(d, Math.floor(sr * 0.12));
        normalizePeak(d, 0.74);
        return buf;
    },
    arc_chain_zap: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.22);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const env = Math.exp(-20 * t);
            const f = 2200 - 1400 * (t / 0.22) + (Math.random() - 0.5) * 600;
            const snap = (Math.random() > 0.92 ? (Math.random() * 2 - 1) : 0) * 0.85;
            d[i] = softClip((Math.sin(TWO_PI * f * t) * 0.5 + snap) * env, 1.8);
        }
        normalizePeak(d, 0.78);
        return buf;
    },
    shot_flamethrower: (ctx: AudioContext) => {
        // Seamless 2.4s pressurized propane flame jet roar (ZERO click at loop boundary!)
        const { buf, d, sr, len } = allocMono(ctx, 2.4);
        let lp1 = 0, lp2 = 0, modWalk = 0;
        for (let i = 0; i < len; i++) {
            const noise = Math.random() * 2 - 1;
            lp1 += 0.045 * (noise - lp1);
            lp2 += 0.16 * (noise - lp2);
            modWalk += 0.0012 * (noise - modWalk);
            const jetMod = 0.78 + 0.22 * Math.sin(modWalk * 45);
            const hiss = (noise - lp2) * 0.24;
            d[i] = softClip((lp1 * 2.2 + lp2 * 0.9 + hiss) * jetMod, 1.35);
        }
        makeSeamlessLoop(d, Math.floor(sr * 0.18));
        normalizePeak(d, 0.68);
        return buf;
    },
    flamethrower_ignite: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.36);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.09 * (noise - lp);
            const env = (t < 0.03 ? t / 0.03 : Math.exp(-9 * (t - 0.03)));
            const poof = Math.sin(TWO_PI * (140 - t * 220) * t) * Math.exp(-18 * t) * 0.6;
            d[i] = softClip((lp * 1.9 + poof) * env, 1.5);
        }
        normalizePeak(d, 0.82);
        return buf;
    },
    shot_cryo_cannon: (ctx: AudioContext) => {
        // Seamless 2.4s pressurized liquid-nitrogen jet hiss + icy crystalline shimmer
        const { buf, d, sr, len } = allocMono(ctx, 2.4);
        let lp = 0, hpPrev = 0, modWalk = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.22 * (noise - lp);
            const hiss = noise - lp * 0.65;
            const crisp = hiss - hpPrev * 0.55;
            hpPrev = hiss;
            modWalk += 0.0018 * (noise - modWalk);
            const mod = 0.82 + 0.18 * Math.sin(modWalk * 60);
            const crystal = (Math.sin(TWO_PI * 3400 * t) * 0.05 + Math.sin(TWO_PI * 5120 * t) * 0.035) * (0.5 + 0.5 * Math.sin(TWO_PI * 11 * t));
            d[i] = softClip((crisp * 1.35 + lp * 0.55 + crystal) * mod, 1.15);
        }
        applyBiquad(d, sr, 'hp', 650, 0.7);
        makeSeamlessLoop(d, Math.floor(sr * 0.18));
        normalizePeak(d, 0.62);
        return buf;
    },
    cryo_ignite: (ctx: AudioContext) => {
        // Pressurized liquid-nitrogen valve pop + freezing rush
        const { buf, d, sr, len } = allocMono(ctx, 0.32);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const valve = Math.sin(TWO_PI * (920 + t * 1400) * t) * Math.exp(-38 * t) * 0.45;
            const env = (t < 0.025 ? t / 0.025 : Math.exp(-7.5 * (t - 0.025)));
            d[i] = softClip((noise * 0.85 + valve) * env, 1.3);
        }
        applyBiquad(d, sr, 'hp', 900, 0.75);
        normalizePeak(d, 0.74);
        return buf;
    },
    mech_mag_out: (ctx: AudioContext) => {
        // Authentic metallic mag-release click + slide out (FIXES silent zero-buffer!)
        const { buf, d, sr, len } = allocMono(ctx, 0.19);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const click = (Math.sin(TWO_PI * 1950 * t) * 0.4 + noise * 0.55) * Math.exp(-95 * t);
            const slideT = t - 0.035;
            const slide = slideT > 0 ? (noise * 0.35 + Math.sin(TWO_PI * 760 * slideT) * 0.25) * Math.exp(-26 * slideT) : 0;
            d[i] = softClip(click + slide, 1.3) * 0.7;
        }
        applyBiquad(d, sr, 'hp', 320, 0.7);
        normalizePeak(d, 0.68);
        return buf;
    },
    mech_mag_in: (ctx: AudioContext) => {
        // Authentic mag lock-in + crisp bolt/slide rack "clack-chk!" (FIXES silent zero-buffer!)
        const { buf, d, sr, len } = allocMono(ctx, 0.32);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const lock = (Math.sin(TWO_PI * 420 * t) * 0.5 + Math.sin(TWO_PI * 2400 * t) * 0.3 + noise * 0.45) * Math.exp(-65 * t);
            const r1 = t - 0.11;
            const rackBack = r1 > 0 ? (noise * 0.5 + Math.sin(TWO_PI * 1750 * r1) * 0.35) * Math.exp(-52 * r1) : 0;
            const r2 = t - 0.19;
            const rackFwd = r2 > 0 ? (noise * 0.55 + Math.sin(TWO_PI * 2850 * r2) * 0.45 + Math.sin(TWO_PI * 520 * r2) * 0.35) * Math.exp(-60 * r2) : 0;
            d[i] = softClip(lock * 0.8 + rackBack * 0.65 + rackFwd * 0.9, 1.4);
        }
        normalizePeak(d, 0.76);
        return buf;
    },
    mech_empty_click: (ctx: AudioContext) => {
        // Dry crisp metallic firing-pin click ("tck!")
        const { buf, d, sr, len } = allocMono(ctx, 0.055);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const pin = (Math.sin(TWO_PI * 2600 * t) * 0.4 + Math.sin(TWO_PI * 4300 * t) * 0.35 + noise * 0.5) * Math.exp(-130 * t);
            d[i] = softClip(pin, 1.5);
        }
        normalizePeak(d, 0.65);
        return buf;
    },
    weapon_throw: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.24);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += (0.04 + 0.18 * Math.sin(Math.PI * t / 0.24)) * (noise - lp);
            const env = Math.sin(Math.PI * t / 0.24);
            d[i] = lp * env * 1.4;
        }
        normalizePeak(d, 0.58);
        return buf;
    },
    weapon_shell_casing: (ctx: AudioContext) => {
        // Tiny brass shell tinkling twice on frozen ground
        const { buf, d, sr, len } = allocMono(ctx, 0.28);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const h1 = (Math.sin(TWO_PI * 5400 * t) + 0.6 * Math.sin(TWO_PI * 7900 * t)) * Math.exp(-55 * t);
            const t2 = t - 0.11;
            const h2 = t2 > 0 ? (Math.sin(TWO_PI * 5600 * t2) + 0.5 * Math.sin(TWO_PI * 8200 * t2)) * Math.exp(-70 * t2) * 0.55 : 0;
            d[i] = (h1 + h2) * 0.22;
        }
        return buf;
    },

    // ========================================================================
    // 3. EXPLOSIONS, THROWABLES, ELEMENTAL & GORE
    // ========================================================================
    explosion: (ctx: AudioContext) => {
        // Massive 4-layer cinematic grenade blast + outdoor winter reflection tail
        const { buf, d, sr, len } = allocMono(ctx, 1.9);
        let lpBody = 0, lpTail = 0;
        let subPhase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const crack = noise * Math.exp(-58 * t) * 1.15;
            const subFreq = 32 + 75 * Math.exp(-16 * t);
            subPhase += TWO_PI * subFreq / sr;
            const thump = Math.sin(subPhase) * Math.exp(-4.2 * t) * 0.95;
            lpBody += 0.08 * (noise - lpBody);
            const body = lpBody * Math.exp(-2.8 * t) * 1.75;
            lpTail += 0.025 * (noise - lpTail);
            const tail = t > 0.14 ? lpTail * Math.exp(-1.7 * (t - 0.14)) * 1.1 : 0;
            d[i] = softClip(crack + thump + body + tail, 1.85);
        }
        addOutdoorEcho(d, sr, 0.12, 0.34, 0.27, 0.18);
        normalizePeak(d, 0.95);
        return buf;
    },
    explosion_water: (ctx: AudioContext) => {
        // Muffled hydro-boom + surging upward water geyser + falling splash cascade
        const { buf, d, sr, len } = allocMono(ctx, 2.0);
        let lpBoom = 0, lpRain = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lpBoom += 0.03 * (noise - lpBoom);
            const hydro = (Math.sin(TWO_PI * (44 + 14 * Math.sin(t * 9)) * t) * 0.65 + lpBoom * 1.8) * Math.exp(-3.0 * t);
            const geyserEnv = t > 0.08 ? Math.min(1, (t - 0.08) / 0.15) * Math.exp(-1.9 * (t - 0.08)) : 0;
            lpRain += 0.18 * (noise - lpRain);
            const splash = (noise - lpRain * 0.4) * geyserEnv * 0.65;
            d[i] = softClip(hydro + splash, 1.35);
        }
        normalizePeak(d, 0.90);
        return buf;
    },
    splash_water: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.62);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.12 * (noise - lp);
            const splash = (noise * 0.55 + lp * 0.8) * Math.exp(-5.5 * t);
            const bubble = Math.sin(TWO_PI * (140 + 420 * t) * t) * Math.exp(-16 * t) * 0.32;
            d[i] = softClip(splash + bubble, 1.15);
        }
        normalizePeak(d, 0.72);
        return buf;
    },
    grenade_impact: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.24);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const clank = (Math.sin(TWO_PI * 460 * t) * 0.45 + Math.sin(TWO_PI * 1180 * t) * 0.35 + Math.sin(TWO_PI * 2450 * t) * 0.2) * Math.exp(-28 * t);
            const grit = (Math.random() * 2 - 1) * Math.exp(-45 * t) * 0.35;
            d[i] = softClip(clank + grit, 1.3);
        }
        normalizePeak(d, 0.72);
        return buf;
    },
    molotov_impact: (ctx: AudioContext) => {
        // Razor-sharp glass bottle shatter + instant roaring fuel ignition WHOOSH!
        const { buf, d, sr, len } = allocMono(ctx, 0.95);
        let lpFire = 0;
        const shardTimes = [0.0, 0.014, 0.032, 0.055, 0.088, 0.13];
        const shardFreqs = [3400, 4850, 6100, 4150, 7200, 5300];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            // Multi-shard crystalline shatter
            let glass = noise * Math.exp(-42 * t) * 0.55;
            for (let s = 0; s < shardTimes.length; s++) {
                const dt = t - shardTimes[s];
                if (dt >= 0 && dt < 0.16) {
                    glass += (Math.sin(TWO_PI * shardFreqs[s] * dt) * 0.35 + Math.sin(TWO_PI * shardFreqs[s] * 1.41 * dt) * 0.2) * Math.exp(-38 * dt);
                }
            }
            // Instant liquid fuel whoosh ignition (starts 25ms after glass breaks)
            const ft = t - 0.025;
            let fire = 0;
            if (ft > 0) {
                lpFire += 0.065 * (noise - lpFire);
                const fireEnv = Math.min(1, ft / 0.05) * Math.exp(-3.2 * ft);
                fire = (lpFire * 2.1 + Math.sin(TWO_PI * 95 * ft) * Math.exp(-12 * ft) * 0.5) * fireEnv;
            }
            d[i] = softClip(glass * 0.75 + fire * 0.9, 1.4);
        }
        normalizePeak(d, 0.88);
        return buf;
    },
    fire_ignite: (ctx: AudioContext) => Generators.flamethrower_ignite(ctx),
    fire_zone_loop: (ctx: AudioContext) => {
        // Seamless 3.2s burning gasoline/molotov fire pool loop (roaring flames + snappy crackles)
        const { buf, d, sr, len } = allocMono(ctx, 3.2);
        let lp1 = 0, lp2 = 0, crackle = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp1 += 0.022 * (noise - lp1);
            lp2 += 0.11 * (noise - lp2);
            const gust = 0.76 + 0.24 * Math.sin(TWO_PI * 0.9 * t) * Math.cos(TWO_PI * 0.55 * t);
            if (Math.random() > 0.9965) crackle = (Math.random() * 2 - 1) * 0.75;
            else crackle *= 0.86;
            d[i] = softClip((lp1 * 2.2 + lp2 * 0.75 + crackle * 0.55) * gust, 1.25);
        }
        makeSeamlessLoop(d, Math.floor(sr * 0.25));
        normalizePeak(d, 0.65);
        return buf;
    },
    flashbang_impact: (ctx: AudioContext) => {
        // Blinding sharp concussive crack + metallic canister ring
        const { buf, d, sr, len } = allocMono(ctx, 0.75);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const bang = noise * Math.exp(-26 * t) * 1.2;
            const ping = (Math.sin(TWO_PI * 2650 * t) * 0.4 + Math.sin(TWO_PI * 4120 * t) * 0.25) * Math.exp(-8.5 * t);
            const sub = Math.sin(TWO_PI * 110 * t) * Math.exp(-32 * t) * 0.6;
            d[i] = softClip(bang + ping + sub, 2.0);
        }
        addOutdoorEcho(d, sr, 0.08, 0.28, 0.18, 0.14);
        normalizePeak(d, 0.92);
        return buf;
    },
    flashbang_ring: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 2.2);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const env = Math.min(1, t / 0.06) * Math.exp(-1.45 * t);
            d[i] = (Math.sin(TWO_PI * 3850 * t) * 0.7 + Math.sin(TWO_PI * 3910 * t) * 0.3) * env * 0.16;
        }
        return buf;
    },
    shrapnel: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.45);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const f1 = 2900 - 1800 * (t / 0.45);
            const f2 = 4100 - 2400 * (t / 0.45);
            const env = Math.sin(Math.PI * t / 0.45) * Math.exp(-4.5 * t);
            d[i] = (Math.sin(TWO_PI * f1 * t) * 0.5 + Math.sin(TWO_PI * f2 * t) * 0.35 + (Math.random() * 2 - 1) * 0.2) * env * 0.35;
        }
        return buf;
    },
    ice_shatter_erupt: (ctx: AudioContext) => {
        // Massive crystalline frost-spike eruption + deep ice crack for Gårdsherren landing!
        const { buf, d, sr, len } = allocMono(ctx, 1.25);
        let lp = 0;
        const shards = [0.0, 0.02, 0.045, 0.08, 0.12, 0.17, 0.24, 0.33];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const boom = Math.sin(TWO_PI * (42 + 65 * Math.exp(-18 * t)) * t) * Math.exp(-6.5 * t) * 0.95;
            lp += 0.08 * (noise - lp);
            const frostBlast = (noise - lp * 0.5) * Math.exp(-3.8 * t) * 0.65;
            let ice = 0;
            for (let s = 0; s < shards.length; s++) {
                const dt = t - shards[s];
                if (dt >= 0 && dt < 0.22) {
                    const bf = 2600 + s * 490;
                    ice += (Math.sin(TWO_PI * bf * dt) * 0.35 + Math.sin(TWO_PI * bf * 1.53 * dt) * 0.22) * Math.exp(-26 * dt);
                }
            }
            d[i] = softClip(boom + frostBlast + ice * 0.7, 1.5);
        }
        normalizePeak(d, 0.92);
        return buf;
    },
    steam_hiss: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.65);
        let last = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const white = Math.random() * 2 - 1;
            last = white - last * 0.88;
            d[i] = last * 0.28 * Math.exp(-6.5 * t);
        }
        return buf;
    },
    gore_gib_explode: (ctx: AudioContext) => {
        // Visceral AAA gib explosion: heavy wet low rupture + bone cracks + arterial spray!
        const { buf, d, sr, len } = allocMono(ctx, 0.68);
        let lpWet = 0, squish = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const rupture = Math.sin(TWO_PI * (120 * Math.exp(-16 * t) + 36) * t) * Math.exp(-10 * t) * 0.95;
            lpWet += (0.06 + 0.14 * Math.sin(t * 55)) * (noise - lpWet);
            const wetBurst = lpWet * Math.exp(-5.2 * t) * 1.85;
            // Bone snap transients
            const snap1 = (t < 0.035 ? noise * Math.exp(-120 * t) : 0) * 0.9;
            const snap2 = (t > 0.045 && t < 0.09 ? noise * Math.exp(-110 * (t - 0.045)) : 0) * 0.75;
            // Wet splatter hiss
            squish = noise - squish * 0.72;
            const spray = squish * Math.exp(-8 * t) * 0.45;
            d[i] = softClip(rupture + wetBurst + snap1 + snap2 + spray, 1.75);
        }
        normalizePeak(d, 0.90);
        return buf;
    },
    gore_land_splat: (ctx: AudioContext) => {
        // Heavy wet meaty chunk hitting snow
        const { buf, d, sr, len } = allocMono(ctx, 0.16);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += (0.09 + 0.08 * Math.sin(t * 95)) * (noise - lp);
            const thud = Math.sin(TWO_PI * (95 - t * 280) * t) * Math.exp(-26 * t) * 0.55;
            const wet = lp * Math.exp(-22 * t) * 1.4;
            d[i] = softClip(thud + wet, 1.4);
        }
        normalizePeak(d, 0.58);
        return buf;
    },
    body_fall_snow: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.34);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.05 * (noise - lp);
            const thud = Math.sin(TWO_PI * (62 * Math.exp(-12 * t) + 28) * t) * Math.exp(-12 * t) * 0.85;
            const snowPack = lp * Math.exp(-14 * t) * 1.25;
            const cloth = (noise - lp) * Math.exp(-24 * t) * 0.16;
            d[i] = softClip(thud + snowPack + cloth, 1.35);
        }
        normalizePeak(d, 0.72);
        return buf;
    },
    body_fall_water: (ctx: AudioContext) => Generators.splash_water(ctx),
    combat_parry: (ctx: AudioContext) => {
        // Sharp evasive dodge/parry deflection whoosh (replaces UI_CLICK!)
        const { buf, d, sr, len } = allocMono(ctx, 0.24);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.22 * (noise - lp);
            const whoosh = (noise - lp * 0.5) * Math.sin(Math.PI * t / 0.24) * 0.7;
            const deflect = Math.sin(TWO_PI * (980 - t * 2200) * t) * Math.exp(-28 * t) * 0.45;
            d[i] = softClip(whoosh + deflect, 1.35);
        }
        normalizePeak(d, 0.74);
        return buf;
    },

    // ========================================================================
    // 4. FOOTSTEPS (All Surfaces + Heavy Boss Stomp)
    // ========================================================================
    step_snow: (ctx: AudioContext) => {
        // Two-phase cold Nordic snow crunch (heel strike + snow squeak compaction)
        const { buf, d, sr, len } = allocMono(ctx, 0.26);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.10 * (noise - lp);
            const phase1 = (lp * 0.18 + (noise - lp) * 0.055) * Math.exp(-22 * t);
            const t2 = t - 0.055;
            const phase2 = t2 > 0 ? ((noise - lp) * 0.045 + lp * 0.08) * Math.exp(-28 * t2) : 0;
            d[i] = phase1 + phase2;
        }
        return buf;
    },
    step_asphalt: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.14);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.28 * (noise - lp);
            const heel = Math.sin(TWO_PI * 195 * t) * Math.exp(-42 * t) * 0.16;
            const grit = (noise - lp * 0.5) * Math.exp(-52 * t) * 0.08;
            d[i] = heel + grit;
        }
        return buf;
    },
    step_concrete: (ctx: AudioContext) => Generators.step_asphalt(ctx),
    step_heavy: (ctx: AudioContext) => {
        // Heavy Tank / Boss ground-shaking stomp
        const { buf, d, sr, len } = allocMono(ctx, 0.32);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.06 * (noise - lp);
            const sub = Math.sin(TWO_PI * (55 * Math.exp(-12 * t) + 26) * t) * Math.exp(-11 * t) * 0.78;
            const crunch = lp * Math.exp(-15 * t) * 0.65;
            d[i] = softClip(sub + crunch, 1.4);
        }
        normalizePeak(d, 0.78);
        return buf;
    },
    step_metal: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.17);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.45 * (noise - lp);
            const ring = (Math.sin(TWO_PI * 520 * t) * 0.08 + Math.sin(TWO_PI * 1240 * t) * 0.05) * Math.exp(-26 * t);
            const clank = (noise - lp) * 0.07 * Math.exp(-55 * t);
            d[i] = ring + clank;
        }
        return buf;
    },
    step_wood: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.20);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.12 * (noise - lp);
            const hollow = Math.sin(TWO_PI * 145 * t) * 0.14 * Math.exp(-24 * t) + lp * 0.12 * Math.exp(-22 * t);
            const knock = noise * 0.03 * Math.exp(-45 * t);
            d[i] = hollow + knock;
        }
        return buf;
    },
    step_water: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.30);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.06 * (noise - lp);
            d[i] = noise * 0.13 * Math.exp(-15 * t) + lp * 0.19 * Math.exp(-10 * t);
        }
        return buf;
    },
    step_dirt: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.22);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.08 * (noise - lp);
            d[i] = noise * 0.055 * Math.exp(-38 * t) + lp * 0.22 * Math.exp(-13 * t);
        }
        return buf;
    },
    step_gravel: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.24);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.38 * (noise - lp);
            const stones = (noise - lp) * 0.13 * Math.exp(-32 * t);
            const thud = lp * 0.06 * Math.exp(-24 * t);
            d[i] = stones + thud;
        }
        return buf;
    },
    step_vegetation: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.35);
        let lp = 0, hp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            hp = noise - hp * 0.84;
            lp += 0.10 * (noise - lp);
            let snap = 0;
            if (i > 0 && i % Math.floor(sr * 0.022) === 0 && Math.random() > 0.65) {
                snap = (Math.random() * 2 - 1) * 0.055 * Math.exp(-38 * t);
            }
            d[i] = (hp * 0.095 * Math.exp(-9 * t) + lp * 0.06 * Math.exp(-14 * t) + snap) * 0.85;
        }
        return buf;
    },

    // ========================================================================
    // 5. SURFACE IMPACTS (Complete Material Matrix)
    // ========================================================================
    impact_flesh: (ctx: AudioContext) => {
        // Realistic wet ballistic flesh hit (NO 150Hz bongo!)
        const { buf, d, sr, len } = allocMono(ctx, 0.16);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.14 * (noise - lp);
            const thwack = Math.sin(TWO_PI * (115 * Math.exp(-24 * t) + 52) * t) * Math.exp(-26 * t) * 0.55;
            const wet = lp * Math.exp(-20 * t) * 1.15;
            const rip = (noise - lp) * Math.exp(-52 * t) * 0.4;
            d[i] = softClip(thwack + wet + rip, 1.4);
        }
        normalizePeak(d, 0.68);
        return buf;
    },
    impact_metal: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.38);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const ric = Math.sin(TWO_PI * (1650 + 620 * Math.exp(-18 * t)) * t) * 0.25 * Math.exp(-18 * t);
            const ring = Math.sin(TWO_PI * 920 * t) * 0.18 * Math.exp(-11 * t);
            const spark = (Math.random() * 2 - 1) * 0.28 * Math.exp(-75 * t);
            d[i] = softClip(ric + ring + spark, 1.25);
        }
        normalizePeak(d, 0.65);
        return buf;
    },
    impact_concrete: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.22);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.25 * (noise - lp);
            const crack = noise * 0.35 * Math.exp(-55 * t);
            const chip = lp * 0.30 * Math.exp(-24 * t);
            const thud = Math.sin(TWO_PI * 165 * t) * 0.25 * Math.exp(-38 * t);
            d[i] = softClip(crack + chip + thud, 1.3);
        }
        normalizePeak(d, 0.62);
        return buf;
    },
    impact_wood: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.22);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const thud = Math.sin(TWO_PI * 135 * t) * 0.32 * Math.exp(-24 * t);
            const splinter = (Math.sin(TWO_PI * 480 * t) * 0.18 + noise * 0.35) * Math.exp(-42 * t);
            d[i] = softClip(thud + splinter, 1.3);
        }
        normalizePeak(d, 0.65);
        return buf;
    },
    impact_glass: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.45);
        const freqs = [2800, 3950, 5200, 6700, 4450];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            let sh = (Math.random() * 2 - 1) * Math.exp(-32 * t) * 0.35;
            for (let k = 0; k < freqs.length; k++) {
                const lt = t - k * 0.018;
                if (lt >= 0) sh += Math.sin(TWO_PI * freqs[k] * lt) * Math.exp(-22 * lt) * 0.22;
            }
            d[i] = softClip(sh, 1.3);
        }
        normalizePeak(d, 0.72);
        return buf;
    },
    impact_water: (ctx: AudioContext) => {
        // Snappy bullet plunk/splash into water
        const { buf, d, sr, len } = allocMono(ctx, 0.28);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const plunk = Math.sin(TWO_PI * (240 + 750 * t) * t) * Math.exp(-26 * t) * 0.45;
            const spray = (Math.random() * 2 - 1) * Math.exp(-16 * t) * 0.35;
            d[i] = plunk + spray;
        }
        normalizePeak(d, 0.62);
        return buf;
    },
    impact_snow: (ctx: AudioContext) => {
        // Soft muffled snow poof
        const { buf, d, sr, len } = allocMono(ctx, 0.18);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.09 * (noise - lp);
            d[i] = lp * Math.exp(-22 * t) * 1.1;
        }
        normalizePeak(d, 0.50);
        return buf;
    },
    impact_dirt: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.20);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.14 * (noise - lp);
            d[i] = (lp * 0.9 + noise * 0.2) * Math.exp(-20 * t);
        }
        normalizePeak(d, 0.56);
        return buf;
    },
    impact_plant: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.22);
        let hp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            hp = noise - hp * 0.8;
            const twig = Math.sin(TWO_PI * 760 * t) * Math.exp(-55 * t) * 0.35;
            d[i] = hp * Math.exp(-18 * t) * 0.45 + twig;
        }
        normalizePeak(d, 0.54);
        return buf;
    },

    // ========================================================================
    // 6. ZOMBIES & BOSSES (Formant-Synthesized Organic Vocals & Attacks!)
    // ========================================================================
    walker_groan: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 1.35);
        let phase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const prog = t / 1.35;
            const env = Math.sin(Math.PI * Math.pow(prog, 0.65));
            const f0 = 78 - 22 * prog + Math.sin(TWO_PI * 7 * t) * 4.5 + (Math.random() - 0.5) * 6;
            phase += TWO_PI * f0 / sr;
            const glottal = ((phase / TWO_PI) % 1) * 2 - 1; // Rich sawtooth vocal cords
            const phlegm = (Math.random() * 2 - 1) * (0.35 + 0.25 * Math.sin(TWO_PI * 26 * t));
            d[i] = (glottal * 0.62 + phlegm * 0.45) * env;
        }
        applyVocalFormants(d, sr, 340, 820, 3.2, 4.0, 0.14);
        normalizePeak(d, 0.68);
        return buf;
    },
    zombie_idle_groan: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 1.5);
        let phase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const prog = t / 1.5;
            const env = Math.sin(Math.PI * prog);
            const f0 = 64 - 12 * prog + Math.sin(TWO_PI * 5 * t) * 3;
            phase += TWO_PI * f0 / sr;
            const saw = ((phase / TWO_PI) % 1) * 2 - 1;
            const breath = (Math.random() * 2 - 1) * 0.55;
            d[i] = (saw * 0.42 + breath * 0.58) * env;
        }
        applyVocalFormants(d, sr, 290, 720, 2.8, 3.5, 0.12);
        normalizePeak(d, 0.46);
        return buf;
    },
    runner_scream: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.78);
        let phase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const prog = t / 0.78;
            const env = Math.min(1, prog / 0.12) * Math.pow(1 - prog, 0.75);
            const f0 = 260 + 210 * Math.sin(Math.PI * Math.min(1, prog * 1.4)) + Math.sin(TWO_PI * 34 * t) * 18;
            phase += TWO_PI * f0 / sr;
            const saw = ((phase / TWO_PI) % 1) * 2 - 1;
            const rasp = (Math.random() * 2 - 1) * 0.55;
            d[i] = (saw * 0.58 + rasp * 0.48) * env;
        }
        applyVocalFormants(d, sr, 690, 1780, 3.5, 4.5, 0.18);
        normalizePeak(d, 0.74);
        return buf;
    },
    tank_roar: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 1.85);
        let phase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const prog = t / 1.85;
            const env = Math.min(1, prog / 0.10) * Math.exp(-1.5 * prog) * (1 - prog * 0.4);
            const f0 = (56 + 48 * Math.sin(Math.PI * prog * 0.85)) * (1 + 0.16 * Math.sin(TWO_PI * 15 * t));
            phase += TWO_PI * f0 / sr;
            const saw = ((phase / TWO_PI) % 1) * 2 - 1;
            const sub = Math.sin(phase * 0.5) * 0.45;
            const grit = (Math.random() * 2 - 1) * 0.48;
            d[i] = (saw * 0.55 + sub + grit * 0.45) * env;
        }
        applyVocalFormants(d, sr, 210, 560, 2.8, 3.6, 0.25);
        normalizePeak(d, 0.85);
        return buf;
    },
    bloater_gurgle: (ctx: AudioContext) => {
        // Replaces robotic bloater_beep: wet bubbling necrotic gas gurgle & pressure swell!
        const { buf, d, sr, len } = allocMono(ctx, 0.95);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const prog = t / 0.95;
            const env = Math.sin(Math.PI * prog);
            const noise = Math.random() * 2 - 1;
            lp += 0.08 * (noise - lp);
            const bubbleMod = 0.5 + 0.5 * Math.sin(TWO_PI * (11 + 8 * prog) * t);
            const gurgle = Math.sin(TWO_PI * (145 + 95 * bubbleMod) * t) * bubbleMod * 0.55;
            const wetHiss = lp * (0.8 + 0.7 * bubbleMod);
            d[i] = softClip((gurgle + wetHiss) * env, 1.4);
        }
        applyVocalFormants(d, sr, 320, 680, 3.0, 3.0, 0.25);
        normalizePeak(d, 0.72);
        return buf;
    },
    zombie_attack_hit: (ctx: AudioContext) => {
        // Heavy arm swipe whoosh + meaty impact thump
        const { buf, d, sr, len } = allocMono(ctx, 0.28);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.16 * (noise - lp);
            const whoosh = (noise - lp * 0.4) * Math.sin(Math.PI * Math.min(1, t / 0.14)) * 0.55;
            const st = t - 0.06;
            const slam = st > 0 ? (Math.sin(TWO_PI * (115 - st * 320) * st) * 0.7 + lp * 0.9) * Math.exp(-22 * st) : 0;
            d[i] = softClip(whoosh + slam, 1.5);
        }
        normalizePeak(d, 0.78);
        return buf;
    },
    zombie_attack_bite: (ctx: AudioContext) => {
        // Sharp snapping jaw crunch + wet tearing flesh chomp
        const { buf, d, sr, len } = allocMono(ctx, 0.34);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.15 * (noise - lp);
            const snap = (noise * 0.75 + Math.sin(TWO_PI * 820 * t) * 0.4) * Math.exp(-55 * t);
            const tearT = t - 0.045;
            const tear = tearT > 0 ? (lp * 1.4 + noise * 0.35 * Math.sin(tearT * 85)) * Math.exp(-14 * tearT) : 0;
            d[i] = softClip(snap + tear, 1.6);
        }
        normalizePeak(d, 0.80);
        return buf;
    },
    zombie_attack_smash: (ctx: AudioContext) => {
        // Massive ground-pound slam (Tank Smash / Runner Pounce / Heavy impact)
        const { buf, d, sr, len } = allocMono(ctx, 0.72);
        let lp = 0;
        let phase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const f = 34 + 90 * Math.exp(-22 * t);
            phase += TWO_PI * f / sr;
            const sub = Math.sin(phase) * Math.exp(-6.5 * t) * 1.1;
            lp += 0.07 * (noise - lp);
            const debris = (lp * 1.4 + noise * 0.45 * Math.exp(-25 * t)) * Math.exp(-5.0 * t);
            d[i] = softClip(sub + debris, 1.75);
        }
        normalizePeak(d, 0.90);
        return buf;
    },
    zombie_attack_screech: (ctx: AudioContext) => Generators.runner_scream(ctx),
    zombie_death_shot: (ctx: AudioContext) => {
        // Dying guttural exhale + muffled body collapse into snow
        const { buf, d, sr, len } = allocMono(ctx, 0.58);
        let phase = 0, lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const f0 = 95 - 52 * Math.min(1, t / 0.35);
            phase += TWO_PI * f0 / sr;
            const groan = (((phase / TWO_PI) % 1) * 2 - 1) * Math.exp(-9 * t) * 0.42;
            lp += 0.07 * (noise - lp);
            const ft = t - 0.16;
            const fallThud = ft > 0 ? (Math.sin(TWO_PI * 58 * ft) * 0.55 + lp * 1.1) * Math.exp(-15 * ft) : 0;
            d[i] = softClip(groan + fallThud, 1.35);
        }
        applyBiquad(d, sr, 'lp', 1350, 0.9);
        normalizePeak(d, 0.72);
        return buf;
    },
    zombie_death_explode: (ctx: AudioContext) => {
        // Bloater pressurized rupture + wet gore explosion!
        const { buf, d, sr, len } = allocMono(ctx, 1.15);
        let lp = 0, phase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const f = 36 + 110 * Math.exp(-18 * t);
            phase += TWO_PI * f / sr;
            const boom = Math.sin(phase) * Math.exp(-5.0 * t) * 1.05;
            lp += (0.07 + 0.12 * Math.sin(t * 48)) * (noise - lp);
            const wetGore = lp * Math.exp(-3.4 * t) * 1.9 + noise * Math.exp(-35 * t) * 0.8;
            d[i] = softClip(boom + wetGore, 1.8);
        }
        addOutdoorEcho(d, sr, 0.09, 0.25, 0.20, 0.12);
        normalizePeak(d, 0.92);
        return buf;
    },
    zombie_death_burn: (ctx: AudioContext) => {
        // Sizzling flames + raspy choked burning death
        const { buf, d, sr, len } = allocMono(ctx, 1.4);
        let phase = 0, lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.15 * (noise - lp);
            const sizzle = (noise - lp * 0.4) * Math.exp(-2.2 * t) * 0.36;
            const crackle = Math.random() > 0.992 ? (Math.random() * 2 - 1) * 0.65 * Math.exp(-1.5 * t) : 0;
            const f0 = 140 - 65 * (t / 1.4) + Math.sin(TWO_PI * 19 * t) * 12;
            phase += TWO_PI * f0 / sr;
            const choke = (((phase / TWO_PI) % 1) * 2 - 1) * Math.exp(-3.2 * t) * 0.35;
            d[i] = softClip(sizzle + crackle + choke, 1.3);
        }
        normalizePeak(d, 0.72);
        return buf;
    },
    zombie_death_electrocuted: (ctx: AudioContext) => {
        // High-voltage discharge spasms + snapping arcs + body drop
        const { buf, d, sr, len } = allocMono(ctx, 1.35);
        let crackle = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const env = Math.exp(-2.1 * t);
            const pulse = 0.4 + 0.6 * Math.pow(Math.max(0, Math.sin(TWO_PI * 9 * t)), 0.5);
            const hum = (Math.sin(TWO_PI * 50 * t) * 0.4 + Math.sin(TWO_PI * 150 * t) * 0.25) * env * pulse;
            if (Math.random() > 0.985) crackle = (Math.random() * 2 - 1) * 0.9;
            else crackle *= 0.88;
            d[i] = softClip(hum + crackle * env * pulse * 0.75, 1.65);
        }
        normalizePeak(d, 0.80);
        return buf;
    },
    zombie_death_drown: (ctx: AudioContext) => {
        // Bubbling water gurgle + frantic splashes fading out
        const { buf, d, sr, len } = allocMono(ctx, 1.25);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const env = Math.exp(-2.0 * t);
            const noise = Math.random() * 2 - 1;
            lp += 0.12 * (noise - lp);
            const bub = Math.sin(TWO_PI * (160 + 280 * Math.abs(Math.sin(TWO_PI * 6.5 * t))) * t) * 0.45 * Math.abs(Math.sin(TWO_PI * 6.5 * t));
            d[i] = (bub + lp * 0.85 + noise * 0.2) * env * 0.7;
        }
        normalizePeak(d, 0.72);
        return buf;
    },

    // --- BOSS SPECIAL ATTACKS ---
    boss_electric_charge: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.9);
        let phase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const prog = t / 0.9;
            const f = 90 + 680 * prog * prog;
            phase += TWO_PI * f / sr;
            const whine = Math.sin(phase) * 0.35 + Math.sin(phase * 2) * 0.18;
            const snap = Math.random() > 0.975 ? (Math.random() * 2 - 1) * 0.85 : 0;
            d[i] = softClip((whine + snap) * (0.25 + 0.75 * prog), 1.5);
        }
        normalizePeak(d, 0.78);
        return buf;
    },
    boss_electric_beam: (ctx: AudioContext) => {
        // Extended 1.5s roaring composite plasma beam + transformer sub-roar + snapping lightning!
        const { buf, d, sr, len } = allocMono(ctx, 1.5);
        let crackle = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const atk = Math.min(1, t / 0.04);
            const rel = t > 1.1 ? Math.exp(-8 * (t - 1.1)) : 1.0;
            const env = atk * rel;
            const hum = Math.sin(TWO_PI * 60 * t) * 0.55 + Math.sin(TWO_PI * 120 * t) * 0.35 + Math.sin(TWO_PI * 240 * t) * 0.18;
            const plasma = Math.sin(TWO_PI * (780 + 240 * Math.sin(TWO_PI * 29 * t)) * t) * 0.24;
            if (Math.random() > 0.98) crackle = (Math.random() * 2 - 1) * 0.95;
            else crackle *= 0.90;
            d[i] = softClip((hum + plasma + crackle * 0.8) * env, 1.8);
        }
        normalizePeak(d, 0.90);
        return buf;
    },
    boss_magnetic_chain: (ctx: AudioContext) => {
        // Heavy rattling iron chains + electromagnetic sub-drone!
        const { buf, d, sr, len } = allocMono(ctx, 1.35);
        const clinks = [0.02, 0.11, 0.19, 0.28, 0.39, 0.49, 0.61, 0.74, 0.88, 1.02];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const env = Math.min(1, t / 0.05) * Math.exp(-1.15 * t);
            const lfo = Math.sin(TWO_PI * 7.5 * t);
            const magHum = (Math.sin(TWO_PI * (65 + lfo * 14) * t) * 0.55 + Math.sin(TWO_PI * 130 * t) * 0.28) * env;
            let chain = 0;
            for (let c = 0; c < clinks.length; c++) {
                const dt = t - clinks[c];
                if (dt >= 0 && dt < 0.14) {
                    const f = 1400 + (c % 4) * 420;
                    chain += (Math.sin(TWO_PI * f * dt) * 0.38 + Math.sin(TWO_PI * f * 1.62 * dt) * 0.28 + (Math.random() * 2 - 1) * 0.25) * Math.exp(-36 * dt);
                }
            }
            d[i] = softClip(magHum + chain * 0.75, 1.55);
        }
        normalizePeak(d, 0.88);
        return buf;
    },
    boss_freeze_jump: (ctx: AudioContext) => Generators.ice_shatter_erupt(ctx),
    boss_screech: (ctx: AudioContext) => {
        // Extended 1.85s terrifying multi-formant resonant horror screech!
        const { buf, d, sr, len } = allocMono(ctx, 1.85);
        let p1 = 0, p2 = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const prog = t / 1.85;
            const env = Math.min(1, prog / 0.06) * Math.exp(-1.35 * prog);
            const f1 = 680 - 320 * prog + Math.sin(TWO_PI * 38 * t) * 110;
            const f2 = 1040 - 480 * prog + Math.sin(TWO_PI * 52 * t) * 145;
            p1 += TWO_PI * f1 / sr;
            p2 += TWO_PI * f2 / sr;
            const saw1 = ((p1 / TWO_PI) % 1) * 2 - 1;
            const saw2 = ((p2 / TWO_PI) % 1) * 2 - 1;
            const sub = Math.sin(TWO_PI * 75 * t) * 0.35;
            const rasp = (Math.random() * 2 - 1) * 0.35;
            d[i] = (saw1 * 0.4 + saw2 * 0.35 + sub + rasp) * env;
        }
        applyVocalFormants(d, sr, 880, 2150, 3.0, 3.8, 0.25);
        addOutdoorEcho(d, sr, 0.11, 0.32, 0.24, 0.18);
        normalizePeak(d, 0.88);
        return buf;
    },

    // ========================================================================
    // 7. PLAYER & FAMILY VOCALS (Formant-Filtered Human Realism)
    // ========================================================================
    voice_hurt: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.24);
        let phase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const prog = t / 0.24;
            const env = Math.min(1, prog / 0.08) * Math.exp(-8 * prog);
            const f0 = 148 - 55 * prog;
            phase += TWO_PI * f0 / sr;
            const saw = ((phase / TWO_PI) % 1) * 2 - 1;
            const breath = (Math.random() * 2 - 1) * 0.45;
            d[i] = (saw * 0.6 + breath * 0.4) * env;
        }
        applyVocalFormants(d, sr, 520, 1180, 3.2, 4.0, 0.14);
        normalizePeak(d, 0.72);
        return buf;
    },
    voice_cough: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.46);
        let phase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const e1 = t < 0.18 ? Math.sin(Math.PI * t / 0.18) * Math.exp(-10 * t) : 0;
            const t2 = t - 0.22;
            const e2 = t2 >= 0 && t2 < 0.20 ? Math.sin(Math.PI * t2 / 0.20) * Math.exp(-9 * t2) * 0.85 : 0;
            const env = e1 + e2;
            phase += TWO_PI * 135 / sr;
            const glot = (((phase / TWO_PI) % 1) * 2 - 1) * 0.38;
            const breath = (Math.random() * 2 - 1) * 0.72;
            d[i] = (glot + breath) * env;
        }
        applyVocalFormants(d, sr, 580, 1450, 2.5, 3.5, 0.18);
        normalizePeak(d, 0.65);
        return buf;
    },
    voice_death_scream: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.95);
        let phase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const prog = t / 0.95;
            const env = Math.min(1, prog / 0.08) * Math.exp(-2.8 * prog);
            const f0 = 235 - 125 * prog + Math.sin(TWO_PI * 14 * t) * 9;
            phase += TWO_PI * f0 / sr;
            const saw = ((phase / TWO_PI) % 1) * 2 - 1;
            const breath = (Math.random() * 2 - 1) * 0.5;
            d[i] = (saw * 0.62 + breath * 0.42) * env;
        }
        applyVocalFormants(d, sr, 660, 1380, 3.2, 3.8, 0.16);
        normalizePeak(d, 0.78);
        return buf;
    },
    voice_crying: (ctx: AudioContext) => {
        // Human breathy sobbing bursts through vocal formants (NO 330Hz theremin!)
        const { buf, d, sr, len } = allocMono(ctx, 1.45);
        let phase = 0;
        const sobs = [0.05, 0.48, 0.92];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            let env = 0;
            let f0 = 285;
            for (let s = 0; s < sobs.length; s++) {
                const dt = t - sobs[s];
                if (dt >= 0 && dt < 0.34) {
                    const p = dt / 0.34;
                    env += Math.sin(Math.PI * p) * Math.exp(-2.2 * p) * (1 - s * 0.18);
                    f0 = 310 - 65 * p + Math.sin(TWO_PI * 7 * dt) * 6;
                }
            }
            phase += TWO_PI * f0 / sr;
            const glot = (((phase / TWO_PI) % 1) * 2 - 1) * 0.42;
            const breath = (Math.random() * 2 - 1) * 0.62;
            d[i] = (glot + breath) * env;
        }
        applyVocalFormants(d, sr, 540, 1550, 3.8, 4.5, 0.10);
        normalizePeak(d, 0.52);
        return buf;
    },
    voice_cheer: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.85);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const env = Math.min(1, t / 0.05) * Math.exp(-3.0 * t);
            const s1 = Math.sin(TWO_PI * 392.0 * t);
            const s2 = Math.sin(TWO_PI * 493.88 * t);
            const s3 = Math.sin(TWO_PI * 587.33 * t);
            d[i] = (s1 + s2 + s3) * 0.2 * env;
        }
        return buf;
    },
    voice_kiss: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.22);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const env = Math.exp(-28 * t);
            const pop = Math.sin(TWO_PI * (950 - t * 3400) * t) * 0.45;
            const lip = (Math.random() * 2 - 1) * Math.exp(-65 * t) * 0.25;
            d[i] = (pop + lip) * env * 0.45;
        }
        return buf;
    },

    // ========================================================================
    // 8. VEHICLES (Unique Engines, Starter, Air Brakes, Real Skid & Crash!)
    // ========================================================================
    vehicle_engine_car: (ctx: AudioContext) => {
        // Seamless 2.5s 4-cyl/V6 gasoline engine rumble (ZERO 10Hz buzz artifact!)
        const { buf, d, sr, len } = allocMono(ctx, 2.5);
        let lp = 0;
        const f = 48; // Base idle combustion frequency (scaled live by playbackRate 0.85..2.2x!)
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.06 * (noise - lp);
            const p1 = Math.sin(TWO_PI * f * t) * 0.50;
            const p2 = Math.sin(TWO_PI * f * 2 * t) * 0.34;
            const p3 = Math.sin(TWO_PI * f * 3 * t) * 0.18;
            const sub = Math.sin(TWO_PI * (f * 0.5) * t) * 0.32;
            const exhaust = lp * (0.45 + 0.35 * Math.sin(TWO_PI * f * t));
            d[i] = softClip(p1 + p2 + p3 + sub + exhaust, 1.45);
        }
        applyBiquad(d, sr, 'lp', 680, 0.8);
        makeSeamlessLoop(d, Math.floor(sr * 0.15));
        normalizePeak(d, 0.65);
        return buf;
    },
    vehicle_engine_truck: (ctx: AudioContext) => {
        // Seamless 2.5s deep 34Hz heavy diesel clatter + subtle turbo hum (Bus, Timber Truck, Ambulance)
        const { buf, d, sr, len } = allocMono(ctx, 2.5);
        let lp = 0;
        const f = 34;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.09 * (noise - lp);
            const pulse = Math.pow(0.5 + 0.5 * Math.sin(TWO_PI * f * t), 2.0);
            const sub = Math.sin(TWO_PI * f * t) * 0.55 + Math.sin(TWO_PI * f * 2 * t) * 0.35;
            const dieselKnock = lp * (0.6 + 1.1 * pulse);
            const turbo = Math.sin(TWO_PI * 760 * t) * 0.04;
            d[i] = softClip(sub + dieselKnock + turbo, 1.65);
        }
        applyBiquad(d, sr, 'lp', 540, 0.9);
        makeSeamlessLoop(d, Math.floor(sr * 0.15));
        normalizePeak(d, 0.72);
        return buf;
    },
    vehicle_engine_tractor: (ctx: AudioContext) => {
        // Seamless 2.5s raw slow-chugging agricultural diesel (Tractor!)
        const { buf, d, sr, len } = allocMono(ctx, 2.5);
        let lp = 0;
        const f = 19; // Distinct slow chug-chug-chug!
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.11 * (noise - lp);
            const chug = Math.pow(0.5 + 0.5 * Math.sin(TWO_PI * f * t), 3.0);
            const thump = Math.sin(TWO_PI * (f * 2) * t) * 0.45 + Math.sin(TWO_PI * (f * 4) * t) * 0.25;
            const clatter = lp * (0.45 + 1.45 * chug);
            d[i] = softClip(thump + clatter, 1.75);
        }
        applyBiquad(d, sr, 'lp', 620, 0.85);
        makeSeamlessLoop(d, Math.floor(sr * 0.18));
        normalizePeak(d, 0.72);
        return buf;
    },
    vehicle_engine_boat: (ctx: AudioContext) => {
        // Seamless 2.5s outboard motor burble + rhythmic water hull wake!
        const { buf, d, sr, len } = allocMono(ctx, 2.5);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.09 * (noise - lp);
            const motor = (Math.sin(TWO_PI * 38 * t) * 0.45 + Math.sin(TWO_PI * 76 * t) * 0.28) * (0.85 + 0.15 * Math.sin(TWO_PI * 4 * t));
            const wake = (noise * 0.28 + lp * 0.75) * (0.65 + 0.35 * Math.sin(TWO_PI * 3.2 * t));
            d[i] = softClip(motor + wake, 1.35);
        }
        applyBiquad(d, sr, 'lp', 950, 0.75);
        makeSeamlessLoop(d, Math.floor(sr * 0.15));
        normalizePeak(d, 0.65);
        return buf;
    },
    vehicle_start: (ctx: AudioContext) => {
        // Starter motor crank-crank-crank -> ignition catch!
        const { buf, d, sr, len } = allocMono(ctx, 0.85);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.08 * (noise - lp);
            let val = 0;
            if (t < 0.52) {
                const crank = 0.45 + 0.55 * Math.sin(TWO_PI * 6.5 * t);
                val = (Math.sin(TWO_PI * (115 + 35 * crank) * t) * 0.4 + Math.sin(TWO_PI * 240 * t) * 0.2 + lp * 0.7) * crank;
            } else {
                const ct = t - 0.52;
                const catchEnv = Math.min(1, ct / 0.04) * Math.exp(-5.5 * ct);
                val = (Math.sin(TWO_PI * (88 - ct * 90) * ct) * 0.65 + lp * 1.4) * catchEnv;
            }
            d[i] = softClip(val, 1.5);
        }
        normalizePeak(d, 0.76);
        return buf;
    },
    vehicle_air_brake: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.45);
        let hp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            hp = noise - hp * 0.82;
            const env = Math.min(1, t / 0.015) * Math.exp(-7.5 * t);
            d[i] = hp * env * 0.55;
        }
        normalizePeak(d, 0.60);
        return buf;
    },
    vehicle_skid: (ctx: AudioContext) => {
        // Real high-friction tire screech (replaces ambient_wind!)
        const { buf, d, sr, len } = allocMono(ctx, 1.6);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const mod = 1 + 0.04 * Math.sin(TWO_PI * 11 * t);
            const s1 = Math.sin(TWO_PI * 1380 * mod * t) * 0.35;
            const s2 = Math.sin(TWO_PI * 2040 * mod * t) * 0.28;
            d[i] = softClip(s1 + s2 + noise * 0.32, 1.35);
        }
        applyBiquad(d, sr, 'bp', 1750, 2.2);
        makeSeamlessLoop(d, Math.floor(sr * 0.14));
        normalizePeak(d, 0.55);
        return buf;
    },
    vehicle_skid_snow: (ctx: AudioContext) => {
        // Heavy compacted snow & gravel tire slide
        const { buf, d, sr, len } = allocMono(ctx, 1.6);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const noise = Math.random() * 2 - 1;
            lp += 0.22 * (noise - lp);
            d[i] = softClip((noise - lp * 0.3) * 0.85, 1.2);
        }
        applyBiquad(d, sr, 'bp', 950, 0.9);
        makeSeamlessLoop(d, Math.floor(sr * 0.14));
        normalizePeak(d, 0.62);
        return buf;
    },
    vehicle_impact: (ctx: AudioContext) => {
        // Heavy crunching sheet-metal crash + chassis thud + rattling glass
        const { buf, d, sr, len } = allocMono(ctx, 0.62);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.12 * (noise - lp);
            const thud = Math.sin(TWO_PI * (78 * Math.exp(-14 * t) + 34) * t) * Math.exp(-9 * t) * 0.95;
            const crunch = (lp * 1.4 + noise * 0.65 * Math.exp(-18 * t)) * Math.exp(-8 * t);
            const metal = (Math.sin(TWO_PI * 540 * t) * 0.25 + Math.sin(TWO_PI * 1290 * t) * 0.18) * Math.exp(-14 * t);
            d[i] = softClip(thud + crunch + metal, 1.8);
        }
        normalizePeak(d, 0.90);
        return buf;
    },

    // ========================================================================
    // 9. UTILITY & WORLD PROPS
    // ========================================================================
    dash: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.34);
        let last = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            last = (last + 0.18 * noise) / 1.18;
            const sweep = 1.0 - t / 0.34;
            d[i] = last * sweep * Math.exp(-5.5 * t) * 0.55;
        }
        return buf;
    },
    radio: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.46);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const staticN = (Math.random() * 2 - 1) * 0.18;
            const blip = Math.sin(TWO_PI * 1850 * t) * (t < 0.08 ? 0.25 : 0);
            d[i] = (staticN + blip) * Math.exp(-9 * t);
        }
        applyBiquad(d, sr, 'bp', 1400, 1.1);
        return buf;
    },
    heartbeat: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.62);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            let thump = 0;
            if (t < 0.16) thump += Math.sin(TWO_PI * 44 * t) * Math.exp(-24 * t);
            if (t >= 0.24 && t < 0.40) {
                const dt = t - 0.24;
                thump += Math.sin(TWO_PI * 36 * dt) * Math.exp(-32 * dt) * 0.8;
            }
            d[i] = softClip(thump * 0.9, 1.3);
        }
        return buf;
    },
    chest_open: (ctx: AudioContext) => {
        // Iron latch clank + creaking wooden chest lid
        const { buf, d, sr, len } = allocMono(ctx, 0.55);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const latch = (Math.sin(TWO_PI * 1650 * t) * 0.35 + (Math.random() * 2 - 1) * 0.3) * Math.exp(-55 * t);
            const ct = t - 0.06;
            const creak = ct > 0 ? Math.sin(TWO_PI * (92 + Math.sin(TWO_PI * 6 * ct) * 24) * ct) * 0.32 * Math.exp(-5.5 * ct) : 0;
            d[i] = softClip(latch + creak, 1.25);
        }
        normalizePeak(d, 0.68);
        return buf;
    },
    loot_scrap: (ctx: AudioContext) => {
        // Crisp metallic scrap piece clink
        const { buf, d, sr, len } = allocMono(ctx, 0.22);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const p1 = Math.sin(TWO_PI * 1920 * t) * 0.55 + Math.sin(TWO_PI * 3140 * t) * 0.35;
            const p2 = t > 0.04 ? Math.sin(TWO_PI * 2480 * (t - 0.04)) * 0.4 * Math.exp(-32 * (t - 0.04)) : 0;
            d[i] = (p1 * Math.exp(-28 * t) + p2) * 0.4;
        }
        return buf;
    },
    door_open: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.42);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const handle = (Math.sin(TWO_PI * 1400 * t) * 0.35 + (Math.random() * 2 - 1) * 0.3) * Math.exp(-75 * t);
            const ct = t - 0.05;
            const creak = ct > 0 ? (Math.sin(TWO_PI * (135 - ct * 45) * ct) * 0.28 + (Math.random() * 2 - 1) * 0.06) * Math.exp(-7 * ct) : 0;
            d[i] = softClip(handle + creak, 1.25);
        }
        normalizePeak(d, 0.65);
        return buf;
    },
    door_shut: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.34);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const thump = Math.sin(TWO_PI * (88 * Math.exp(-16 * t) + 38) * t) * 0.65 * Math.exp(-14 * t);
            const latch = (Math.random() * 2 - 1) * 0.35 * Math.exp(-65 * t);
            d[i] = softClip(thump + latch, 1.5);
        }
        normalizePeak(d, 0.78);
        return buf;
    },
    door_knock: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 0.62);
        const knockIntervals = [0.0, 0.18, 0.36];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            let val = 0;
            for (let k = 0; k < knockIntervals.length; k++) {
                const lt = t - knockIntervals[k];
                if (lt >= 0 && lt < 0.14) {
                    val += Math.sin(TWO_PI * 135 * lt) * 0.55 * Math.exp(-26 * lt) + Math.sin(TWO_PI * 360 * lt) * 0.25 * Math.exp(-42 * lt);
                }
            }
            d[i] = val;
        }
        return buf;
    },
    owl_hoot: (ctx: AudioContext) => {
        // Authentic Nordic nocturnal tawny owl (420 -> 375 Hz airy double-hoot with cold forest echo!)
        const { buf, d, sr, len } = allocMono(ctx, 1.85);
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const h1 = t < 0.36 ? Math.sin(Math.PI * t / 0.36) : 0;
            const h2 = (t > 0.52 && t < 1.05) ? Math.sin(Math.PI * (t - 0.52) / 0.53) : 0;
            const f = t < 0.42 ? (425 - t * 35) : (395 - (t - 0.52) * 55 + Math.sin(TWO_PI * 6 * t) * 8);
            const flute = Math.sin(TWO_PI * f * t) * 0.75 + Math.sin(TWO_PI * f * 2 * t) * 0.12 + (Math.random() * 2 - 1) * 0.08;
            d[i] = flute * (h1 * 0.7 + h2) * 0.24;
        }
        addOutdoorEcho(d, sr, 0.22, 0.35, 0.45, 0.18);
        return buf;
    },
    bird_ambience: (ctx: AudioContext) => {
        // Thematic dark Nordic winter raven caw (NOT cheerful summer songbirds!)
        const { buf, d, sr, len } = allocMono(ctx, 1.6);
        const caws = [0.1, 0.65];
        let phase = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            let env = 0, f = 310;
            for (let c = 0; c < caws.length; c++) {
                const dt = t - caws[c];
                if (dt >= 0 && dt < 0.34) {
                    const p = dt / 0.34;
                    env += Math.sin(Math.PI * p);
                    f = 340 - 70 * p + Math.sin(TWO_PI * 28 * dt) * 18;
                }
            }
            phase += TWO_PI * f / sr;
            const saw = ((phase / TWO_PI) % 1) * 2 - 1;
            d[i] = (saw * 0.55 + (Math.random() * 2 - 1) * 0.35) * env * 0.24;
        }
        applyVocalFormants(d, sr, 780, 1650, 3.0, 3.5, 0.1);
        addOutdoorEcho(d, sr, 0.18, 0.32, 0.38, 0.16);
        normalizePeak(d, 0.38);
        return buf;
    },

    // ========================================================================
    // 10. AMBIENT LOOPS (Seamless Nordic Winter Horror Environments)
    // ========================================================================
    ambient_wind: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 10.0);
        let lp = 0, whistleLp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const white = Math.random() * 2 - 1;
            lp = (lp + 0.018 * white) / 1.018;
            whistleLp += 0.08 * (white - whistleLp);
            const gust = 0.62 + 0.38 * Math.sin(TWO_PI * 0.1 * t) * Math.cos(TWO_PI * 0.2 * t);
            const treeWhistle = (whistleLp - lp) * 0.16 * gust;
            d[i] = lp * 3.1 * gust + treeWhistle;
        }
        makeSeamlessLoop(d, Math.floor(sr * 0.8));
        normalizePeak(d, 0.60);
        return buf;
    },
    ambient_forest: (ctx: AudioContext) => {
        // Dark Nordic winter pine forest at night: icy wind in needles + frost wood creaks (NO summer birds!)
        const { buf, d, sr, len } = allocMono(ctx, 10.0);
        let lp = 0, hp = 0;
        const creaks = [2.4, 7.1];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const white = Math.random() * 2 - 1;
            lp += 0.014 * (white - lp);
            hp = white - hp * 0.90;
            const breeze = 0.65 + 0.35 * Math.sin(TWO_PI * 0.1 * t + 0.7);
            let val = lp * 2.1 * breeze + hp * 0.025 * breeze;
            for (let c = 0; c < creaks.length; c++) {
                const dt = t - creaks[c];
                if (dt >= 0 && dt < 0.75) {
                    const env = Math.sin(Math.PI * dt / 0.75);
                    val += Math.sin(TWO_PI * (74 + 18 * Math.sin(TWO_PI * 3.5 * dt)) * dt) * env * 0.055;
                }
            }
            d[i] = val;
        }
        makeSeamlessLoop(d, Math.floor(sr * 0.8));
        normalizePeak(d, 0.52);
        return buf;
    },
    ambient_storm: (ctx: AudioContext) => {
        // Seamless Nordic blizzard gusts (NO constant 120Hz sine, ZERO loop dip!)
        const { buf, d, sr, len } = allocMono(ctx, 10.0);
        let lp = 0, bp = 0, bpPrev = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            const gust = 0.58 + 0.42 * Math.sin(TWO_PI * 0.2 * t) * Math.sin(TWO_PI * 0.1 * t + 1.1);
            lp += 0.015 * (noise - lp);
            // Sweeping wind howl via gentle resonant difference filter
            const alpha = 0.035 + 0.03 * gust;
            bp += alpha * (noise - bp);
            const howl = (bp - bpPrev) * 1.45 * gust;
            bpPrev += 0.02 * (bp - bpPrev);
            d[i] = lp * 2.6 * (0.75 + 0.25 * gust) + howl * 0.65;
        }
        makeSeamlessLoop(d, Math.floor(sr * 0.9));
        normalizePeak(d, 0.68);
        return buf;
    },
    ambient_cave: (ctx: AudioContext) => {
        // Cold subterranean cave draft + REAL 90ms upward-sweeping echoing water droplets!
        const { buf, d, sr, len } = allocMono(ctx, 12.0);
        let lp = 0;
        const dripTimes = [1.1, 3.4, 5.8, 7.2, 9.6, 10.8];
        const dripFreqs = [880, 1120, 760, 1340, 940, 1050];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.009 * (noise - lp);
            let val = lp * 1.65 + Math.sin(TWO_PI * 36 * t) * 0.025;
            for (let k = 0; k < dripTimes.length; k++) {
                const dt = t - dripTimes[k];
                if (dt >= 0 && dt < 0.11) {
                    // Authentic water-droplet upward pitch chirp (air bubble resonance!)
                    const f = dripFreqs[k] * (1.0 + dt * 5.8);
                    const env = Math.min(1, dt / 0.004) * Math.exp(-36 * dt);
                    val += Math.sin(TWO_PI * f * dt) * env * 0.24;
                }
            }
            d[i] = val;
        }
        // Subtle cavernous reflection on droplets
        addOutdoorEcho(d, sr, 0.16, 0.35, 0.34, 0.20);
        makeSeamlessLoop(d, Math.floor(sr * 0.8));
        normalizePeak(d, 0.56);
        return buf;
    },
    ambient_metal: (ctx: AudioContext) => {
        // Creaking industrial steel wind & distant groaning girders (NO raw 50/220Hz sines!)
        const { buf, d, sr, len } = allocMono(ctx, 10.0);
        let lp = 0;
        const groans = [1.8, 6.2];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.016 * (noise - lp);
            let val = lp * 1.8 + Math.sin(TWO_PI * 52 * t) * 0.025;
            for (let g = 0; g < groans.length; g++) {
                const dt = t - groans[g];
                if (dt >= 0 && dt < 1.6) {
                    const env = Math.sin(Math.PI * dt / 1.6);
                    val += (Math.sin(TWO_PI * (118 + 16 * Math.sin(dt * 2)) * dt) * 0.07 + Math.sin(TWO_PI * 238 * dt) * 0.03) * env;
                }
            }
            d[i] = val;
        }
        makeSeamlessLoop(d, Math.floor(sr * 0.8));
        normalizePeak(d, 0.52);
        return buf;
    },
    ambient_scrapyard: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 10.0);
        let lp = 0;
        const clanks = [1.4, 4.7, 8.1];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.018 * (noise - lp);
            let val = lp * 1.9;
            for (let c = 0; c < clanks.length; c++) {
                const dt = t - clanks[c];
                if (dt >= 0 && dt < 0.45) {
                    val += (Math.sin(TWO_PI * 620 * dt) * 0.07 + Math.sin(TWO_PI * 1080 * dt) * 0.04) * Math.exp(-12 * dt);
                }
            }
            d[i] = val;
        }
        makeSeamlessLoop(d, Math.floor(sr * 0.8));
        normalizePeak(d, 0.50);
        return buf;
    },
    ambient_water_shore: (ctx: AudioContext) => {
        const { buf, d, sr, len } = allocMono(ctx, 8.0);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.05 * (noise - lp);
            const lap = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(TWO_PI * 0.25 * t), 2.0);
            d[i] = lp * 1.5 * lap;
        }
        makeSeamlessLoop(d, Math.floor(sr * 0.7));
        normalizePeak(d, 0.48);
        return buf;
    },
    ambient_fire: (ctx: AudioContext) => {
        // Warm organic campfire (14s seamless random-walk rumble + pillowy hiss + dry wood snaps!)
        const { buf, d, sr, len } = allocMono(ctx, 14.0);
        let lp = 0, hissLp1 = 0, hissLp2 = 0, lickLp = 0, hissModLp = 0;
        const snaps = [1.8, 4.9, 8.3, 11.4];
        for (let i = 0; i < len; i++) {
            const t = i / sr;
            const noise = Math.random() * 2 - 1;
            lp += 0.008 * (noise - lp);
            lickLp += 0.00012 * (noise - lickLp);
            const rumble = lp * 0.46 * (0.75 + 0.25 * Math.sin(lickLp * 80));

            hissLp1 += 0.06 * (noise - hissLp1);
            hissLp2 += 0.06 * (hissLp1 - hissLp2);
            hissModLp += 0.00009 * (noise - hissModLp);
            const hiss = hissLp2 * 0.025 * (0.8 + 0.2 * Math.sin(hissModLp * 60));

            let crackles = 0;
            for (let s = 0; s < snaps.length; s++) {
                const dt = t - snaps[s];
                if (dt >= 0 && dt < 0.16) {
                    crackles += noise * Math.exp(-dt * 850) * 0.38 + Math.sin(TWO_PI * (580 + s * 60) * dt) * Math.exp(-dt * 420) * 0.22;
                }
                if (dt >= 0.032 && dt < 0.18) {
                    const dt2 = dt - 0.032;
                    crackles += noise * Math.exp(-dt2 * 1150) * 0.20;
                }
            }
            d[i] = (rumble + hiss + crackles) * 0.85;
        }
        makeSeamlessLoop(d, Math.floor(sr * 0.5));
        return buf;
    },

    // ========================================================================
    // 11. ATMOSPHERIC NORDIC MUSIC (Seamless Dark Cinema Loops)
    // ========================================================================
    music_prologue: (ctx: AudioContext) => _genMusicPrologue(ctx),
    music_epilogue: (ctx: AudioContext) => _genMusicEpilogue(ctx),
    music_camp: (ctx: AudioContext) => _genMusicCamp(ctx),
    music_gameplay: (ctx: AudioContext) => _genMusicGameplay(ctx),
    music_boss: (ctx: AudioContext) => _genMusicBoss(ctx),
    music_death: (ctx: AudioContext) => _genMusicDeath(ctx),
};

// ============================================================================
// API WRAPPERS (Clean Bus Routing, Spatial Panning & Pitch Variation)
// ============================================================================

export const UISounds = {
    playHover: () => audioEngine.playSound(SoundID.UI_HOVER, 0.24),
    playClick: () => audioEngine.playSound(SoundID.UI_CLICK, 0.42),
    playConfirm: () => audioEngine.playSound(SoundID.UI_CONFIRM, 0.45),
    playUpgrade: () => audioEngine.playSound(SoundID.UI_UPGRADE, 0.55),
    playOpenScreen: () => audioEngine.playSound(SoundID.UI_OPEN_SCREEN, 0.72),
    playCloseScreen: () => audioEngine.playSound(SoundID.UI_CLOSE_SCREEN, 0.72),
    playPickUp: () => audioEngine.playSound(SoundID.UI_PICKUP, 0.50),
    playVictory: () => audioEngine.playSound(SoundID.UI_VICTORY, 0.68),
    playDefeat: () => audioEngine.playSound(SoundID.UI_DEFEAT, 0.72),
    playDiscovery: () => audioEngine.playSound(SoundID.UI_DISCOVERY, 0.65),
    playChallenge: () => audioEngine.playSound(SoundID.UI_CHALLENGE, 0.70),
};

export const GamePlaySounds = {
    playFootstep: (material: MATERIAL_TYPE, isRight: boolean, isRushing: boolean = false) => {
        const id = FOOTSTEP_MAP[material] || SoundID.FOOTSTEP_SNOW;
        const pitch = (isRushing ? 0.86 : 1.0) + (isRight ? 0.035 : -0.035) + (Math.random() - 0.5) * 0.1;
        audioEngine.playSound(id, isRushing ? 0.15 : 0.11, pitch);
    },
    playVegetationStep: (isRight: boolean, velocityScale: number = 1.0) => {
        const pitch = 0.88 + (isRight ? 0.06 : 0.0) + Math.random() * 0.12;
        audioEngine.playSound(SoundID.FOOTSTEP_VEGETATION, Math.min(0.28, 0.16 * velocityScale), pitch);
    },
    playImpact: (material: MATERIAL_TYPE, pos?: THREE.Vector3) => {
        const id = IMPACT_MAP[material] || SoundID.IMPACT_STONE;
        const rate = 0.90 + Math.random() * 0.20;
        if (pos) audioEngine.playSpatialSound(id, pos, 0.48, 45, rate);
        else audioEngine.playSound(id, 0.36, rate);
    },
    playGoreExplode: (pos?: THREE.Vector3) => {
        const rate = 0.88 + Math.random() * 0.24;
        if (pos) audioEngine.playSpatialSound(SoundID.GORE_GIB_EXPLODE, pos, 0.78, 55, rate);
        else audioEngine.playSound(SoundID.GORE_GIB_EXPLODE, 0.72, rate);
    },
    playGoreSplat: (pos?: THREE.Vector3) => {
        const rate = 0.82 + Math.random() * 0.36;
        if (pos) audioEngine.playSpatialSound(SoundID.GORE_LAND_SPLAT, pos, 0.36, 35, rate, 0.04);
        else audioEngine.playSound(SoundID.GORE_LAND_SPLAT, 0.32, rate, false, 0.04);
    },
    playBodyFall: (inWater: boolean, pos?: THREE.Vector3) => {
        const id = inWater ? SoundID.BODY_FALL_WATER : SoundID.BODY_FALL_SNOW;
        const rate = 0.88 + Math.random() * 0.22;
        if (pos) audioEngine.playSpatialSound(id, pos, 0.55, 42, rate);
        else audioEngine.playSound(id, 0.48, rate);
    },
    playChestOpen: () => audioEngine.playSound(SoundID.CHEST_OPEN, 0.62),
    playLootScrap: () => audioEngine.playSound(SoundID.LOOT_SCRAP, 0.28, 0.92 + Math.random() * 0.18),
    playSwimming: () => audioEngine.playSound(SoundID.WATER_SPLASH, 0.18, 0.92 + Math.random() * 0.15),
    playWaterSplash: (pos?: THREE.Vector3) => {
        const rate = 0.9 + Math.random() * 0.2;
        if (pos) audioEngine.playSpatialSound(SoundID.WATER_SPLASH, pos, 0.48, 42, rate);
        else audioEngine.playSound(SoundID.WATER_SPLASH, 0.42, rate);
    },
    playWaterExplosion: (pos?: THREE.Vector3) => {
        audioEngine.duckMix(0.55, 0.16, 0.5);
        if (pos) audioEngine.playSpatialSound(SoundID.WATER_EXPLOSION, pos, 0.95, 110);
        else audioEngine.playSound(SoundID.WATER_EXPLOSION, 0.85);
    },
};

export const WeaponSounds = {
    playShot: (weaponId: WeaponID) => {
        let id = SoundID.SHOT_PISTOL;
        let vol = 0.78;
        if (weaponId === WeaponID.SMG) { id = SoundID.SHOT_SMG; vol = 0.68; }
        else if (weaponId === WeaponID.RIFLE) { id = SoundID.SHOT_RIFLE; vol = 0.82; }
        else if (weaponId === WeaponID.REVOLVER) { id = SoundID.SHOT_REVOLVER; vol = 0.90; }
        else if (weaponId === WeaponID.SHOTGUN) { id = SoundID.SHOT_SHOTGUN; vol = 0.92; }
        else if (weaponId === WeaponID.MINIGUN) { id = SoundID.SHOT_MINIGUN; vol = 0.62; }

        const pitch = 0.94 + Math.random() * 0.12;
        audioEngine.playSound(id, vol, pitch, false, 0.025);

        // Subtle brass shell casing tinkle on ejected-brass ballistic firearms
        if (weaponId === WeaponID.PISTOL || weaponId === WeaponID.SMG || weaponId === WeaponID.RIFLE || weaponId === WeaponID.MINIGUN) {
            if (Math.random() < 0.45) {
                audioEngine.playSound(SoundID.WEAPON_SHELL_CASING, 0.14, 0.88 + Math.random() * 0.24, false, 0.08);
            }
        }
    },
    playEmpty: () => audioEngine.playSound(SoundID.WEAPON_EMPTY, 0.48),
    playReload: () => audioEngine.playSound(SoundID.WEAPON_RELOAD, 0.56),
    playMagOut: () => audioEngine.playSound(SoundID.WEAPON_SWITCH, 0.48),
    playMagIn: () => audioEngine.playSound(SoundID.WEAPON_RELOAD, 0.58),
    playEmptyClick: () => audioEngine.playSound(SoundID.WEAPON_EMPTY, 0.50),
    playWeaponSwap: () => audioEngine.playSound(SoundID.WEAPON_SWITCH, 0.42),
    playThrow: () => audioEngine.playSound(SoundID.WEAPON_THROW, 0.48, 0.92 + Math.random() * 0.16),
    playArcCannon: () => audioEngine.playLoop(SoundID.SHOT_ARC_CANNON, 0.48),
    stopArcCannon: () => audioEngine.stopLoop(SoundID.SHOT_ARC_CANNON, 0.10),
    playArcChainZap: (pos?: THREE.Vector3) => {
        const rate = 0.85 + Math.random() * 0.35;
        if (pos) audioEngine.playSpatialSound(SoundID.ARC_CHAIN_ZAP, pos, 0.42, 42, rate, 0.06);
        else audioEngine.playSound(SoundID.ARC_CHAIN_ZAP, 0.38, rate, false, 0.06);
    },
    playFlamethrower: () => {
        const idx = audioEngine.playLoop(SoundID.SHOT_FLAMETHROWER, 0.42, 1.0);
        return idx;
    },
    playFlamethrowerIgnite: () => audioEngine.playSound(SoundID.FLAMETHROWER_IGNITE, 0.55, 0.95 + Math.random() * 0.1),
    stopFlamethrower: () => audioEngine.stopLoop(SoundID.SHOT_FLAMETHROWER, 0.14),
    playCryoCannon: () => {
        const idx = audioEngine.playLoop(SoundID.SHOT_CRYO_CANNON, 0.42, 1.0);
        return idx !== -1;
    },
    playCryoIgnite: () => audioEngine.playSound(SoundID.CRYO_IGNITE, 0.52, 0.95 + Math.random() * 0.1),
    stopCryoCannon: () => audioEngine.stopLoop(SoundID.SHOT_CRYO_CANNON, 0.14),
    playExplosion: (pos: THREE.Vector3) => {
        audioEngine.duckMix(0.50, 0.16, 0.55);
        audioEngine.playSpatialSound(SoundID.EXPLOSION, pos, 1.0, 125.0, 0.92 + Math.random() * 0.14);
        haptic.explosion();
    },
    playGrenadeDetonate: (pos: THREE.Vector3, hitWater: boolean = false) => {
        audioEngine.duckMix(0.48, 0.16, 0.55);
        if (hitWater) {
            audioEngine.playSpatialSound(SoundID.WATER_EXPLOSION, pos, 0.95, 115.0);
            haptic.explosionWater();
        } else {
            audioEngine.playSpatialSound(SoundID.EXPLOSION, pos, 1.0, 125.0, 0.94 + Math.random() * 0.12);
            audioEngine.playSpatialSound(SoundID.SHRAPNEL, pos, 0.45, 75.0, 0.9 + Math.random() * 0.2);
            haptic.explosion();
        }
    },
    playMolotovDetonate: (pos: THREE.Vector3, hitWater: boolean = false) => {
        if (hitWater) {
            audioEngine.playSpatialSound(SoundID.WATER_SPLASH, pos, 0.65, 75.0);
            audioEngine.playSpatialSound(SoundID.STEAM_HISS, pos, 0.55, 65.0);
        } else {
            // Crisp glass bottle shatter + roaring gasoline ignition WHOOSH (NOT grenade explosion!)
            audioEngine.playSpatialSound(SoundID.MOLOTOV_IMPACT, pos, 0.92, 95.0, 0.95 + Math.random() * 0.1);
        }
    },
    playFlashbangDetonate: (pos: THREE.Vector3, hitWater: boolean = false) => {
        if (hitWater) {
            audioEngine.playSpatialSound(SoundID.WATER_EXPLOSION, pos, 0.45, 80.0, 1.35);
        } else {
            audioEngine.duckMix(0.42, 0.20, 0.65);
            audioEngine.playSpatialSound(SoundID.FLASHBANG_IMPACT, pos, 0.95, 105.0);
        }
    },
    playGrenadeImpact: (pos?: THREE.Vector3) => pos ? audioEngine.playSpatialSound(SoundID.GRENADE_IMPACT, pos, 0.65, 50) : audioEngine.playSound(SoundID.GRENADE_IMPACT, 0.65),
    playMolotovImpact: (pos?: THREE.Vector3) => pos ? audioEngine.playSpatialSound(SoundID.MOLOTOV_IMPACT, pos, 0.85, 85) : audioEngine.playSound(SoundID.MOLOTOV_IMPACT, 0.82),
    playFlashbangImpact: (pos?: THREE.Vector3) => pos ? audioEngine.playSpatialSound(SoundID.FLASHBANG_IMPACT, pos, 0.88, 95) : audioEngine.playSound(SoundID.FLASHBANG_IMPACT, 0.85),
    playDash: () => audioEngine.playSound(SoundID.DODGE, 0.44, 0.9 + Math.random() * 0.2),
    playRadio: () => audioEngine.playSound(SoundID.RADIO, 0.36),
    startFireLoop: () => audioEngine.playLoop(SoundID.FIRE_ZONE_LOOP, 0, 1.0),
};

export const EnemySounds = {
    playGrowl: (type: EnemyGrowlType, pos: THREE.Vector3, volume: number = 0.46) => {
        let id = SoundID.ZOMBIE_GROWL_WALKER;
        if (type === EnemyGrowlType.RUNNER) id = SoundID.ZOMBIE_GROWL_RUNNER;
        else if (type === EnemyGrowlType.TANK) id = SoundID.ZOMBIE_GROWL_TANK;

        const rate = 0.86 + Math.random() * 0.28;
        audioEngine.playSpatialSound(id, pos, volume, 38, rate, 0.14);
    },
    playIdleGroan: (pos: THREE.Vector3) => {
        const rate = 0.84 + Math.random() * 0.32;
        audioEngine.playSpatialSound(SoundID.ZOMBIE_IDLE_GROAN, pos, 0.28, 28, rate, 0.35);
    },
    playBloaterGurgle: (pos: THREE.Vector3) => {
        audioEngine.playSpatialSound(SoundID.ZOMBIE_GROWL_BLOATER, pos, 0.55, 36, 0.9 + Math.random() * 0.2, 0.25);
    },
    playHeavyStep: (pos: THREE.Vector3) => {
        audioEngine.playSpatialSound(SoundID.FOOTSTEP_HEAVY, pos, 0.46, 36, 0.88 + Math.random() * 0.22, 0.14);
    },
    playDeath: (deathState: EnemyDeathState, pos: THREE.Vector3) => {
        const rate = 0.88 + Math.random() * 0.24;
        if (deathState === EnemyDeathState.BURNED) {
            audioEngine.playSpatialSound(SoundID.ZOMBIE_DEATH_BURN, pos, 0.65, 45, rate);
        } else if (deathState === EnemyDeathState.ELECTROCUTED) {
            audioEngine.playSpatialSound(SoundID.ZOMBIE_DEATH_ELECTROCUTED, pos, 0.72, 48, rate);
        } else if (deathState === EnemyDeathState.DROWNED) {
            audioEngine.playSpatialSound(SoundID.ZOMBIE_DEATH_DROWN, pos, 0.60, 42, rate);
        } else if (deathState === EnemyDeathState.GIBBED || deathState === EnemyDeathState.EXPLODED) {
            audioEngine.playSpatialSound(SoundID.GORE_GIB_EXPLODE, pos, 0.82, 58, rate);
        } else {
            audioEngine.playSpatialSound(SoundID.ZOMBIE_DEATH_SHOT, pos, 0.56, 42, rate);
        }
    }
};

export const AmbientSounds = {
    startCampfire: () => audioEngine.playAmbience(SoundID.AMBIENT_FIRE, 1.5),
    stopCampfire: () => audioEngine.stopAmbience(1.2),
};

export const VoiceSounds = {
    playDeathScream: () => audioEngine.playSound(SoundID.VO_PLAYER_DEATH, 0.68),
    playCough: () => audioEngine.playSound(SoundID.VO_PLAYER_COUGH, 0.48),
    playDamageGrunt: () => {
        const pitch = 0.90 + Math.random() * 0.20;
        audioEngine.playSound(SoundID.VO_PLAYER_HURT, 0.55, pitch);
    },
    playCrying: (pos?: THREE.Vector3) => {
        const pitch = 0.88 + Math.random() * 0.24;
        const vol = 0.34 + Math.random() * 0.16;
        if (pos) audioEngine.playSpatialSound(SoundID.VO_FAMILY_CRY, pos, vol, 28, pitch);
        else audioEngine.playSound(SoundID.VO_FAMILY_CRY, vol, pitch);
    },
    playDialogueBeep: (id: FamilyMemberID) => {
        const params = DataResolver.getVoiceParams(id);
        const pitch = params.pitchScale * (0.95 + Math.random() * 0.1);
        const freq = params.baseFreq * pitch;
        audioEngine.playTone(freq, params.oscType, 0.075, 0.14);
    },
    stopAllDialogueBeeps: () => {
        audioEngine.stopTones();
    }
};

export const VehicleSounds = {
    playEnter: (category: VehicleCategory) => {
        const id = category === VehicleCategory.BOAT ? SoundID.WATER_SPLASH : SoundID.DOOR_OPEN;
        audioEngine.playSound(id, 0.48);
    },
    playExit: (category: VehicleCategory) => {
        const id = category === VehicleCategory.BOAT ? SoundID.WATER_SPLASH : SoundID.DOOR_SHUT;
        audioEngine.playSound(id, 0.52);
    },
    startEngine: (category: VehicleCategory) => {
        let id = SoundID.VEHICLE_ENGINE_CAR;
        if (category === VehicleCategory.BOAT) id = SoundID.VEHICLE_ENGINE_BOAT;
        else if (category === VehicleCategory.TRUCK) id = SoundID.VEHICLE_ENGINE_TRUCK;
        else if (category === VehicleCategory.AGRICULTURAL) id = SoundID.VEHICLE_ENGINE_TRACTOR;

        // Play starter crank on land vehicles!
        if (category !== VehicleCategory.BOAT) {
            audioEngine.playSound(SoundID.VEHICLE_START, 0.58, category === VehicleCategory.TRUCK ? 0.85 : 1.0);
        }
        return audioEngine.playLoop(id, 0.32, 0.85);
    },
    updateEngine: (index: number, rpm: number, category?: VehicleCategory) => {
        if (index === -1) return;
        const clamped = Math.max(0, Math.min(1, rpm));
        // Real dynamic RPM pitch + load volume!
        const minRate = category === VehicleCategory.TRUCK ? 0.78 : (category === VehicleCategory.AGRICULTURAL ? 0.75 : 0.85);
        const maxRate = category === VehicleCategory.TRUCK ? 1.75 : (category === VehicleCategory.AGRICULTURAL ? 1.55 : 2.15);
        audioEngine.updateVoiceVolume(index, 0.28 + clamped * 0.30, 0.08);
        audioEngine.updateVoiceRate(index, minRate + clamped * (maxRate - minRate), 0.08);
    },
    playAirBrake: () => {
        audioEngine.playSound(SoundID.VEHICLE_AIR_BRAKE, 0.45, 0.95 + Math.random() * 0.1, false, 0.8);
    },
    playImpact: (intensity: VehicleImpactIntensity, pos?: THREE.Vector3) => {
        const vol = intensity === VehicleImpactIntensity.HEAVY ? 0.85 : 0.46;
        const pitch = intensity === VehicleImpactIntensity.HEAVY ? 0.82 : 1.12;
        if (intensity === VehicleImpactIntensity.HEAVY) audioEngine.duckMix(0.65, 0.10, 0.35);
        if (pos) audioEngine.playSpatialSound(SoundID.VEHICLE_IMPACT, pos, vol, 65, pitch);
        else audioEngine.playSound(SoundID.VEHICLE_IMPACT, vol, pitch);
    },
    startSkid: (onSnow: boolean = true) => audioEngine.playLoop(onSnow ? SoundID.VEHICLE_SKID_SNOW : SoundID.VEHICLE_SKID, 0),
    updateSkid: (index: number, intensity: number) => {
        if (index === -1) return;
        const clamped = Math.max(0, Math.min(1, intensity));
        audioEngine.updateVoiceVolume(index, clamped * 0.48, 0.06);
        audioEngine.updateVoiceRate(index, 0.88 + clamped * 0.32, 0.06);
    }
};

// ============================================================================
// SYNC / INITIALIZATION (100% Complete Registration — ZERO Silent IDs!)
// ============================================================================

export function registerSoundGenerators() {
    const ctx = audioEngine.audioContext;

    const map = (id: SoundID, gen: (c: AudioContext) => AudioBuffer) => audioEngine.registerBuffer(id, gen(ctx));
    const mapMusic = (id: MusicID, gen: (c: AudioContext) => AudioBuffer) => audioEngine.registerBuffer(id, gen(ctx), true);

    // UI [1 - 39]
    map(SoundID.UI_HOVER, Generators.ui_hover);
    map(SoundID.UI_CLICK, Generators.ui_click);
    map(SoundID.UI_CONFIRM, Generators.ui_confirm);
    map(SoundID.UI_PICKUP, Generators.ui_pickUp);
    map(SoundID.LEVEL_UP, Generators.level_up);
    map(SoundID.UI_UPGRADE, Generators.ui_upgrade);
    map(SoundID.UI_OPEN_SCREEN, Generators.ui_open_screen);
    map(SoundID.UI_CLOSE_SCREEN, Generators.ui_close_screen);
    map(SoundID.UI_CHIME, Generators.ui_chime);
    map(SoundID.UI_VICTORY, Generators.ui_victory);
    map(SoundID.UI_DEFEAT, Generators.ui_defeat);
    map(SoundID.UI_DISCOVERY, Generators.ui_discovery);
    map(SoundID.UI_CHALLENGE, Generators.ui_challenge);

    // General Gameplay & World [40 - 59]
    map(SoundID.CHEST_OPEN, Generators.chest_open);
    map(SoundID.LOOT_SCRAP, Generators.loot_scrap);
    map(SoundID.DOOR_OPEN, Generators.door_open);
    map(SoundID.DOOR_SHUT, Generators.door_shut);
    map(SoundID.DOOR_KNOCK, Generators.door_knock);
    map(SoundID.OWL_HOOT, Generators.owl_hoot);
    map(SoundID.BIRD_AMBIENCE, Generators.bird_ambience);

    // Explosions & Elemental [60 - 79]
    map(SoundID.EXPLOSION, Generators.explosion);
    map(SoundID.GRENADE_IMPACT, Generators.grenade_impact);
    map(SoundID.MOLOTOV_IMPACT, Generators.molotov_impact);
    map(SoundID.FLASHBANG_IMPACT, Generators.flashbang_impact);
    map(SoundID.WATER_EXPLOSION, Generators.explosion_water);
    map(SoundID.WATER_SPLASH, Generators.splash_water);
    map(SoundID.FIRE_IGNITE, Generators.fire_ignite);
    map(SoundID.FIRE_ZONE_LOOP, Generators.fire_zone_loop);
    map(SoundID.FLASHBANG_RING, Generators.flashbang_ring);
    map(SoundID.SHRAPNEL, Generators.shrapnel);
    map(SoundID.ICE_SHATTER_ERUPT, Generators.ice_shatter_erupt);

    // Weapons, Ballistics & Gore [80 - 119]
    map(SoundID.SHOT_PISTOL, Generators.shot_pistol);
    map(SoundID.SHOT_SMG, Generators.shot_smg);
    map(SoundID.SHOT_RIFLE, Generators.shot_rifle);
    map(SoundID.SHOT_REVOLVER, Generators.shot_revolver);
    map(SoundID.SHOT_SHOTGUN, Generators.shot_shotgun);
    map(SoundID.SHOT_MINIGUN, Generators.shot_minigun);
    map(SoundID.SHOT_ARC_CANNON, Generators.shot_arc_cannon);
    map(SoundID.SHOT_FLAMETHROWER, Generators.shot_flamethrower);
    map(SoundID.SHOT_CRYO_CANNON, Generators.shot_cryo_cannon);
    map(SoundID.WEAPON_EMPTY, Generators.mech_empty_click);
    map(SoundID.WEAPON_RELOAD, Generators.mech_mag_in);
    map(SoundID.WEAPON_SWITCH, Generators.mech_mag_out);
    map(SoundID.PASSIVE_GAINED, Generators.passive_gained);
    map(SoundID.BUFF_GAINED, Generators.buff_gained);
    map(SoundID.DEBUFF_GAINED, Generators.debuff_gained);
    map(SoundID.STEAM_HISS, Generators.steam_hiss);
    map(SoundID.HEARTBEAT, Generators.heartbeat);
    map(SoundID.DODGE, Generators.dash);
    map(SoundID.WEAPON_THROW, Generators.weapon_throw);
    map(SoundID.WEAPON_SHELL_CASING, Generators.weapon_shell_casing);
    map(SoundID.FLAMETHROWER_IGNITE, Generators.flamethrower_ignite);
    map(SoundID.CRYO_IGNITE, Generators.cryo_ignite);
    map(SoundID.ARC_CHAIN_ZAP, Generators.arc_chain_zap);
    map(SoundID.COMBAT_PARRY, Generators.combat_parry);
    map(SoundID.GORE_GIB_EXPLODE, Generators.gore_gib_explode);
    map(SoundID.GORE_LAND_SPLAT, Generators.gore_land_splat);
    map(SoundID.BODY_FALL_SNOW, Generators.body_fall_snow);
    map(SoundID.BODY_FALL_WATER, Generators.body_fall_water);

    // Footsteps [120 - 159]
    map(SoundID.FOOTSTEP_SNOW, Generators.step_snow);
    map(SoundID.FOOTSTEP_METAL, Generators.step_metal);
    map(SoundID.FOOTSTEP_WOOD, Generators.step_wood);
    map(SoundID.FOOTSTEP_WATER, Generators.step_water);
    map(SoundID.FOOTSTEP_DIRT, Generators.step_dirt);
    map(SoundID.FOOTSTEP_GRAVEL, Generators.step_gravel);
    map(SoundID.FOOTSTEP_VEGETATION, Generators.step_vegetation);
    map(SoundID.FOOTSTEP_ASPHALT, Generators.step_asphalt);
    map(SoundID.FOOTSTEP_CONCRETE, Generators.step_concrete);
    map(SoundID.FOOTSTEP_HEAVY, Generators.step_heavy);

    // Surface Impacts [160 - 199]
    map(SoundID.IMPACT_FLESH, Generators.impact_flesh);
    map(SoundID.IMPACT_METAL, Generators.impact_metal);
    map(SoundID.IMPACT_WOOD, Generators.impact_wood);
    map(SoundID.IMPACT_CONCRETE, Generators.impact_concrete);
    map(SoundID.IMPACT_STONE, Generators.impact_concrete);
    map(SoundID.IMPACT_WATER, Generators.impact_water);
    map(SoundID.IMPACT_GLASS, Generators.impact_glass);
    map(SoundID.IMPACT_SNOW, Generators.impact_snow);
    map(SoundID.IMPACT_DIRT, Generators.impact_dirt);
    map(SoundID.IMPACT_PLANT, Generators.impact_plant);

    // Enemies & Bosses [200 - 249]
    map(SoundID.ZOMBIE_GROWL_WALKER, Generators.walker_groan);
    map(SoundID.ZOMBIE_GROWL_RUNNER, Generators.runner_scream);
    map(SoundID.ZOMBIE_GROWL_TANK, Generators.tank_roar);
    map(SoundID.ZOMBIE_GROWL_BLOATER, Generators.bloater_gurgle);
    map(SoundID.ZOMBIE_ATTACK_HIT, Generators.zombie_attack_hit);
    map(SoundID.ZOMBIE_ATTACK_BITE, Generators.zombie_attack_bite);
    map(SoundID.ZOMBIE_ATTACK_SMASH, Generators.zombie_attack_smash);
    map(SoundID.ZOMBIE_ATTACK_SCREECH, Generators.zombie_attack_screech);
    map(SoundID.ZOMBIE_DEATH_SHOT, Generators.zombie_death_shot);
    map(SoundID.ZOMBIE_DEATH_EXPLODE, Generators.zombie_death_explode);
    map(SoundID.ZOMBIE_DEATH_BURN, Generators.zombie_death_burn);
    map(SoundID.BOSS_ATTACK_ELECTRIC_BEAM, Generators.boss_electric_beam);
    map(SoundID.BOSS_ATTACK_MAGNETIC_CHAIN, Generators.boss_magnetic_chain);
    map(SoundID.BOSS_ATTACK_FREEZE_JUMP, Generators.boss_freeze_jump);
    map(SoundID.BOSS_ATTACK_SCREECH, Generators.boss_screech);
    map(SoundID.ZOMBIE_DEATH_ELECTROCUTED, Generators.zombie_death_electrocuted);
    map(SoundID.ZOMBIE_DEATH_DROWN, Generators.zombie_death_drown);
    map(SoundID.ZOMBIE_IDLE_GROAN, Generators.zombie_idle_groan);
    map(SoundID.BOSS_ELECTRIC_CHARGE, Generators.boss_electric_charge);

    // Vocals [250 - 299]
    map(SoundID.VO_PLAYER_HURT, Generators.voice_hurt);
    map(SoundID.VO_PLAYER_DEATH, Generators.voice_death_scream);
    map(SoundID.VO_PLAYER_COUGH, Generators.voice_cough);
    map(SoundID.VO_FAMILY_CRY, Generators.voice_crying);
    map(SoundID.VO_FAMILY_CHEER, Generators.voice_cheer);
    map(SoundID.VO_FAMILY_KISS, Generators.voice_kiss);

    // Vehicles [300 - 349]
    map(SoundID.VEHICLE_ENGINE_BOAT, Generators.vehicle_engine_boat);
    map(SoundID.VEHICLE_ENGINE_CAR, Generators.vehicle_engine_car);
    map(SoundID.VEHICLE_SKID, Generators.vehicle_skid);
    map(SoundID.VEHICLE_IMPACT, Generators.vehicle_impact);
    map(SoundID.VEHICLE_ENGINE_TRUCK, Generators.vehicle_engine_truck);
    map(SoundID.VEHICLE_ENGINE_TRACTOR, Generators.vehicle_engine_tractor);
    map(SoundID.VEHICLE_START, Generators.vehicle_start);
    map(SoundID.VEHICLE_AIR_BRAKE, Generators.vehicle_air_brake);
    map(SoundID.VEHICLE_SKID_SNOW, Generators.vehicle_skid_snow);

    // Ambients [350 - 399]
    map(SoundID.AMBIENT_WIND, Generators.ambient_wind);
    map(SoundID.AMBIENT_STORM, Generators.ambient_storm);
    map(SoundID.AMBIENT_CAVE, Generators.ambient_cave);
    map(SoundID.AMBIENT_METAL, Generators.ambient_metal);
    map(SoundID.AMBIENT_FIRE, Generators.ambient_fire);
    map(SoundID.RADIO, Generators.radio);
    map(SoundID.AMBIENT_FOREST, Generators.ambient_forest);
    map(SoundID.AMBIENT_SCRAPYARD, Generators.ambient_scrapyard);
    map(SoundID.AMBIENT_WATER_SHORE, Generators.ambient_water_shore);

    // Music [MusicID 1 - 6]
    mapMusic(MusicID.PROLOGUE, Generators.music_prologue);
    mapMusic(MusicID.EPILOGUE, Generators.music_epilogue);
    mapMusic(MusicID.GAMEPLAY_TENSE, Generators.music_gameplay);
    mapMusic(MusicID.BOSS_FIGHT, Generators.music_boss);
    mapMusic(MusicID.CAMP_CALM, Generators.music_camp);
    mapMusic(MusicID.DEATH_SCREEN, Generators.music_death);
}

// ============================================================================
// NORDIC DARK CINEMA MUSIC GENERATORS (Seamless Loops)
// ============================================================================

/** Prologue: Melancholic sparse Nordic piano/bell notes over brooding D-minor cello pad. */
function _genMusicPrologue(ctx: AudioContext): AudioBuffer {
    const { buf, d, sr, len } = allocMono(ctx, 12.0);
    // D minor brooding progression: D3, F3, A3, E3, C3, G3
    const notes = [146.83, 174.61, 220.0, 164.81, 130.81, 196.0];
    for (let i = 0; i < len; i++) {
        const t = i / sr;
        const bar = Math.floor(t / 2.0) % notes.length;
        const lt = t % 2.0;
        const f = notes[bar];
        // Warm low cello drone (D2 + A2)
        const drone = (Math.sin(TWO_PI * 73.42 * t) * 0.42 + Math.sin(TWO_PI * 110.0 * t) * 0.22 + Math.sin(TWO_PI * 146.83 * t) * 0.14) * (0.85 + 0.15 * Math.sin(TWO_PI * t / 6.0));
        // Lonely Nordic piano/bell melody
        const noteEnv = Math.min(1, lt / 0.02) * Math.exp(-1.55 * lt);
        const piano = (Math.sin(TWO_PI * f * 2 * lt) * 0.55 + Math.sin(TWO_PI * f * 4 * lt) * 0.18) * noteEnv;
        d[i] = (drone * 0.36 + piano * 0.28);
    }
    applyBiquad(d, sr, 'lp', 2400, 0.7);
    makeSeamlessLoop(d, Math.floor(sr * 0.8));
    normalizePeak(d, 0.52);
    return buf;
}

/** Epilogue: Bittersweet hopeful winter dawn resolution (D major 9th warm strings + chime). */
function _genMusicEpilogue(ctx: AudioContext): AudioBuffer {
    const { buf, d, sr, len } = allocMono(ctx, 12.0);
    const notes = [293.66, 369.99, 440.0, 329.63, 293.66, 587.33];
    for (let i = 0; i < len; i++) {
        const t = i / sr;
        const bar = Math.floor(t / 2.0) % notes.length;
        const lt = t % 2.0;
        const f = notes[bar];
        const pad = (Math.sin(TWO_PI * 73.42 * t) * 0.36 + Math.sin(TWO_PI * 146.83 * t) * 0.26 + Math.sin(TWO_PI * 185.0 * t) * 0.18 + Math.sin(TWO_PI * 220.0 * t) * 0.20) * (0.88 + 0.12 * Math.sin(TWO_PI * t / 4.0));
        const chimeEnv = Math.min(1, lt / 0.03) * Math.exp(-1.4 * lt);
        const chime = (Math.sin(TWO_PI * f * lt) * 0.6 + Math.sin(TWO_PI * f * 2 * lt) * 0.15) * chimeEnv;
        d[i] = pad * 0.32 + chime * 0.26;
    }
    applyBiquad(d, sr, 'lp', 2800, 0.7);
    makeSeamlessLoop(d, Math.floor(sr * 0.8));
    normalizePeak(d, 0.50);
    return buf;
}

/** Camp Calm: Intimate lonely guitar/cello warmth that sits softly under the crackling campfire. */
function _genMusicCamp(ctx: AudioContext): AudioBuffer {
    const { buf, d, sr, len } = allocMono(ctx, 12.0);
    const chords = [110.0, 130.81, 164.81, 146.83];
    for (let i = 0; i < len; i++) {
        const t = i / sr;
        const bar = Math.floor(t / 3.0) % chords.length;
        const lt = t % 3.0;
        const root = chords[bar];
        const pad = (Math.sin(TWO_PI * (root * 0.5) * t) * 0.35 + Math.sin(TWO_PI * root * t) * 0.22 + Math.sin(TWO_PI * (root * 1.5) * t) * 0.16);
        const pluckEnv = Math.min(1, lt / 0.015) * Math.exp(-1.8 * lt);
        const pluck = (Math.sin(TWO_PI * (root * 2) * lt) * 0.5 + Math.sin(TWO_PI * (root * 3) * lt) * 0.16) * pluckEnv;
        d[i] = pad * 0.26 + pluck * 0.20;
    }
    applyBiquad(d, sr, 'lp', 1800, 0.75);
    makeSeamlessLoop(d, Math.floor(sr * 0.8));
    normalizePeak(d, 0.42);
    return buf;
}

/** Gameplay Tense: Ominous Dead Nation-inspired Nordic dark synth pulse + low eerie cello tension. */
function _genMusicGameplay(ctx: AudioContext): AudioBuffer {
    const { buf, d, sr, len } = allocMono(ctx, 12.0);
    const beatDur = 0.75; // 80 BPM brooding pulse
    for (let i = 0; i < len; i++) {
        const t = i / sr;
        const bt = t % beatDur;
        const step = Math.floor(t / beatDur) % 16;
        // Deep ominous heartbeat bass pulse
        const pulse = (step % 4 === 0 || step % 4 === 2) ? Math.sin(TWO_PI * (46 + 18 * Math.exp(-22 * bt)) * bt) * Math.exp(-8 * bt) * 0.48 : 0;
        // Dark evolving C-minor / Phrygian drone (C2 + G2 + Db3 tension)
        const swell = 0.65 + 0.35 * Math.sin(TWO_PI * t / 6.0);
        const drone = (Math.sin(TWO_PI * 65.41 * t) * 0.38 + Math.sin(TWO_PI * 98.0 * t) * 0.22 + Math.sin(TWO_PI * 69.30 * t) * 0.12 * swell);
        // Subtle metallic cold shimmer every 4 beats
        const shimmer = (step % 4 === 0) ? Math.sin(TWO_PI * (step < 8 ? 261.63 : 277.18) * bt) * Math.exp(-3.5 * bt) * 0.11 : 0;
        d[i] = softClip(pulse + drone * 0.42 + shimmer, 1.15);
    }
    applyBiquad(d, sr, 'lp', 1100, 0.85);
    makeSeamlessLoop(d, Math.floor(sr * 0.6));
    normalizePeak(d, 0.48);
    return buf;
}

/** Boss Fight: Heavy industrial war-drums + saturated sub-bass ostinato + dissonant brass/strings! */
function _genMusicBoss(ctx: AudioContext): AudioBuffer {
    const { buf, d, sr, len } = allocMono(ctx, 8.0);
    const beatDur = 0.5; // 120 BPM heavy relentless war march (NOT 180 BPM chiptune!)
    const bassNotes = [55.0, 55.0, 58.27, 55.0, 65.41, 61.74, 58.27, 51.91];
    for (let i = 0; i < len; i++) {
        const t = i / sr;
        const bt = t % beatDur;
        const step = Math.floor(t / beatDur) % 16;
        const bFreq = bassNotes[Math.floor(step / 2) % bassNotes.length];

        // Massive cinematic Taiko/war-drum kick on beats
        const kick = Math.sin(TWO_PI * (38 + 75 * Math.exp(-28 * bt)) * bt) * Math.exp(-10 * bt) * 0.78;
        // Heavy industrial anvil/snare slam on backbeats (odd beats)
        const snare = (step % 2 === 1) ? ((Math.random() * 2 - 1) * 0.45 + Math.sin(TWO_PI * 190 * bt) * 0.3) * Math.exp(-18 * bt) : 0;
        // Driving 16th-note saturated bass ostinato
        const sixteenth = t % (beatDur * 0.25);
        const bass = Math.sin(TWO_PI * bFreq * t) * 0.45 + Math.sin(TWO_PI * bFreq * 2 * t) * 0.28;
        const bassGated = bass * (0.45 + 0.55 * Math.exp(-16 * sixteenth));
        // Dissonant minor-second brass/string stab on bars
        const barT = t % 2.0;
        const brass = (Math.sin(TWO_PI * 220 * t) * 0.16 + Math.sin(TWO_PI * 233.08 * t) * 0.14) * Math.exp(-1.8 * barT);

        d[i] = softClip(kick + snare + bassGated * 0.65 + brass, 1.55);
    }
    applyBiquad(d, sr, 'lp', 2200, 0.85);
    makeSeamlessLoop(d, Math.floor(sr * 0.4));
    normalizePeak(d, 0.72);
    return buf;
}

/** Death Screen: Somber cold descending cello drone + icy emptiness. */
function _genMusicDeath(ctx: AudioContext): AudioBuffer {
    const { buf, d, sr, len } = allocMono(ctx, 10.0);
    let lp = 0;
    for (let i = 0; i < len; i++) {
        const t = i / sr;
        const noise = Math.random() * 2 - 1;
        lp += 0.01 * (noise - lp);
        const cello = (Math.sin(TWO_PI * 65.41 * t) * 0.48 + Math.sin(TWO_PI * 77.78 * t) * 0.32 + Math.sin(TWO_PI * 98.0 * t) * 0.18) * (0.8 + 0.2 * Math.sin(TWO_PI * t / 5.0));
        d[i] = cello * 0.45 + lp * 0.8;
    }
    applyBiquad(d, sr, 'lp', 750, 0.8);
    makeSeamlessLoop(d, Math.floor(sr * 0.8));
    normalizePeak(d, 0.46);
    return buf;
}
