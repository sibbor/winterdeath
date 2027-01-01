import React, { useState, useMemo, useCallback } from 'react';
import { CareerStats, StatID } from '../../../types/CareerStats';
import { StatsBridge } from '../../../core/data/StatsBridge';
import { WeaponCategory, WeaponCategoryColors, WeaponStats, getWeaponBossMatchups } from '../../../content/weapons';
import { WeaponID } from '../../../entities/player/CombatTypes';
import { t } from '../../../utils/i18n';
import { SCRAP_COST_BASE } from '../../../content/constants';
import { UISounds } from '../../../utils/audio/AudioLib';
import { DataResolver } from '../../../core/data/DataResolver';
import { ColorPair, COLORS } from '../../../utils/ui/ColorUtils';
import { useOrientation } from '../../../hooks/useOrientation';
import ModalLayout, { HORIZONTAL_HATCHING_STYLE, TacticalCard, TacticalButton, TacticalTab } from './ModalLayout';
import WeaponPreview from '../core/WeaponPreview';

interface ScreenArmoryProps {
    stats: CareerStats;
    currentLoadout: { primary: WeaponID; secondary: WeaponID; throwable: WeaponID; special: WeaponID; };
    weaponLevels: Record<WeaponID, number>;
    onSave: (
        newStats: CareerStats,
        newLoadout: { primary: WeaponID; secondary: WeaponID; throwable: WeaponID; special: WeaponID; },
        newLevels: Record<WeaponID, number>
    ) => void;
    onClose: () => void;
    isMobileDevice?: boolean;
}


const ScreenArmory: React.FC<ScreenArmoryProps> = React.memo(({ stats, currentLoadout, weaponLevels, onSave, onClose, isMobileDevice }) => {
    const { isLandscapeMode } = useOrientation();
    const effectiveLandscape = isLandscapeMode || !isMobileDevice;
    const [activeTab, setActiveTab] = useState<WeaponCategory>(WeaponCategory.PRIMARY);

    // Vi behåller lokalt state så man kan ångra ("Cancel") innan man sparar.
    const [tempStats, setTempStats] = useState(() => StatsBridge.deepCloneStats(stats));
    const [tempLoadout, setTempLoadout] = useState({ ...currentLoadout });
    const [tempWeaponLevels, setTempWeaponLevels] = useState({ ...weaponLevels });

    // Upgrade Weapon
    const handleUpgradeWeapon = useCallback((e: React.MouseEvent, weapon: WeaponID) => {
        e.stopPropagation();

        // Calculate cost based on current level in the render scope
        const level = tempWeaponLevels[weapon] || 1;
        const cost = SCRAP_COST_BASE * level;

        setTempStats(prevStats => {
            // Success: Transactional boundary: Check and consume Scrap (Zero-GC check)
            if (StatsBridge.consumeScrap(prevStats, cost)) {
                // Play upgrade sound effect
                UISounds.playUpgrade();

                // Safely increment the weapon level since the transaction cleared
                setTempWeaponLevels(prevLevels => ({
                    ...prevLevels,
                    [weapon]: (prevLevels[weapon] || 1) + 1
                }));

                // Shallow clone to trigger React UI re-render. 
                // GC allocation is acceptable here as it only triggers on explicit user click.
                return { ...prevStats };
            }

            // Insufficient scrap: Return original reference (no re-render, no level up, no sound)
            return prevStats;
        });
    }, [tempWeaponLevels]); // Dependency required to calculate accurate current cost

    const handleEquip = useCallback((weapon: WeaponID, category: WeaponCategory) => {
        // All categories in this screen are now holdable/throwable

        UISounds.playConfirm();
        setTempLoadout(prev => {
            switch (category) {
                case WeaponCategory.PRIMARY: return { ...prev, primary: weapon }; break;
                case WeaponCategory.SECONDARY: return { ...prev, secondary: weapon }; break;
                case WeaponCategory.THROWABLE: return { ...prev, throwable: weapon }; break;
                case WeaponCategory.SPECIAL: return { ...prev, special: weapon }; break;
            }
        });
    }, []);

    const hasChanges = useMemo(() => {
        if (StatsBridge.getStatInt(tempStats, StatID.SCRAP) !== StatsBridge.getStatInt(stats, StatID.SCRAP)) return true;
        if (tempLoadout.primary !== currentLoadout.primary) return true;
        if (tempLoadout.secondary !== currentLoadout.secondary) return true;
        if (tempLoadout.throwable !== currentLoadout.throwable) return true;
        if (tempLoadout.special !== currentLoadout.special) return true;

        const weapons = DataResolver.getWeapons();
        for (let i = 0; i < weapons.length; i++) {
            if (!weapons || !weapons[i] || weapons[i].id === undefined) continue;
            const name = weapons[i].id;
            if ((tempWeaponLevels[name] || 1) !== (weaponLevels[name] || 1)) return true;
        }
        return false;
    }, [tempStats, tempLoadout, tempWeaponLevels, stats, currentLoadout, weaponLevels]);

    const handleConfirm = useCallback(() => {
        if (hasChanges) {
            onSave(tempStats, tempLoadout, tempWeaponLevels);
        } else {
            onClose();
        }
    }, [hasChanges, onSave, onClose, tempStats, tempLoadout, tempWeaponLevels]);

    const scrapSubtitle = useMemo(() => (
        <div className="flex flex-col gap-1 mt-2">
            <div className="px-3 py-1 bg-yellow-950/40 border border-yellow-500/50 shadow-[0_0_15px_rgba(234,179,8,0.2)] flex items-center gap-3 w-fit relative overflow-hidden">
                <div className="absolute inset-0 pointer-events-none opacity-40 shimmer-overlay" />
                <span className="text-[10px] font-black text-yellow-500 uppercase tracking-widest relative z-10">{t('ui.scrap')}</span>
                <span className="text-xl font-mono font-black text-white relative z-10">{StatsBridge.getStatInt(tempStats, StatID.SCRAP)}</span>
            </div>
        </div>
    ), [StatsBridge.getStatInt(tempStats, StatID.SCRAP)]);

    const TABS = [WeaponCategory.PRIMARY, WeaponCategory.SECONDARY, WeaponCategory.THROWABLE, WeaponCategory.SPECIAL];

    return (
        <ModalLayout
            title={t('stations.armory')}
            subtitle={scrapSubtitle}
            isMobileDevice={isMobileDevice}
            onClose={onClose}
            onConfirm={handleConfirm}
            confirmLabel={t('ui.confirm_loadout')}
            closeLabel={hasChanges ? t('ui.cancel') : t('ui.close')}
            canConfirm={hasChanges}
            titleColorClass="text-yellow-600"
            tabs={TABS}
            activeTab={activeTab}
            onTabChange={(cat) => { setActiveTab(cat as WeaponCategory); UISounds.playClick(); }}
            tabOrientation={effectiveLandscape ? 'vertical' : 'horizontal'}
        >
            <div className={`flex ${effectiveLandscape ? 'h-full flex-row gap-8 pl-safe' : 'flex-col gap-4'}`}>
                {/* Tabs bar */}
                <div className={`relative shrink-0 ${effectiveLandscape ? 'w-1/3 flex flex-col gap-4 overflow-y-auto pl-safe custom-scrollbar' : ''}`}>
                    <div className={`${effectiveLandscape ? 'flex flex-col gap-4 pt-4 pr-10' : 'flex flex-nowrap gap-2 border-b-2 border-gray-800 pb-2 md:pb-4 overflow-x-auto px-4 pt-2 items-end scrollbar-hide touch-auto cursor-pointer'}`}>
                        {TABS.map(cat => {
                            const catName = DataResolver.getWeaponCategoryName(cat);
                            const catColor = WeaponCategoryColors[cat] || COLORS.YELLOW;
                            return (
                                <TacticalTab
                                    key={cat}
                                    label={t(catName)}
                                    isActive={activeTab === cat}
                                    onClick={() => { setActiveTab(cat as WeaponCategory); UISounds.playClick(); }}
                                    color={catColor}
                                    orientation={effectiveLandscape ? 'vertical' : 'horizontal'}
                                />
                            );
                        })}
                    </div>
                </div>

                <div className="flex-1 flex flex-col min-w-0 pr-safe min-h-0">
                    <WeaponList
                        activeTab={activeTab}
                        tempStats={tempStats}
                        tempWeaponLevels={tempWeaponLevels}
                        tempLoadout={tempLoadout}
                        scrapAmount={StatsBridge.getStatInt(tempStats, StatID.SCRAP)}
                        isMobileDevice={isMobileDevice}
                        isLandscapeMode={isLandscapeMode}
                        onEquip={handleEquip}
                        onUpgrade={handleUpgradeWeapon}
                    />
                </div>
            </div>
        </ModalLayout>
    );
});

// --- SUB COMPONENTS (MEMOIZED FOR PERFORMANCE) ---

interface WeaponListProps {
    activeTab: WeaponCategory;
    tempStats: CareerStats;
    tempWeaponLevels: Record<number, number>;
    tempLoadout: any;
    scrapAmount: number;
    isMobileDevice?: boolean;
    isLandscapeMode?: boolean;
    onEquip: (weapon: WeaponID, category: WeaponCategory) => void;
    onUpgrade: (e: React.MouseEvent, weapon: WeaponID) => void;
}

const WeaponList: React.FC<WeaponListProps> = React.memo(({ activeTab, tempStats, tempWeaponLevels, tempLoadout, scrapAmount, isMobileDevice, isLandscapeMode, onEquip, onUpgrade }) => {
    // PERFORMANCE FIX: Sorterar och hämtar vapen endast när man byter flik, inte varje gång Scrap ändras.
    const filteredWeapons = useMemo(() => {
        return DataResolver.getWeapons().filter(w => w.category === activeTab);
    }, [activeTab]);

    return (
        <div className={`flex-1 min-h-0 ${isMobileDevice && !isLandscapeMode ? 'flex flex-col gap-10' : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6'} overflow-y-auto pb-8 pr-1 custom-scrollbar`}>
            {filteredWeapons.map((weapon) => {
                const level = tempWeaponLevels[weapon.id] || 1;
                const cost = SCRAP_COST_BASE * level;
                const isSpecial = weapon.category === WeaponCategory.SPECIAL;
                const isUnlocked = !isSpecial || StatsBridge.isSpecialWeaponUnlocked(tempStats, weapon.id, false);
                const isEquipped = isUnlocked && (tempLoadout.primary === weapon.id || tempLoadout.secondary === weapon.id || tempLoadout.throwable === weapon.id || tempLoadout.special === weapon.id);
                const canAfford = scrapAmount >= cost;
                const categoryColor = WeaponCategoryColors[weapon.category] || COLORS.YELLOW;
                const isEquippable = isUnlocked;
                const isUpgradeable = isUnlocked;

                return (
                    <WeaponCard
                        key={weapon.id}
                        weapon={weapon}
                        level={level}
                        cost={cost}
                        isEquipped={isEquipped}
                        canAfford={canAfford}
                        categoryColor={categoryColor}
                        isEquippable={isEquippable}
                        isUpgradeable={isUpgradeable}
                        isMobileDevice={isMobileDevice}
                        onEquip={onEquip}
                        onUpgrade={onUpgrade}
                    />
                );
            })}
        </div>
    );
});

interface WeaponCardProps {
    weapon: WeaponStats;
    level: number;
    cost: number;
    isEquipped: boolean;
    canAfford: boolean;
    categoryColor: ColorPair;
    isEquippable: boolean;
    isUpgradeable: boolean;
    isMobileDevice?: boolean;
    onEquip: (weapon: WeaponID, category: WeaponCategory) => void;
    onUpgrade: (e: React.MouseEvent, weapon: WeaponID) => void;
}

const WeaponCard: React.FC<WeaponCardProps> = React.memo(({
    weapon, level, cost, isEquipped, canAfford, categoryColor,
    isEquippable, isUpgradeable, isMobileDevice, onEquip, onUpgrade
}) => {
    return (
        <TacticalCard
            onClick={() => !isEquipped && isEquippable && onEquip(weapon.id, weapon.category)}
            isLocked={!isEquipped && !isEquippable}
            color={categoryColor}
            showHover={!isEquipped}
            className={`flex flex-col p-0 transition-all duration-300 ${isEquipped ? 'cursor-default' : (isEquippable ? 'hover:bg-gray-800/40 cursor-pointer' : 'cursor-default')}`}
            style={{
                borderColor: isEquipped ? categoryColor.str : `${categoryColor.str}44`,
                borderWidth: '2px',
                boxShadow: isEquipped ? `0 0 30px ${categoryColor.str}22, inset 0 0 20px ${categoryColor.str}11` : 'none',
                minHeight: isMobileDevice ? 'auto' : '300px',
                backgroundColor: isEquipped ? `${categoryColor.str}15` : 'transparent'
            }}
        >
            {isEquipped && (
                <div className="absolute inset-0 opacity-10 pointer-events-none" style={HORIZONTAL_HATCHING_STYLE} />
            )}

            {/* Top Side (Image & Level) */}
            <div
                className={`w-full flex flex-col border-b relative shrink-0 transition-colors duration-300`}
                style={{ borderColor: isEquipped ? `${categoryColor.str}44` : 'rgba(63, 63, 70, 0.5)' }}
            >
                <div className={`${isMobileDevice ? 'h-32 min-h-[128px]' : 'h-40'} border-b border-white/5 w-full flex items-center justify-center relative overflow-hidden bg-gradient-to-b from-zinc-900/80 via-zinc-950/90 to-black`}>
                    {isEquipped && (
                        <div className="absolute inset-0 bg-gradient-to-t from-transparent via-white/5 to-transparent animate-pulse pointer-events-none" />
                    )}
                    {isEquippable ? (
                        <div className="w-full h-full relative z-10">
                            <WeaponPreview weaponId={weapon.id} accentColor={categoryColor.str} />
                        </div>
                    ) : (
                        <div className="flex flex-col items-center justify-center gap-2 text-purple-400/75 select-none">
                            <svg className="w-10 h-10 stroke-current fill-none" strokeWidth="1.75" viewBox="0 0 24 24">
                                <rect x="5" y="11" width="14" height="10" rx="2" />
                                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                            </svg>
                            <span className="px-2 py-0.5 text-[10px] font-mono font-black uppercase tracking-widest bg-purple-950/80 border border-purple-500/50 text-purple-300">
                                {t('ui.special_weapon_locked_hint')}
                            </span>
                        </div>
                    )}
                </div>

                {isUpgradeable && (
                    <div onClick={(e) => e.stopPropagation()} className="w-full">
                        <TacticalButton
                            onClick={(e) => onUpgrade(e, weapon.id)}
                            disabled={!canAfford}
                            variant={canAfford ? 'primary' : 'ghost'}
                            className="w-full h-10 text-[10px] border-none font-mono"
                            style={canAfford ? { backgroundColor: 'rgba(234, 179, 8, 0.1)', color: COLORS.YELLOW.str } : { opacity: 0.4 }}
                        >
                            <span className="opacity-60 mr-1.5">{t('ui.upgrade')}</span>
                            <span className="font-bold">[{cost}]</span>
                        </TacticalButton>
                    </div>
                )}

                <div className={`absolute top-0 left-0 ${isMobileDevice ? 'text-[10px] px-2 py-1' : 'text-[11px] px-3 py-1.5'} font-mono font-bold bg-zinc-950 border-r border-b border-white/10 text-zinc-400 tracking-tighter uppercase`}>
                    {isEquippable ? `${t('ui.lvl')} ${level}` : t('ui.locked')}
                </div>

                {isEquipped && (
                    <div className={`absolute top-0 right-0 ${isMobileDevice ? 'w-6 h-6' : 'w-8 h-8'} bg-zinc-950 border-l border-b border-white/10 flex items-center justify-center`}>
                        <div
                            className="w-2.5 h-2.5 md:w-3 md:h-3 rounded-full shadow-[0_0_10px_currentColor]"
                            style={{ backgroundColor: categoryColor.str, color: categoryColor.str }}
                        />
                    </div>
                )}
            </div>

            {/* Bottom Side (Stats) */}
            <div className={`flex-1 flex flex-col justify-between ${isMobileDevice ? 'p-3 min-w-0' : 'p-6 gap-4'}`}>
                <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-2">
                        <h3 className={`${isMobileDevice ? 'text-lg leading-tight' : 'text-xl'} font-bold uppercase tracking-tight truncate`}
                            style={{ color: !isEquippable ? 'rgba(161,161,170,0.6)' : (isEquipped ? 'white' : 'rgba(255,255,255,0.7)') }}>
                            {isEquippable ? t(weapon.displayName) : '???'}
                        </h3>
                    </div>

                    {isEquippable ? (
                        <div className={`flex flex-col gap-y-1.5 ${isMobileDevice ? 'text-[11px]' : 'text-[13px]'} font-mono`}>
                            <div className="flex justify-between items-center py-1 border-b border-white/5">
                                <span className="text-zinc-500 uppercase text-[10px] tracking-widest">{t('ui.damage')}</span>
                                <div className="flex items-center gap-2">
                                    <span className="text-yellow-500 font-bold">
                                        {Math.floor(weapon.damage + (weapon.damage * (level - 1) * 0.1))}
                                    </span>
                                    <span className="text-[10px] text-zinc-600 font-bold italic">
                                        +{Math.floor(weapon.damage * (level - 1) * 0.1)}
                                    </span>
                                </div>
                            </div>
                            <div className="flex justify-between items-center py-1 border-b border-white/5">
                                <span className="text-zinc-500 uppercase text-[10px] tracking-widest">{t('ui.range')}</span>
                                <span className="text-zinc-300 font-bold">{weapon.range > 0 ? `${weapon.range}m` : '-'}</span>
                            </div>
                            {weapon.radius && weapon.radius > 0 && (
                                <div className="flex justify-between items-center py-1 border-b border-white/5">
                                    <span className="text-zinc-500 uppercase text-[10px] tracking-widest">{t('ui.radius')}</span>
                                    <span className="text-zinc-300 font-bold">{weapon.radius}m</span>
                                </div>
                            )}
                            {weapon.magSize && weapon.magSize > 0 && (
                                <div className="flex justify-between items-center py-1 border-b border-white/5">
                                    <span className="text-zinc-500 uppercase text-[10px] tracking-widest">{t('ui.magazine')}</span>
                                    <span className="text-zinc-300 font-bold">{weapon.magSize}</span>
                                </div>
                            )}
                            {weapon.reloadTime && weapon.reloadTime > 0 && (
                                <div className="flex justify-between items-center py-1 border-b border-white/5">
                                    <span className="text-zinc-500 uppercase text-[10px] tracking-widest">{t('ui.reload')}</span>
                                    <span className="text-zinc-300 font-bold">{(weapon.reloadTime / 1000).toFixed(1)}s</span>
                                </div>
                            )}
                            {(() => {
                                const matchups = getWeaponBossMatchups(weapon.id);
                                if (matchups.effective.length === 0 && matchups.resisted.length === 0) return null;
                                return (
                                    <div className="flex flex-col gap-1.5 pt-2 mt-1 border-t border-white/10">
                                        {matchups.effective.map((m) => (
                                            <div key={`eff-${m.bossId}`} className="flex justify-between items-center gap-2">
                                                <span className="text-emerald-400/90 uppercase text-[9px] tracking-wider font-bold shrink-0">
                                                    {t('ui.effective_against')}
                                                </span>
                                                <span className="text-emerald-300 font-bold text-[10px] truncate text-right">
                                                    {t(m.labelKey)} <span className="text-emerald-400">({m.modifier})</span>
                                                </span>
                                            </div>
                                        ))}
                                        {matchups.resisted.map((m) => (
                                            <div key={`res-${m.bossId}`} className="flex justify-between items-center gap-2">
                                                <span className="text-red-400/90 uppercase text-[9px] tracking-wider font-bold shrink-0">
                                                    {t('ui.resisted_by')}
                                                </span>
                                                <span className="text-red-300 font-bold text-[10px] truncate text-right">
                                                    {t(m.labelKey)} <span className="text-red-400">({m.modifier})</span>
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                );
                            })()}
                        </div>
                    ) : (
                        <div className={`flex flex-col gap-y-1.5 ${isMobileDevice ? 'text-[11px]' : 'text-[13px]'} font-mono`}>
                            <div className="flex justify-between items-center py-1 border-b border-white/5">
                                <span className="text-zinc-600 uppercase text-[10px] tracking-widest">{t('ui.damage')}</span>
                                <span className="text-zinc-600 font-bold">???</span>
                            </div>
                            <div className="flex justify-between items-center py-1 border-b border-white/5">
                                <span className="text-zinc-600 uppercase text-[10px] tracking-widest">{t('ui.range')}</span>
                                <span className="text-zinc-600 font-bold">???</span>
                            </div>
                            <div className="flex justify-between items-center py-1 border-b border-white/5">
                                <span className="text-zinc-600 uppercase text-[10px] tracking-widest">{t('ui.magazine')}</span>
                                <span className="text-zinc-600 font-bold">???</span>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </TacticalCard>
    );
});

export default ScreenArmory;

