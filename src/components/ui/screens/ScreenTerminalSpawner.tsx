import * as THREE from 'three';
import React, { useState, useCallback } from 'react';
import { t } from '../../../utils/i18n';
import ModalLayout, { TacticalButton } from './ModalLayout';
import { EnemyManager } from '../../../entities/enemies/EnemyManager';
import { WinterEngine } from '../../../core/engine/WinterEngine';
import { UISounds } from '../../../utils/audio/AudioLib';
import { HudStore } from '../../../store/HudStore';
import { EnemyType } from '../../../entities/enemies/EnemyTypes';
import { DataResolver } from '../../../core/data/DataResolver';
import { BossID } from '../../../game/session/SectorTypes';

interface SpawnerTerminalProps {
    onClose: () => void;
    onSpawnEnemies?: (enemies: any[]) => void;
    isMobileDevice?: boolean;
}

const ZOMBIE_TYPES = [EnemyType.WALKER, EnemyType.RUNNER, EnemyType.TANK, EnemyType.BLOATER];
const SPAWN_LOCATIONS = ['NEAR', 'FOREST', 'FARM', 'VILLAGE'] as const;
const BOSS_IDS = [BossID.SECTOR_0, BossID.SECTOR_1, BossID.SECTOR_2, BossID.SECTOR_3];
const MAX_PER_ZOMBIE_TYPE = 500;
const MAX_PER_BOSS_TYPE = 500;

// --- PERFORMANCE SCRATCHPADS (Zero-GC) ---
const _centerPos = new THREE.Vector3();
const _spawnPos = new THREE.Vector3();
const _playerPosRef = new THREE.Vector3();

export const ScreenTerminalSpawner: React.FC<SpawnerTerminalProps> = ({ onClose, onSpawnEnemies, isMobileDevice }) => {
    const [counts, setCounts] = useState<Record<number, number>>({
        [EnemyType.WALKER]: 0,
        [EnemyType.RUNNER]: 0,
        [EnemyType.TANK]: 0,
        [EnemyType.BLOATER]: 0,
    });
    const [bossCounts, setBossCounts] = useState<Record<number, number>>({
        [BossID.SECTOR_0]: 0,
        [BossID.SECTOR_1]: 0,
        [BossID.SECTOR_2]: 0,
        [BossID.SECTOR_3]: 0,
    });
    const [spread, setSpread] = useState(15);
    const [biome, setBiome] = useState<'NEAR' | 'FOREST' | 'FARM' | 'VILLAGE'>('NEAR');

    const handleSpawn = useCallback(() => {
        const hud = HudStore.getState();
        const playerPos = hud.playerPos || { x: 0, z: 0 };
        const scene = WinterEngine.getInstance().scene;

        _playerPosRef.set(playerPos.x, 0, playerPos.z);
        _centerPos.copy(_playerPosRef);

        if (biome === 'FOREST')  _centerPos.set(0, 0, -350);    // ENVIRONMENTAL_ZONES[0]: Forest of Shadows center
        if (biome === 'FARM')    _centerPos.set(342, 0, 111);   // ENVIRONMENTAL_ZONES[1]: Abandoned Farm
        if (biome === 'VILLAGE') _centerPos.set(211, 0, -291);  // ENVIRONMENTAL_ZONES[2]: The Village
        if (biome === 'NEAR')    _centerPos.z -= 20;

        const spawned: any[] = [];

        // 1. Spawn Zombies (up to 500 per type)
        for (let idx = 0; idx < ZOMBIE_TYPES.length; idx++) {
            const type = ZOMBIE_TYPES[idx];
            const count = counts[type] || 0;

            for (let i = 0; i < count; i++) {
                _spawnPos.set(
                    _centerPos.x + (Math.random() - 0.5) * spread * 2,
                    0,
                    _centerPos.z + (Math.random() - 0.5) * spread * 2
                );
                const newEnemy = EnemyManager.spawn(scene, _playerPosRef, type, _spawnPos, false, 0, true);
                if (newEnemy) spawned.push(newEnemy);
            }
        }

        // 2. Spawn Bosses (arbitrary count of every individual boss simultaneously!)
        const bossesMap = DataResolver.getBosses();
        for (let bIdx = 0; bIdx < BOSS_IDS.length; bIdx++) {
            const id = BOSS_IDS[bIdx];
            const count = bossCounts[id] || 0;
            const bossData = bossesMap[id];
            if (!bossData || count <= 0) continue;

            for (let i = 0; i < count; i++) {
                // Spread multiple bosses across the spawn radius so they don't stack on a single pixel
                const offsetScale = count > 1 ? Math.max(spread, 12) * 2 : 0;
                _spawnPos.set(
                    _centerPos.x + (count > 1 ? (Math.random() - 0.5) * offsetScale : 0),
                    0,
                    _centerPos.z - 5 + (count > 1 ? (Math.random() - 0.5) * offsetScale : 0)
                );
                const boss = EnemyManager.spawnBoss(scene, _spawnPos, bossData, true);
                if (boss) spawned.push(boss);
            }
        }

        if (onSpawnEnemies && spawned.length > 0) onSpawnEnemies(spawned);

        onClose();
    }, [biome, counts, bossCounts, spread, onSpawnEnemies, onClose]);

    const updateCount = (type: number, rawVal: number) => {
        const clamped = Math.max(0, Math.min(MAX_PER_ZOMBIE_TYPE, Number.isFinite(rawVal) ? Math.floor(rawVal) : 0));
        setCounts(prev => ({ ...prev, [type]: clamped }));
    };

    const updateBossCount = (id: number, rawVal: number) => {
        const clamped = Math.max(0, Math.min(MAX_PER_BOSS_TYPE, Number.isFinite(rawVal) ? Math.floor(rawVal) : 0));
        setBossCounts(prev => ({ ...prev, [id]: clamped }));
    };

    const handleClear = () => {
        UISounds.playClick();
        setCounts({
            [EnemyType.WALKER]: 0,
            [EnemyType.RUNNER]: 0,
            [EnemyType.TANK]: 0,
            [EnemyType.BLOATER]: 0,
        });
        setBossCounts({
            [BossID.SECTOR_0]: 0,
            [BossID.SECTOR_1]: 0,
            [BossID.SECTOR_2]: 0,
            [BossID.SECTOR_3]: 0,
        });
    };

    const totalSelected =
        ZOMBIE_TYPES.reduce((acc, id) => acc + (counts[id] || 0), 0) +
        BOSS_IDS.reduce((acc, id) => acc + (bossCounts[id] || 0), 0);

    return (
        <ModalLayout
            title={t('ui.enemy_spawner')}
            isMobileDevice={isMobileDevice}
            onClose={onClose}
            onConfirm={handleSpawn}
            confirmLabel={totalSelected > 0 ? `${t('ui.spawn')} (${totalSelected})` : t('ui.spawn')}
            isSmall={false}
            titleColorClass="text-red-600"
        >
            <div className="flex flex-col gap-6 p-4 max-w-2xl mx-auto h-full overflow-y-auto pr-6 custom-scrollbar">

                {/* STRESS TEST CONTROLS */}
                <div className="flex items-center justify-between bg-zinc-900/50 p-4 border border-red-900/30 rounded">
                    <div className="flex flex-col">
                        <span className="text-red-500 text-[13px] font-black uppercase tracking-[0.2em]">{t('ui.stress_test')}</span>
                        <span className="text-zinc-400 text-[11px] uppercase">{t('ui.mass_spawning')}</span>
                    </div>
                    <div className="flex gap-2">
                        <button
                            onClick={handleClear}
                            className="px-4 py-2 border border-zinc-700 hover:border-red-600 text-zinc-500 hover:text-red-500 text-[12px] font-bold uppercase transition-colors rounded"
                        >
                            {t('ui.clear_all')}
                        </button>
                    </div>
                </div>

                {/* ZOMBIES (2x2 GRID, 0..500 EACH) */}
                <div className="space-y-4">
                    <label className="text-zinc-500 uppercase text-[12px] font-black tracking-widest block border-b border-zinc-800 pb-2">
                        {t('ui.log_zombies')}
                    </label>
                    <div className="grid grid-cols-2 gap-4">
                        {ZOMBIE_TYPES.map(type => {
                            const val = counts[type] || 0;
                            return (
                                <div key={type} className="flex flex-col gap-2 bg-zinc-900/40 border border-zinc-800/80 rounded p-3">
                                    <div className="flex justify-between items-center gap-2">
                                        <span className="text-zinc-200 text-xs sm:text-sm font-bold uppercase tracking-tighter truncate">
                                            {t(DataResolver.getZombieName(type))}
                                        </span>
                                        <input
                                            type="number"
                                            min={0}
                                            max={MAX_PER_ZOMBIE_TYPE}
                                            value={val}
                                            onChange={(e) => updateCount(type, parseInt(e.target.value, 10))}
                                            className={`w-16 text-right bg-zinc-950 border border-zinc-800 focus:border-red-600 outline-none rounded px-1.5 py-0.5 text-[13px] font-mono ${val > 0 ? 'text-red-500 font-bold' : 'text-zinc-500'}`}
                                        />
                                    </div>
                                    <input
                                        type="range"
                                        min="0"
                                        max={MAX_PER_ZOMBIE_TYPE}
                                        value={val}
                                        onChange={(e) => updateCount(type, parseInt(e.target.value, 10))}
                                        className="w-full h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-red-600"
                                    />
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* BOSSES (2x2 GRID, INDIVIDUAL COUNTS 0..500 EACH) */}
                <div className="space-y-4">
                    <label className="text-zinc-500 uppercase text-[12px] font-black tracking-widest block border-b border-zinc-800 pb-2">
                        {t('ui.log_bosses')}
                    </label>
                    <div className="grid grid-cols-2 gap-4">
                        {BOSS_IDS.map(id => {
                            const val = bossCounts[id] || 0;
                            return (
                                <div key={id} className="flex flex-col gap-2 bg-zinc-900/40 border border-zinc-800/80 rounded p-3">
                                    <div className="flex justify-between items-center gap-2">
                                        <span className="text-zinc-200 text-xs sm:text-sm font-bold uppercase tracking-tighter truncate">
                                            {t(DataResolver.getBossName(id))}
                                        </span>
                                        <input
                                            type="number"
                                            min={0}
                                            max={MAX_PER_BOSS_TYPE}
                                            value={val}
                                            onChange={(e) => updateBossCount(id, parseInt(e.target.value, 10))}
                                            className={`w-16 text-right bg-zinc-950 border border-zinc-800 focus:border-amber-500 outline-none rounded px-1.5 py-0.5 text-[13px] font-mono ${val > 0 ? 'text-amber-400 font-bold' : 'text-zinc-500'}`}
                                        />
                                    </div>
                                    <input
                                        type="range"
                                        min="0"
                                        max={MAX_PER_BOSS_TYPE}
                                        value={val}
                                        onChange={(e) => updateBossCount(id, parseInt(e.target.value, 10))}
                                        className="w-full h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-500"
                                    />
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* GLOBAL SETTINGS */}
                <div className="space-y-4">
                    <label className="text-zinc-500 uppercase text-[10px] font-black tracking-widest block border-b border-zinc-800 pb-2">
                        {t('ui.spawn_parameters')}
                    </label>
                    <div className="flex flex-col gap-4">
                        {/* Spread Row */}
                        <div className="flex flex-col gap-2">
                            <span className="text-zinc-400 text-[12px] uppercase font-bold">{t('ui.spread')}</span>
                            <div className="flex items-center gap-3">
                                <input
                                    type="range" min="1" max="50" value={spread}
                                    onChange={(e) => setSpread(parseInt(e.target.value, 10))}
                                    className="flex-1 h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-zinc-200"
                                />
                                <span className="text-zinc-100 font-mono text-[13px] w-10 text-right">{spread}m</span>
                            </div>
                        </div>

                        {/* Spawn Location (Dedicated Separate Row) */}
                        <div className="flex flex-col gap-2">
                            <span className="text-zinc-400 text-[12px] uppercase font-bold">{t('ui.spawn_location')}</span>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                {SPAWN_LOCATIONS.map(b => (
                                    <TacticalButton
                                        key={b}
                                        onClick={() => { UISounds.playClick(); setBiome(b); }}
                                        variant={biome === b ? 'primary' : 'secondary'}
                                        className="px-3 py-2 text-[11px]"
                                    >
                                        {t(`location.${b.toLowerCase()}`)}
                                    </TacticalButton>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>

            </div>
        </ModalLayout>
    );
};
