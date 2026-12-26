import * as THREE from 'three';
import { AudioBus, AudioSnapshot, SoundID, MusicID, MAX_SOUND_ID, ToneType, SOUND_BUS_MAP } from './AudioTypes';

export interface AudioMixSettings {
    masterVolume?: number;
    musicVolume?: number;
    ambientVolume?: number;
    sfxVolume?: number;
    voiceVolume?: number;
    uiVolume?: number;
}

/**
 * VOICE (A Pooled Stereo Audio Node Pair)
 * Zero-GC: GainNode + StereoPannerNode are allocated once at startup and dynamically routed to the target AudioBus.
 */
class Voice {
    public source: AudioBufferSourceNode | null = null;
    public gain: GainNode;
    public panner: StereoPannerNode | null = null;
    public outputNode: AudioNode;
    public connectedDest: AudioNode | null = null;
    public isActive = false;
    public isLooping = false;
    public startTime = 0;
    public id: SoundID = SoundID.NONE;
    public bus: AudioBus = AudioBus.SFX_WORLD;

    constructor(ctx: AudioContext, defaultDestination: AudioNode) {
        this.gain = ctx.createGain();
        if (typeof ctx.createStereoPanner === 'function') {
            this.panner = ctx.createStereoPanner();
            this.gain.connect(this.panner);
            this.outputNode = this.panner;
        } else {
            this.outputNode = this.gain;
        }
        this.outputNode.connect(defaultDestination);
        this.connectedDest = defaultDestination;
    }

    /** Routes voice output to target mixer bus only when bus changes (Zero-GC). */
    public routeTo(destination: AudioNode, bus: AudioBus) {
        this.bus = bus;
        if (this.connectedDest !== destination) {
            try { this.outputNode.disconnect(); } catch (e) { /* safe */ }
            this.outputNode.connect(destination);
            this.connectedDest = destination;
        }
    }

    /** Prepares the voice for playback with a recycled buffer reference */
    public play(
        audioContext: AudioContext,
        buffer: AudioBuffer,
        id: SoundID,
        volume: number,
        rate: number,
        loop: boolean,
        pan: number = 0
    ) {
        this.stop(); // Enforce clean execution safety state reset before deployment

        this.id = id;
        this.isActive = true;
        this.source = audioContext.createBufferSource();
        this.source.buffer = buffer;
        this.source.loop = loop;
        this.source.playbackRate.value = Math.max(0.25, Math.min(4.0, rate));

        this.source.connect(this.gain);
        const now = audioContext.currentTime;
        this.gain.gain.cancelScheduledValues(now);
        this.gain.gain.setValueAtTime(Math.max(0, volume), now);

        if (this.panner) {
            const clampedPan = Math.max(-0.9, Math.min(0.9, pan));
            this.panner.pan.cancelScheduledValues(now);
            this.panner.pan.setValueAtTime(clampedPan, now);
        }

        this.startTime = now;
        this.isLooping = loop;

        // Clean termination execution boundary loop sync (guard against voice-stealing race!)
        const src = this.source;
        src.onended = () => {
            if (this.source === src) {
                this.isActive = false;
                this.source = null;
                this.id = SoundID.NONE;
            }
            try { src.disconnect(); } catch (e) { /* already disconnected */ }
        };

        this.source.start(0);
    }

    public fadeOutAndStop(audioContext: AudioContext, fadeSec: number = 0.12) {
        if (!this.source) {
            this.isActive = false;
            this.id = SoundID.NONE;
            return;
        }
        const now = audioContext.currentTime;
        const src = this.source;
        this.source = null;
        this.isActive = false;
        this.isLooping = false;
        this.id = SoundID.NONE;

        try {
            this.gain.gain.cancelScheduledValues(now);
            this.gain.gain.setValueAtTime(this.gain.gain.value, now);
            this.gain.gain.linearRampToValueAtTime(0, now + fadeSec);
            src.onended = () => {
                try { src.disconnect(); } catch (e) { /* safe */ }
            };
            src.stop(now + fadeSec + 0.01);
        } catch (e) {
            try { src.disconnect(); } catch (_) { /* safe */ }
        }
    }

    public stop() {
        if (this.source) {
            try {
                this.source.stop();
            } catch (e) {
                // Shield pipeline execution if node has already been forcefully halted
            }

            this.source.onended = null;
            try { this.source.disconnect(); } catch (e) { /* safe */ }
            this.source = null;
        }
        this.isActive = false;
        this.isLooping = false;
        this.id = SoundID.NONE;
    }
}

/**
 * BACKGROUND BUS
 * Handles persistent, looping background audio tracks (Music or Ambience) with click-free equal-power crossfading.
 */
class BackgroundBus<T extends number> {
    private audioContext: AudioContext;
    private destination: AudioNode;
    private source: AudioBufferSourceNode | null = null;
    private gain: GainNode;
    private currentId: T | null = null;

    constructor(audioContext: AudioContext, destination: AudioNode) {
        this.audioContext = audioContext;
        this.destination = destination;
        this.gain = audioContext.createGain();
        this.gain.connect(this.destination);
        this.gain.gain.value = 0;
    }

    public play(id: T, buffer: AudioBuffer, volume: number = 0.4, fadeTime: number = 2.0) {
        if (this.currentId === id && this.source) return;

        const now = this.audioContext.currentTime;
        const safeFade = Math.max(0.05, fadeTime);

        // 1. Cross-fade out existing background source cleanly
        if (this.source) {
            const oldSource = this.source;
            const oldGain = this.gain;

            oldGain.gain.cancelScheduledValues(now);
            oldGain.gain.setValueAtTime(oldGain.gain.value, now);
            oldGain.gain.linearRampToValueAtTime(0, now + safeFade);

            try {
                oldSource.stop(now + safeFade + 0.02);
                oldSource.onended = () => {
                    try { oldSource.disconnect(); } catch (e) { /* safe */ }
                    try { oldGain.disconnect(); } catch (e) { /* safe */ }
                };
            } catch (e) {
                try { oldSource.disconnect(); } catch (_) { /* safe */ }
                try { oldGain.disconnect(); } catch (_) { /* safe */ }
            }

            this.gain = this.audioContext.createGain();
            this.gain.connect(this.destination);
            this.gain.gain.value = 0;
        }

        // 2. Initialize fresh background loop capture references
        this.currentId = id;
        this.source = this.audioContext.createBufferSource();
        this.source.buffer = buffer;
        this.source.loop = true;
        this.source.connect(this.gain);

        this.gain.gain.cancelScheduledValues(now);
        this.gain.gain.setValueAtTime(0, now);
        this.gain.gain.linearRampToValueAtTime(volume, now + safeFade);

        this.source.start(0);
    }

    public stop(fadeTime: number = 1.0) {
        if (!this.source) return;
        const now = this.audioContext.currentTime;
        const safeFade = Math.max(0.05, fadeTime);
        this.gain.gain.cancelScheduledValues(now);
        this.gain.gain.setValueAtTime(this.gain.gain.value, now);
        this.gain.gain.linearRampToValueAtTime(0, now + safeFade);

        const s = this.source;
        const g = this.gain;
        try {
            s.stop(now + safeFade + 0.02);
            s.onended = () => {
                try { s.disconnect(); } catch (e) { /* safe */ }
                try { g.disconnect(); } catch (e) { /* safe */ }
            };
        } catch (e) {
            try { s.disconnect(); } catch (_) { /* safe */ }
            try { g.disconnect(); } catch (_) { /* safe */ }
        }

        this.source = null;
        this.currentId = null;

        // Allocate a fresh connected gain node so subsequent play() calls never route into a disconnected node!
        this.gain = this.audioContext.createGain();
        this.gain.connect(this.destination);
        this.gain.gain.value = 0;
    }

    public get isActive() { return this.source !== null; }
    public get id() { return this.currentId; }
}

/**
 * AUDIO ENGINE (Vinterdöd AAA Multi-Bus Consolidated Mixer)
 * High-performance, Zero-GC, Multi-Bus Synchronous Audio Engine with:
 * - 6 User-Mixable Buses (Master, Music, Ambient, SFX [Weapons/Enemies/World], Voice, UI)
 * - Master DynamicsCompressor / Limiter
 * - Per-Voice Stereo Panning oriented to camera right vector
 * - Dynamic Audio Snapshots (Gameplay, Cutscene, Paused, Critical HP, Underwater, Flashbang)
 * - Transient Explosion / Boss Sidechain Ducking
 * - Live RPM playbackRate & smooth voice fade-out
 */
export class AudioEngine {
    private static instance: AudioEngine;

    public audioContext: AudioContext;
    private masterGain: GainNode;
    private compressor: DynamicsCompressorNode;
    private worldFilter: BiquadFilterNode;
    private worldDuckGain: GainNode;

    // User-volume bus nodes (controlled by Settings sliders)
    private musicUserGain: GainNode;
    private ambientUserGain: GainNode;
    private sfxUserGain: GainNode;
    private voiceUserGain: GainNode;
    private uiUserGain: GainNode;

    // Snapshot-controlled gain nodes (never overwrite user slider settings!)
    private musicSnapGain: GainNode;
    private ambientSnapGain: GainNode;
    private ambientWindGain: GainNode;
    private sfxSnapGain: GainNode;
    private voiceSnapGain: GainNode;

    // Internal SFX sub-buses for balanced combat hierarchy
    private weaponsBus: GainNode;
    private enemiesBus: GainNode;
    private worldBus: GainNode;

    // Fast O(1) AudioBus -> GainNode lookup table
    private busNodes: AudioNode[] = [];

    private reverbConvolver: ConvolverNode | null = null;
    private reverbGain: GainNode | null = null;
    private listener: AudioListener;

    private bufferCache: (AudioBuffer | null)[] = new Array(MAX_SOUND_ID + 100).fill(null);

    private voicePool: Voice[] = [];
    private readonly MAX_VOICES = 64;

    private musicBus: BackgroundBus<MusicID>;
    private ambientBus: BackgroundBus<SoundID>;

    // Latch matrix to block high-frequency audio call flooding natively
    private lastSoundTime: Float64Array = new Float64Array(MAX_SOUND_ID + 100);
    private readonly SOUND_DEBOUNCE_SEC = 0.045;
    private activeTones: OscillatorNode[] = [];

    private currentSnapshot: AudioSnapshot = AudioSnapshot.GAMEPLAY;
    private duckReleaseAt: number = 0;

    // Zero-GC spatial listener scratchpads
    private listenerPos = new THREE.Vector3();
    private listenerRight = new THREE.Vector3(1, 0, 0);

    private constructor() {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        this.audioContext = new AudioCtx();
        this.listener = this.audioContext.listener;

        // --- 1. MASTER OUTPUT STAGE (Limiter + Master Gain) ---
        this.masterGain = this.audioContext.createGain();
        this.masterGain.gain.value = 0.72;
        this.masterGain.connect(this.audioContext.destination);

        this.compressor = this.audioContext.createDynamicsCompressor();
        this.compressor.threshold.value = -8;
        this.compressor.knee.value = 12;
        this.compressor.ratio.value = 8;
        this.compressor.attack.value = 0.003;
        this.compressor.release.value = 0.16;
        this.compressor.connect(this.masterGain);

        // --- 2. WORLD FILTER & TRANSIENT DUCKING STAGE ---
        this.worldFilter = this.audioContext.createBiquadFilter();
        this.worldFilter.type = 'lowpass';
        this.worldFilter.frequency.value = 22000;
        this.worldFilter.Q.value = 0.7;
        this.worldFilter.connect(this.compressor);

        this.worldDuckGain = this.audioContext.createGain();
        this.worldDuckGain.gain.value = 1.0;
        this.worldDuckGain.connect(this.worldFilter);

        // --- 3. TOP-LEVEL MIX BUSES ---
        // MUSIC -> musicUserGain -> musicSnapGain -> worldDuckGain -> worldFilter -> compressor
        this.musicSnapGain = this.audioContext.createGain();
        this.musicSnapGain.connect(this.worldDuckGain);
        this.musicUserGain = this.audioContext.createGain();
        this.musicUserGain.gain.value = 0.65;
        this.musicUserGain.connect(this.musicSnapGain);

        // AMBIENT -> ambientWindGain -> ambientUserGain -> ambientSnapGain -> worldDuckGain -> worldFilter -> compressor
        this.ambientSnapGain = this.audioContext.createGain();
        this.ambientSnapGain.connect(this.worldDuckGain);
        this.ambientUserGain = this.audioContext.createGain();
        this.ambientUserGain.gain.value = 0.80;
        this.ambientUserGain.connect(this.ambientSnapGain);
        this.ambientWindGain = this.audioContext.createGain();
        this.ambientWindGain.gain.value = 1.0;
        this.ambientWindGain.connect(this.ambientUserGain);

        // SFX -> sub-buses -> sfxUserGain -> sfxSnapGain -> worldFilter -> compressor
        this.sfxSnapGain = this.audioContext.createGain();
        this.sfxSnapGain.connect(this.worldFilter);
        this.sfxUserGain = this.audioContext.createGain();
        this.sfxUserGain.gain.value = 0.90;
        this.sfxUserGain.connect(this.sfxSnapGain);

        this.weaponsBus = this.audioContext.createGain();
        this.weaponsBus.gain.value = 0.95;
        this.weaponsBus.connect(this.sfxUserGain);

        this.enemiesBus = this.audioContext.createGain();
        this.enemiesBus.gain.value = 0.92;
        this.enemiesBus.connect(this.sfxUserGain);

        this.worldBus = this.audioContext.createGain();
        this.worldBus.gain.value = 0.88;
        this.worldBus.connect(this.sfxUserGain);

        // VOICE -> voiceUserGain -> voiceSnapGain -> compressor (bypasses worldFilter & ducking!)
        this.voiceSnapGain = this.audioContext.createGain();
        this.voiceSnapGain.connect(this.compressor);
        this.voiceUserGain = this.audioContext.createGain();
        this.voiceUserGain.gain.value = 0.95;
        this.voiceUserGain.connect(this.voiceSnapGain);

        // UI -> uiUserGain -> compressor (always crystal-clear and unfiltered!)
        this.uiUserGain = this.audioContext.createGain();
        this.uiUserGain.gain.value = 0.80;
        this.uiUserGain.connect(this.compressor);

        // O(1) Bus Lookup Table
        this.busNodes = [
            this.masterGain,
            this.musicUserGain,
            this.ambientUserGain,
            this.weaponsBus,
            this.enemiesBus,
            this.worldBus,
            this.voiceUserGain,
            this.uiUserGain
        ];

        // --- 4. POOLED STEREO VOICES ---
        for (let i = 0; i < this.MAX_VOICES; i++) {
            this.voicePool.push(new Voice(this.audioContext, this.worldBus));
        }

        this.musicBus = new BackgroundBus<MusicID>(this.audioContext, this.musicUserGain);
        this.ambientBus = new BackgroundBus<SoundID>(this.audioContext, this.ambientWindGain);
    }

    public static getInstance(): AudioEngine {
        if (!AudioEngine.instance) AudioEngine.instance = new AudioEngine();
        return AudioEngine.instance;
    }

    public resume() {
        if (this.audioContext.state === 'suspended') {
            this.audioContext.resume();
        }
    }

    public update(camera: THREE.Camera) {
        camera.getWorldPosition(this.listenerPos);
        // Extract camera right axis on XZ plane for top-down stereo panning (Zero-GC)
        this.listenerRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
        this.listenerRight.y = 0;
        const rLen = Math.hypot(this.listenerRight.x, this.listenerRight.z);
        if (rLen > 0.0001) {
            this.listenerRight.x /= rLen;
            this.listenerRight.z /= rLen;
        } else {
            this.listenerRight.set(1, 0, 0);
        }

        const now = this.audioContext.currentTime;
        const listener = this.listener;

        if (typeof listener.positionX !== 'undefined') {
            listener.positionX.setTargetAtTime(this.listenerPos.x, now, 0.05);
            listener.positionY.setTargetAtTime(this.listenerPos.y, now, 0.05);
            listener.positionZ.setTargetAtTime(this.listenerPos.z, now, 0.05);
        } else if (typeof (listener as any).setPosition === 'function') {
            (listener as any).setPosition(this.listenerPos.x, this.listenerPos.y, this.listenerPos.z);
        }
    }

    // --- USER VOLUME MIXING ---
    private toPerceptualGain(v: number, maxGain: number = 1.0): number {
        const clamped = Math.max(0, Math.min(1, v));
        // Gentle perceptual taper (linear-quadratic blend) so 50% feels like half loudness
        return clamped * (0.35 + 0.65 * clamped) * maxGain;
    }

    public setBusVolume(bus: AudioBus, normalizedVolume: number) {
        const now = this.audioContext.currentTime;
        switch (bus) {
            case AudioBus.MASTER:
                this.masterGain.gain.setTargetAtTime(this.toPerceptualGain(normalizedVolume, 0.90), now, 0.03);
                break;
            case AudioBus.MUSIC:
                this.musicUserGain.gain.setTargetAtTime(this.toPerceptualGain(normalizedVolume, 0.85), now, 0.03);
                break;
            case AudioBus.AMBIENT:
                this.ambientUserGain.gain.setTargetAtTime(this.toPerceptualGain(normalizedVolume, 0.95), now, 0.03);
                break;
            case AudioBus.SFX_WEAPONS:
            case AudioBus.SFX_ENEMIES:
            case AudioBus.SFX_WORLD:
                this.sfxUserGain.gain.setTargetAtTime(this.toPerceptualGain(normalizedVolume, 1.0), now, 0.03);
                break;
            case AudioBus.VOICE:
                this.voiceUserGain.gain.setTargetAtTime(this.toPerceptualGain(normalizedVolume, 1.0), now, 0.03);
                break;
            case AudioBus.UI:
                this.uiUserGain.gain.setTargetAtTime(this.toPerceptualGain(normalizedVolume, 0.90), now, 0.03);
                break;
        }
    }

    public applyAudioSettings(settings?: AudioMixSettings | null) {
        if (!settings) return;
        if (settings.masterVolume !== undefined) this.setBusVolume(AudioBus.MASTER, settings.masterVolume);
        if (settings.musicVolume !== undefined) this.setBusVolume(AudioBus.MUSIC, settings.musicVolume);
        if (settings.ambientVolume !== undefined) this.setBusVolume(AudioBus.AMBIENT, settings.ambientVolume);
        if (settings.sfxVolume !== undefined) this.setBusVolume(AudioBus.SFX_WORLD, settings.sfxVolume);
        if (settings.voiceVolume !== undefined) this.setBusVolume(AudioBus.VOICE, settings.voiceVolume);
        if (settings.uiVolume !== undefined) this.setBusVolume(AudioBus.UI, settings.uiVolume);
    }

    // --- AUDIO SNAPSHOTS (Dynamic Context Mixing) ---
    public setSnapshot(snapshot: AudioSnapshot, transitionSec: number = 0.25) {
        if (this.currentSnapshot === snapshot) return;
        this.currentSnapshot = snapshot;

        const now = this.audioContext.currentTime;
        const tc = Math.max(0.03, transitionSec * 0.35);

        let freq = 22000;
        let music = 1.0;
        let ambient = 1.0;
        let sfx = 1.0;
        let voice = 1.0;

        switch (snapshot) {
            case AudioSnapshot.CUTSCENE:
                freq = 14000;
                music = 0.55;
                ambient = 0.45;
                sfx = 0.35;
                voice = 1.05;
                break;
            case AudioSnapshot.PAUSED:
                freq = 850;
                music = 0.45;
                ambient = 0.35;
                sfx = 0.20;
                voice = 0.50;
                break;
            case AudioSnapshot.CRITICAL_HP:
                freq = 1300;
                music = 0.68;
                ambient = 0.55;
                sfx = 0.82;
                voice = 1.15;
                break;
            case AudioSnapshot.UNDERWATER:
                freq = 620;
                music = 0.72;
                ambient = 0.50;
                sfx = 0.65;
                voice = 0.85;
                break;
            case AudioSnapshot.FLASHBANG:
                freq = 500;
                music = 0.25;
                ambient = 0.20;
                sfx = 0.32;
                voice = 0.75;
                break;
            case AudioSnapshot.GAMEPLAY:
            default:
                break;
        }

        this.worldFilter.frequency.setTargetAtTime(freq, now, tc);
        this.musicSnapGain.gain.setTargetAtTime(music, now, tc);
        this.ambientSnapGain.gain.setTargetAtTime(ambient, now, tc);
        this.sfxSnapGain.gain.setTargetAtTime(sfx, now, tc);
        this.voiceSnapGain.gain.setTargetAtTime(voice, now, tc);
    }

    /**
     * Smoothly modulates ambient wind/storm gain in sync with WindSystem strength (Zero-GC).
     */
    public setAmbientWindMod(factor: number) {
        const clamped = Math.max(0.65, Math.min(1.35, factor));
        this.ambientWindGain.gain.setTargetAtTime(clamped, this.audioContext.currentTime, 0.35);
    }

    public getSnapshot(): AudioSnapshot {
        return this.currentSnapshot;
    }

    /**
     * Transient Sidechain Ducking: briefly dips music & ambience on heavy explosions/boss roars
     * so impacts punch cleanly through the mix without clipping.
     */
    public duckMix(depth: number = 0.52, holdSec: number = 0.14, releaseSec: number = 0.45) {
        const now = this.audioContext.currentTime;
        const clamped = Math.max(0.2, Math.min(1.0, depth));
        const releaseAt = now + holdSec;
        if (releaseAt > this.duckReleaseAt) {
            this.duckReleaseAt = releaseAt;
        }
        this.worldDuckGain.gain.cancelScheduledValues(now);
        this.worldDuckGain.gain.setValueAtTime(this.worldDuckGain.gain.value, now);
        this.worldDuckGain.gain.linearRampToValueAtTime(clamped, now + 0.025);
        this.worldDuckGain.gain.setValueAtTime(clamped, this.duckReleaseAt);
        this.worldDuckGain.gain.linearRampToValueAtTime(1.0, this.duckReleaseAt + releaseSec);
    }

    // --- SOUND EFFECT TRIGGERS ---
    public playSound(
        id: SoundID,
        volume: number = 1.0,
        rate: number = 1.0,
        loop: boolean = false,
        debounceSec?: number,
        pan: number = 0
    ) {
        if (id === SoundID.NONE) return;

        const now = this.audioContext.currentTime;
        const minGap = debounceSec !== undefined ? debounceSec : this.SOUND_DEBOUNCE_SEC;
        if (now - this.lastSoundTime[id] < minGap) {
            return;
        }
        this.lastSoundTime[id] = now;

        const buffer = this.bufferCache[id];
        if (!buffer) return;

        this.resume();
        const voice = this.getAvailableVoice();
        if (voice) {
            const bus = SOUND_BUS_MAP[id] as AudioBus;
            const dest = this.busNodes[bus] || this.worldBus;
            voice.routeTo(dest, bus);
            voice.play(this.audioContext, buffer, id, volume, rate, loop, pan);
        }
    }

    public playSpatialSound(
        id: SoundID,
        pos: THREE.Vector3,
        volume: number = 1.0,
        maxDist: number = 45.0,
        rate: number = 1.0,
        debounceSec?: number
    ) {
        // Zero-GC: 2D XZ distance attenuation + camera-oriented stereo panning
        const dx = pos.x - this.listenerPos.x;
        const dz = pos.z - this.listenerPos.z;
        const distSq = dx * dx + dz * dz;
        if (distSq > maxDist * maxDist) return;

        const dist = Math.sqrt(distSq);
        const linear = 1.0 - (dist / maxDist);
        const attenuation = linear * linear * 0.45 + linear * 0.55; // Smooth natural distance curve

        // Stereo pan relative to camera right vector
        const sideDot = dx * this.listenerRight.x + dz * this.listenerRight.z;
        const pan = Math.max(-0.85, Math.min(0.85, sideDot / Math.max(12.0, maxDist * 0.45)));

        this.playSound(id, volume * attenuation, rate, false, debounceSec, pan);
    }

    // --- BACKGROUND BUS TRIGGERS ---
    public playMusic(id: MusicID | SoundID, fadeTime: number = 2.0) {
        if (id === MusicID.NONE) {
            this.musicBus.stop(fadeTime);
            return;
        }
        this.resume();
        // Safeguard: if a legacy caller passes an ambient SoundID (>= 350), route cleanly to ambientBus
        if ((id as number) >= 350) {
            this.playAmbience(id as SoundID, fadeTime);
            return;
        }
        const musicBuffer = this.bufferCache[MAX_SOUND_ID + id];
        if (musicBuffer) {
            this.musicBus.play(id as MusicID, musicBuffer, 0.38, fadeTime);
        }
    }

    public playAmbience(id: SoundID, fadeTime: number = 2.2) {
        if (id === SoundID.NONE) {
            this.ambientBus.stop(fadeTime);
            return;
        }
        this.resume();
        const ambientBuffer = this.bufferCache[id];
        if (ambientBuffer) {
            this.ambientBus.play(id, ambientBuffer, 0.34, fadeTime);
        }
    }

    public playTone(freq: number, type: ToneType | OscillatorType = ToneType.SINE, duration: number = 0.1, volume: number = 0.2) {
        this.resume();
        const osc = this.audioContext.createOscillator();
        const g = this.audioContext.createGain();

        if (typeof type === 'number') {
            if (type === ToneType.SQUARE) osc.type = 'square';
            else if (type === ToneType.SAWTOOTH) osc.type = 'sawtooth';
            else if (type === ToneType.TRIANGLE) osc.type = 'triangle';
            else osc.type = 'sine';
        } else {
            osc.type = type;
        }
        const now = this.audioContext.currentTime;
        osc.frequency.setValueAtTime(freq, now);

        g.gain.setValueAtTime(0, now);
        g.gain.linearRampToValueAtTime(volume, now + 0.01);
        g.gain.setValueAtTime(volume, now + Math.max(0.015, duration - 0.035));
        g.gain.linearRampToValueAtTime(0, now + duration);

        osc.connect(g);
        g.connect(this.voiceUserGain);
        this.activeTones.push(osc);

        osc.onended = () => {
            const idx = this.activeTones.indexOf(osc);
            if (idx !== -1) {
                const last = this.activeTones.length - 1;
                if (idx < last) this.activeTones[idx] = this.activeTones[last];
                this.activeTones.pop();
            }
            try { osc.disconnect(); } catch (e) { /* safe */ }
            try { g.disconnect(); } catch (e) { /* safe */ }
        };

        osc.start();
        osc.stop(now + duration);
    }

    public stopTones() {
        for (let i = this.activeTones.length - 1; i >= 0; i--) {
            const osc = this.activeTones[i];
            try {
                osc.stop();
                osc.disconnect();
            } catch (e) { /* already stopped */ }
        }
        this.activeTones.length = 0;
    }

    public stopAmbience(fadeTime: number = 1.2) {
        this.ambientBus.stop(fadeTime);
    }

    public stopMusic(fadeTime: number = 1.2) {
        this.musicBus.stop(fadeTime);
    }

    public setReverb(volume: number) {
        if (volume <= 0 && !this.reverbGain) return;
        if (!this.reverbConvolver) {
            this.reverbConvolver = this.audioContext.createConvolver();
            this.reverbGain = this.audioContext.createGain();
            this.reverbGain.gain.value = 0;
            this.sfxUserGain.connect(this.reverbConvolver);
            this.reverbConvolver.connect(this.reverbGain);
            this.reverbGain.connect(this.worldFilter);
            this.generateImpulseResponse();
        }
        this.reverbGain!.gain.setTargetAtTime(Math.max(0, Math.min(0.6, volume)), this.audioContext.currentTime, 0.2);
    }

    public isMusicPlaying(): boolean {
        return this.musicBus.isActive;
    }

    public isAmbiencePlaying(): boolean {
        return this.ambientBus.isActive;
    }

    public playLoop(id: SoundID, volume: number = 1.0, rate: number = 1.0): number {
        this.resume();
        for (let i = 0; i < this.MAX_VOICES; i++) {
            if (this.voicePool[i].isActive && this.voicePool[i].id === id) return i;
        }
        const buffer = this.bufferCache[id];
        if (!buffer) return -1;
        for (let i = 0; i < this.MAX_VOICES; i++) {
            if (!this.voicePool[i].isActive) {
                const bus = SOUND_BUS_MAP[id] as AudioBus;
                const dest = this.busNodes[bus] || this.worldBus;
                this.voicePool[i].routeTo(dest, bus);
                this.voicePool[i].play(this.audioContext, buffer, id, volume, rate, true, 0);
                return i;
            }
        }
        return -1;
    }

    public updateVoiceVolume(index: number, volume: number, time: number = 0.08) {
        if (index < 0 || index >= this.MAX_VOICES) return;
        const voice = this.voicePool[index];
        if (!voice.isActive) return;
        voice.gain.gain.setTargetAtTime(Math.max(0, volume), this.audioContext.currentTime, time);
    }

    public updateVoiceRate(index: number, rate: number, time: number = 0.08) {
        if (index < 0 || index >= this.MAX_VOICES) return;
        const voice = this.voicePool[index];
        if (!voice.isActive || !voice.source) return;
        const clamped = Math.max(0.3, Math.min(3.0, rate));
        voice.source.playbackRate.setTargetAtTime(clamped, this.audioContext.currentTime, time);
    }

    public updateVoicePan(index: number, pan: number, time: number = 0.06) {
        if (index < 0 || index >= this.MAX_VOICES) return;
        const voice = this.voicePool[index];
        if (!voice.isActive || !voice.panner) return;
        voice.panner.pan.setTargetAtTime(Math.max(-0.9, Math.min(0.9, pan)), this.audioContext.currentTime, time);
    }

    public stopVoice(index: number, fadeSec: number = 0.08) {
        if (index < 0 || index >= this.MAX_VOICES) return;
        if (fadeSec > 0.005) {
            this.voicePool[index].fadeOutAndStop(this.audioContext, fadeSec);
        } else {
            this.voicePool[index].stop();
        }
    }

    public stopLoop(id: SoundID, fadeSec: number = 0.08) {
        for (let i = 0; i < this.MAX_VOICES; i++) {
            if (this.voicePool[i].isActive && this.voicePool[i].id === id) {
                if (fadeSec > 0.005) {
                    this.voicePool[i].fadeOutAndStop(this.audioContext, fadeSec);
                } else {
                    this.voicePool[i].stop();
                }
            }
        }
    }

    /**
     * Smoothly stops all active looping SFX voices (flamethrower, arc cannon, vehicle engine, fire zones)
     * during sector/screen transitions without interrupting music, ambience, or UI audio.
     */
    public stopAllGameplayLoops(fadeSec: number = 0.14) {
        for (let i = 0; i < this.MAX_VOICES; i++) {
            const v = this.voicePool[i];
            if (v.isActive && v.isLooping) {
                v.fadeOutAndStop(this.audioContext, fadeSec);
            }
        }
    }

    public registerBuffer(id: number | SoundID | MusicID, buffer: AudioBuffer, isMusic = false) {
        const cacheIdx = isMusic ? MAX_SOUND_ID + (id as number) : (id as number);
        this.bufferCache[cacheIdx] = buffer;
    }

    private getAvailableVoice(): Voice | null {
        for (let i = 0; i < this.MAX_VOICES; i++) {
            if (!this.voicePool[i].isActive) return this.voicePool[i];
        }
        let oldestVoice: Voice | null = null;
        let oldestTime = Infinity;
        for (let i = 0; i < this.MAX_VOICES; i++) {
            const v = this.voicePool[i];
            if (!v.isLooping && v.startTime < oldestTime) {
                oldestTime = v.startTime;
                oldestVoice = v;
            }
        }
        return oldestVoice;
    }

    private generateImpulseResponse() {
        const rate = this.audioContext.sampleRate;
        const length = Math.floor(rate * 1.8);
        const impulse = this.audioContext.createBuffer(2, length, rate);
        const left = impulse.getChannelData(0);
        const right = impulse.getChannelData(1);
        for (let i = 0; i < length; i++) {
            const env = Math.exp(-i / (rate * 0.42));
            left[i] = (Math.random() * 2 - 1) * env;
            right[i] = (Math.random() * 2 - 1) * env;
        }
        if (this.reverbConvolver) {
            this.reverbConvolver.buffer = impulse;
        }
    }

    public stopAll() {
        this.stopTones();
        const len = this.voicePool.length;
        for (let i = 0; i < len; i++) {
            this.voicePool[i].stop();
        }
        this.musicBus.stop(0.15);
        this.ambientBus.stop(0.15);
    }
}

export const audioEngine = AudioEngine.getInstance();
