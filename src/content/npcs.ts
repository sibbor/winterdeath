import {
    NpcBehavior,
    NpcQuestType,
    NpcRole,
    SectorNpcConfig,
    UpgradeStationType
} from '../types/NpcTypes';
import { WeaponID } from '../entities/player/CombatTypes';

/**
 * Authoritative Sector-by-Sector NPC, Upgrade Station & Locked Special Weapon definitions.
 * Coordinates are matched against Sector0..Sector3 maps & POIs.
 */
export const SECTOR_NPC_CONFIGS: Record<number, SectorNpcConfig> = {
    // =========================================================================
    // SEKTOR 0 — GÅNGHESTER
    // =========================================================================
    0: {
        sectorIndex: 0,
        stations: [
            {
                // Train Station corrugated workshop shed (PoiType.TRAIN_WORKSHOP at Train Yard)
                id: 's0_train_workbench',
                type: UpgradeStationType.WEAPONS,
                x: 172,
                z: 392,
                radius: 4.5,
                label: { sv: 'TÅGSTATIONENS ARBETSBÄNK', en: 'TRAIN STATION WORKBENCH' }
            }
        ],
        specialWeapon: {
            // Hidden by crashed workshop van near the woods behind SMU
            id: 's0_weapon_flamethrower',
            weaponId: WeaponID.FLAMETHROWER,
            x: 122,
            z: 86,
            clueLabel: { sv: 'BRÄNNAREN BAKOM SMU', en: 'FLAMETHROWER BEHIND SMU' }
        },
        npcs: [
            {
                id: 's0_doctor_ica',
                name: { sv: 'Skolsyster Karin', en: 'School Nurse Karin' },
                role: NpcRole.DOCTOR,
                behavior: NpcBehavior.HIDING,
                x: 170,
                z: 324,
                rotY: 1.2,
                gender: 'female',
                ageGroup: 'adult',
                jacketColor: 0xdbe4ee,
                hp: 90,
                stationService: UpgradeStationType.SKILLS,
                greeting: {
                    sv: 'Schh! Kom in bakom containern... Jag är skolsyster på Gånghesterskolan och hann få med mig akutväskan innan allt rasade. Behöver du vård eller förstärkning?',
                    en: 'Shh! Get behind the container... I\'m the school nurse from Gånghesterskolan and grabbed the emergency kit before everything collapsed. Need treatment or field stims?'
                },
                activeQuestGreeting: {
                    sv: 'Har du hittat något färskt kött eller fisk? Jag har inte ätit på tre dygn och händerna skakar...',
                    en: 'Did you find any fresh meat or fish? I haven\'t eaten in three days and my hands are shaking...'
                },
                turnInGreeting: {
                    sv: 'Äntligen riktig mat! Ta det här skrotet och mina anteckningar — du räddade mitt liv.',
                    en: 'Real food at last! Take this scrap and my field notes — you just saved my life.'
                },
                completedGreeting: {
                    sv: 'Tack igen. Säg till när som helst om du behöver vård eller träning.',
                    en: 'Thank you again. Let me know anytime if you need medical care or training.'
                },
                quest: {
                    id: 's0_quest_food',
                    type: NpcQuestType.QUEST_FOOD,
                    title: { sv: 'Mat till skolsystern', en: 'Food for the School Nurse' },
                    description: {
                        sv: 'Jaga ett djur eller fiska och ge 1 matration till Skolsyster Karin bakom ICA.',
                        en: 'Hunt wildlife or fish and bring 1 food ration to School Nurse Karin behind ICA.'
                    },
                    requiredFood: 1,
                    rewardScrap: 120,
                    rewardSp: 1,
                    rewardXp: 350
                },
                choices: [
                    {
                        id: 's0_doc_skills',
                        label: { sv: 'Jag behöver vård (Uppgradera Skills)', en: 'I need treatment (Upgrade Skills)' },
                        reply: {
                            sv: 'Sitt stilla ett ögonblick — jag kollar dina reflexer och förstärker din uthållighet.',
                            en: 'Hold still a moment — let me patch you up and boost your endurance.'
                        },
                        action: 'OPEN_SKILLS'
                    },
                    {
                        id: 's0_doc_quest',
                        label: { sv: 'Hur klarar du dig här ute?', en: 'How are you holding up out here?' },
                        reply: {
                            sv: 'Kylan är värst. Om du lyckas jaga ett rådjur eller dra upp en fisk i sjön betalar jag bra för mat.',
                            en: 'The cold is the worst part. If you manage to hunt a deer or catch a fish in the lake, I\'ll pay well for food.'
                        },
                        action: 'ACCEPT_QUEST'
                    },
                    {
                        id: 's0_doc_family',
                        label: { sv: 'Har du sett en kvinna med tre barn?', en: 'Have you seen a woman with three kids?' },
                        reply: {
                            sv: 'Folk sprang i panik mot kyrkan och SMU-gården i natt... Jag vågade aldrig titta fram. Kolla spåren i snön.',
                            en: 'People fled in panic toward the church and SMU yard last night... I didn\'t dare look out. Follow the tracks in the snow.'
                        }
                    },
                    {
                        id: 's0_doc_workbench',
                        label: { sv: 'Vet du var man kan meka med vapen?', en: 'Know anywhere to upgrade weapons?' },
                        reply: {
                            sv: 'Tågstationens plåtskjul nere vid spåret har en hel arbetsbänk med verktyg. Lysrören blinkade fortfarande nyss.',
                            en: 'The corrugated shed down by the train station has a full tool bench. The fluorescent lights were still flickering.'
                        },
                        action: 'REVEAL_TIP',
                        waypoint: {
                            id: 'wp_s0_workbench',
                            x: 172,
                            z: 392,
                            label: { sv: 'Tågstationens arbetsbänk', en: 'Train Station Workbench' },
                            color: 'gold'
                        }
                    }
                ],
                barks: [
                    { sv: 'Håll dig låg... de hör allt.', en: 'Stay low... they hear everything.' }
                ]
            },
            {
                id: 's0_mechanic_gulf',
                name: { sv: 'Benny (Gulf-mekaniker)', en: 'Benny (Gulf Mechanic)' },
                role: NpcRole.MECHANIC,
                behavior: NpcBehavior.HIDING,
                x: 178,
                z: 148,
                rotY: -0.6,
                gender: 'male',
                ageGroup: 'adult',
                jacketColor: 0x2a3b52,
                hp: 100,
                greeting: {
                    sv: 'Stanna där! Rör du en muskel så... vänta, du är inte smittad. Du ser ut som Robert. Vad vill du?',
                    en: 'Stop right there! Move an inch and I\'ll... wait, you\'re not infected. You look like Robert. What do you want?'
                },
                choices: [
                    {
                        id: 's0_mech_weapon',
                        label: { sv: 'Har du sett något tungt vapen i byn?', en: 'Seen any heavy weapons in the village?' },
                        reply: {
                            sv: 'Kallar du mig tokig om jag säger att en kille byggde en eldkastare av gasoltuber i verkstadsbilen? Bilen körde av vid skogsbrynet bakom SMU-gården. Den ligger kvar där.',
                            en: 'Call me crazy, but a guy welded a flamethrower from propane tanks in his van. Crashed by the treeline behind the SMU yard. It\'s still sitting there.'
                        },
                        action: 'REVEAL_WEAPON_CLUE',
                        waypoint: {
                            id: 'wp_s0_flamethrower',
                            x: 122,
                            z: 86,
                            label: { sv: 'Eldkastare (bakom SMU)', en: 'Flamethrower (behind SMU)' },
                            color: 'purple'
                        }
                    },
                    {
                        id: 's0_mech_happened',
                        label: { sv: 'Vad var det som hände i Gånghester?', en: 'What happened here in Gånghester?' },
                        reply: {
                            sv: 'Först slocknade mobilnätet. Sen kom skriken från centrum. Grannar som började bita varandra... Lita inte på någon.',
                            en: 'First the cell towers died. Then the screaming started downtown. Neighbors biting each other... Don\'t trust anyone.'
                        }
                    },
                    {
                        id: 's0_mech_plans',
                        label: { sv: 'Vilka planer har du?', en: 'What are your plans?' },
                        reply: {
                            sv: 'Bara överleva natten. Om jag kan fixa en generator kanske jag drar mot Borås i gryningen.',
                            en: 'Just survive the night. If I can patch a generator I might head toward Borås at dawn.'
                        }
                    }
                ],
                barks: [
                    { sv: 'Håll händerna där jag ser dem!', en: 'Keep your hands where I can see them!' }
                ]
            },
            {
                id: 's0_fleeing_parent',
                name: { sv: 'Panikslagen förälder', en: 'Panicked Parent' },
                role: NpcRole.FLEEING_FAMILY,
                behavior: NpcBehavior.CHASED,
                x: 226,
                z: 264,
                rotY: 0.9,
                gender: 'female',
                ageGroup: 'adult',
                jacketColor: 0x7c2d32,
                hp: 75,
                scriptTriggerRadius: 28,
                greeting: {
                    sv: 'HJÄLP OSS! De kom ut ur pizzerian — tack gode gud att du sköt dem! Vi hade aldrig hunnit undan!',
                    en: 'HELP US! They poured out of the pizzeria — thank god you shot them! We never would have made it!'
                },
                completedGreeting: {
                    sv: 'Vi gömmer oss tills det lugnat sig. Tack för att du räddade oss!',
                    en: 'We\'re hiding until it calms down. Thank you for saving us!'
                },
                quest: {
                    id: 's0_quest_rescue',
                    type: NpcQuestType.QUEST_RESCUE,
                    title: { sv: 'Rädda familjen vid pizzerian', en: 'Save the Family at the Pizzeria' },
                    description: {
                        sv: 'Stoppa zombierna som jagar familjen från pizzerian innan de hinner ikapp.',
                        en: 'Stop the zombies chasing the family from the pizzeria before they catch up.'
                    },
                    rewardScrap: 150,
                    rewardSp: 1,
                    rewardXp: 400
                },
                choices: [
                    {
                        id: 's0_fam_ok',
                        label: { sv: 'Är ni oskadda? Håll er borta från huvudgatan!', en: 'Are you hurt? Stay off the main street!' },
                        reply: {
                            sv: 'Vi klarar oss nu... Ta det här vi hittade i bilen. Må Gud hjälpa dig att hitta dina egna.',
                            en: 'We\'ll make it now... Take what we found in the car. God help you find your own family.'
                        },
                        action: 'TURN_IN_QUEST'
                    },
                    {
                        id: 's0_fam_seen',
                        label: { sv: 'Såg ni vart resten av byborna tog vägen?', en: 'Did you see where the other villagers went?' },
                        reply: {
                            sv: 'Flera bilar körde österut mot skogen och gamla tågspåret. Det lät som skottlossning därifrån.',
                            en: 'Several cars drove east toward the woods and old train tracks. Sounded like gunfire out there.'
                        }
                    }
                ],
                barks: [
                    { sv: 'HJÄLP! NÅGON HJÄLP OSS!', en: 'HELP! SOMEBODY HELP US!' },
                    { sv: 'SPRING! TITTA INTE BAKÅT!', en: 'RUN! DON\'T LOOK BACK!' }
                ]
            },
            {
                id: 's0_fleeing_child',
                name: { sv: 'Rädd pojke', en: 'Frightened Boy' },
                role: NpcRole.FLEEING_FAMILY,
                behavior: NpcBehavior.CHASED,
                x: 228,
                z: 266,
                rotY: 0.9,
                gender: 'male',
                ageGroup: 'child',
                jacketColor: 0x2f5a7a,
                scale: 0.56,
                hp: 55,
                scriptTriggerRadius: 28,
                greeting: {
                    sv: 'Mamma sa att monstren inte finns på riktigt... varför jagar de oss?!',
                    en: 'Mom said monsters aren\'t real... why are they chasing us?!'
                },
                choices: [
                    {
                        id: 's0_kid_calm',
                        label: { sv: 'Håll dig tätt intill din mamma, jag tar hand om dem.', en: 'Stay close to your mom, I\'ll handle them.' },
                        reply: {
                            sv: 'Okej... du har en cool ficklampa. Var försiktig!',
                            en: 'Okay... you have a cool flashlight. Be careful!'
                        },
                        action: 'CLOSE'
                    }
                ],
                barks: [
                    { sv: 'MAMMA! DE KOMMER!', en: 'MOM! THEY\'RE COMING!' }
                ]
            },
            {
                id: 's0_friendly_dog',
                name: { sv: 'Bortsprungen hund', en: 'Stray Dog' },
                role: NpcRole.DOG,
                behavior: NpcBehavior.HIDING,
                isDog: true,
                x: 146,
                z: 222,
                rotY: 0.4,
                gender: 'male',
                ageGroup: 'adult',
                jacketColor: 0x6b4c35,
                hp: 65,
                greeting: {
                    sv: '*Viftar försiktigt på svansen och gnyr lågt mot dig*',
                    en: '*Wags its tail cautiously and whimpers softly at you*'
                },
                choices: [
                    {
                        id: 's0_dog_pet',
                        label: { sv: 'Klappa hunden', en: 'Pet the dog' },
                        reply: { sv: 'Duktig vovve!', en: 'Good boy!' },
                        action: 'PET_DOG'
                    },
                    {
                        id: 's0_dog_follow',
                        label: { sv: 'Be hunden följa med', en: 'Call dog to follow' },
                        reply: { sv: 'Kom hit!', en: 'Come here!' },
                        action: 'FOLLOW_PLAYER'
                    }
                ],
                barks: [
                    { sv: '*Voff!*', en: '*Woof!*' }
                ]
            }
        ]
    },

    // =========================================================================
    // SEKTOR 1 — SKOGEN, TÅGRÄLSEN & BERGRUMMET
    // =========================================================================
    1: {
        sectorIndex: 1,
        stations: [
            {
                // Military workbench in bunker/cave depot — lamp only lights when generator runs!
                id: 's1_military_workbench',
                type: UpgradeStationType.WEAPONS,
                x: 82,
                z: -62,
                radius: 4.0,
                label: { sv: 'MILITÄR ARBETSBÄNK', en: 'MILITARY WORKBENCH' },
                requiresGeneratorLight: true
            },
            {
                // Medical crates spilled south of the overturned train in PoiType.TRAIN_TUNNEL (165, -55 -> crates at 151, -55)
                id: 's1_train_med_crates',
                type: UpgradeStationType.SKILLS,
                x: 151,
                z: -55,
                radius: 5.5,
                label: { sv: 'TÅGETS SJUKVÅRDSLÅDOR', en: 'TRAIN MEDICAL CRATES' }
            }
        ],
        specialWeapon: {
            // Hidden by powerline transformer deep in the woods
            id: 's1_weapon_arc_cannon',
            weaponId: WeaponID.ARC_CANNON,
            x: -66,
            z: 34,
            clueLabel: { sv: 'TRANSFORMATORN I SKOGEN', en: 'FOREST TRANSFORMER STASH' }
        },
        npcs: [
            {
                id: 's1_rail_worker',
                name: { sv: 'Tomas (Banarbetare)', en: 'Tomas (Rail Worker)' },
                role: NpcRole.RAIL_WORKER,
                behavior: NpcBehavior.CHASED,
                x: 16,
                z: -24,
                rotY: -1.4,
                gender: 'male',
                ageGroup: 'adult',
                jacketColor: 0xb86b1a,
                hp: 85,
                scriptTriggerRadius: 26,
                greeting: {
                    sv: 'Puh... de där snabba jäklarna sprang rakt längs rälsen! Tack, grabben. Du har bra sikte.',
                    en: 'Phew... those fast bastards sprinted right down the tracks! Thanks, pal. Good aim.'
                },
                completedGreeting: {
                    sv: 'Håll koll på generatorn inne vid bergrummet — utan ström ser du knappt arbetsbänken.',
                    en: 'Watch the generator by the bunker — without power you can barely see the workbench.'
                },
                quest: {
                    id: 's1_quest_rescue',
                    type: NpcQuestType.QUEST_RESCUE,
                    title: { sv: 'Rädda banarbetaren', en: 'Rescue the Rail Worker' },
                    description: {
                        sv: 'Döda zombierna som jagar banarbetaren längs tågrälsen.',
                        en: 'Kill the zombies chasing the rail worker along the tracks.'
                    },
                    rewardScrap: 140,
                    rewardSp: 1,
                    rewardXp: 380,
                    rewardWaypoint: {
                        id: 'wp_s1_arc_cannon',
                        x: -66,
                        z: 34,
                        label: { sv: 'Ljusbågsvapen (Kraftledningen)', en: 'Arc Cannon (Powerline)' },
                        color: 'purple'
                    }
                },
                choices: [
                    {
                        id: 's1_rw_weapon',
                        label: { sv: 'Har du sett någon militär utrustning längs spåret?', en: 'Seen any military gear along the tracks?' },
                        reply: {
                            sv: 'Strömmen slog ut vid kraftledningsstolparna i väst. En statlig skåpbil kraschade där med någon elektrisk prototyp — gnistorna lyste upp hela skogen!',
                            en: 'Power went out by the western pylons. A government van crashed there with some electric prototype — sparks lit up the whole forest!'
                        },
                        action: 'REVEAL_WEAPON_CLUE',
                        waypoint: {
                            id: 'wp_s1_arc_cannon',
                            x: -66,
                            z: 34,
                            label: { sv: 'Kraftledningens prototyp', en: 'Powerline Prototype' },
                            color: 'purple'
                        }
                    },
                    {
                        id: 's1_rw_train',
                        label: { sv: 'Vad hände med tåget i tunneln?', en: 'What happened to the train in the tunnel?' },
                        reply: {
                            sv: 'Det spårade ur när berget rasade. Sjukvårdslådorna flög ut söder om loket — där finns gott om medicin och stimulanter kvar.',
                            en: 'Derailed when the rockslide hit. Medical crates spilled out south of the engine — plenty of meds and stims still intact.'
                        },
                        action: 'REVEAL_TIP',
                        waypoint: {
                            id: 'wp_s1_train_crates',
                            x: 151,
                            z: -55,
                            label: { sv: 'Välta tågets sjukvårdslådor', en: 'Train Medical Crates' },
                            color: 'gold'
                        }
                    },
                    {
                        id: 's1_rw_turnin',
                        label: { sv: 'Skönt att du klarade dig.', en: 'Glad you made it.' },
                        reply: {
                            sv: 'Ta det här som tack. Och akta dig för grottan i nordost — något stort rör sig där inne.',
                            en: 'Take this as thanks. And watch out for the cave to the northeast — something huge is moving in there.'
                        },
                        action: 'TURN_IN_QUEST'
                    }
                ],
                barks: [
                    { sv: 'HJÄLP! DE ÄR SNABBA!', en: 'HELP! THEY\'RE FAST!' },
                    { sv: 'BORT FRÅN MIG!', en: 'GET OFF ME!' }
                ]
            }
        ]
    },

    // =========================================================================
    // SEKTOR 2 — GÅRDARNA & ÄGGFARMEN
    // =========================================================================
    2: {
        sectorIndex: 2,
        stations: [
            {
                // Farmer's tool bench beside the Old Barn (318, -136)
                id: 's2_farmer_workbench',
                type: UpgradeStationType.WEAPONS,
                x: 324,
                z: -120,
                radius: 4.5,
                label: { sv: 'BONDENS VERKSTADSBÄNK', en: 'FARMER\'S WORKBENCH' },
                spawnWorkbenchVisual: true
            },
            {
                // Egg Farm chicken coop emergency supply cache (Skills)
                id: 's2_coop_skills',
                type: UpgradeStationType.SKILLS,
                x: 286,
                z: -164,
                radius: 4.5,
                label: { sv: 'HÖNSHUSETS NÖDFÖRRÅD', en: 'CHICKEN COOP STASH' }
            }
        ],
        specialWeapon: {
            // Hidden by crashed military truck against stone wall at edge of fields
            id: 's2_weapon_minigun',
            weaponId: WeaponID.MINIGUN,
            x: -74,
            z: -58,
            clueLabel: { sv: 'MILITÄRBILEN VID STENMUREN', en: 'MILITARY TRUCK BY STONE WALL' }
        },
        npcs: [
            {
                id: 's2_paranoid_farmer',
                name: { sv: 'Gunnar (Gårdsägare)', en: 'Gunnar (Farmer)' },
                role: NpcRole.FARMER,
                behavior: NpcBehavior.HIDING,
                x: 320,
                z: -118,
                rotY: 2.2,
                gender: 'male',
                ageGroup: 'elderly',
                jacketColor: 0x3b4d34,
                hp: 95,
                greeting: {
                    sv: 'Vad gör du på min mark?! Alla försöker stjäla mina djur och mitt bränsle... Vänta. Du kommer inte från kommunen, va?',
                    en: 'What are you doing on my land?! Everyone\'s trying to steal my livestock and fuel... Wait. You\'re not from the municipality, are you?'
                },
                activeQuestGreeting: {
                    sv: 'Jag litar inte på tomma ord. Kom tillbaka med färskt vilt eller höns så snackar vi.',
                    en: 'I don\'t trust empty words. Come back with fresh game or chicken and we\'ll talk.'
                },
                turnInGreeting: {
                    sv: 'Hmph... Du håller ord i alla fall. Då ska jag berätta var militärens tunga pjäs ligger.',
                    en: 'Hmph... You keep your word at least. Then I\'ll tell you where the military\'s heavy piece is.'
                },
                completedGreeting: {
                    sv: 'Använd min verkstadsbänk vid ladan om du behöver. Och håll de döda borta från åkrarna.',
                    en: 'Use my workbench by the barn if you need to. And keep the dead off my fields.'
                },
                quest: {
                    id: 's2_quest_food',
                    type: NpcQuestType.QUEST_FOOD,
                    title: { sv: 'Mat till den misstänksamme bonden', en: 'Food for the Suspicious Farmer' },
                    description: {
                        sv: 'Hämta 2 matrationer (jakt/höns/fiske) till Gunnar vid gården.',
                        en: 'Bring 2 food rations (hunting/chickens/fishing) to Gunnar at the farm.'
                    },
                    requiredFood: 2,
                    rewardScrap: 180,
                    rewardSp: 1,
                    rewardXp: 450,
                    rewardWaypoint: {
                        id: 'wp_s2_minigun',
                        x: -74,
                        z: -58,
                        label: { sv: 'Minigun (Krockad militärbil)', en: 'Minigun (Crashed Military Truck)' },
                        color: 'purple'
                    }
                },
                choices: [
                    {
                        id: 's2_farm_quest',
                        label: { sv: 'Jag vill inte stjäla något. Behöver du hjälp?', en: 'I\'m not here to steal. Need any help?' },
                        reply: {
                            sv: 'Rävarna och de smittade har skrämt bort allt. Skaffar du fram lite färskt kött till mig så delar jag med mig av vad jag såg i natt.',
                            en: 'The infected scared everything off. Bring me some fresh meat and I\'ll tell you what I saw last night.'
                        },
                        action: 'ACCEPT_QUEST'
                    },
                    {
                        id: 's2_farm_weapon',
                        label: { sv: 'Vad var det du såg i natt?', en: 'What did you see last night?' },
                        reply: {
                            sv: 'En militärjeep brakade rakt in i gamla stenmuren i nordväst. En roterande kulspruta ramlade av flaket... men jag vågar inte gå dit.',
                            en: 'A military truck slammed right into the old stone wall northwest. A rotary gun tumbled off the bed... I\'m not going near it.'
                        },
                        action: 'REVEAL_WEAPON_CLUE',
                        waypoint: {
                            id: 'wp_s2_minigun',
                            x: -74,
                            z: -58,
                            label: { sv: 'Militärbilen vid stenmuren', en: 'Military Truck at Stone Wall' },
                            color: 'purple'
                        }
                    },
                    {
                        id: 's2_farm_coop',
                        label: { sv: 'Finns det sjukvårdsmaterial här omkring?', en: 'Any medical supplies around here?' },
                        reply: {
                            sv: 'Kommunen gömde nödlådor i hönshuset borta vid äggfarmen i nordost. Leta bland hönorna.',
                            en: 'The municipality stashed emergency crates in the chicken coop over at the egg farm northeast. Look among the hens.'
                        },
                        action: 'REVEAL_TIP',
                        waypoint: {
                            id: 'wp_s2_coop',
                            x: 286,
                            z: -164,
                            label: { sv: 'Äggfarmens hönshus', en: 'Egg Farm Chicken Coop' },
                            color: 'gold'
                        }
                    }
                ],
                barks: [
                    { sv: 'Bort från min åker!', en: 'Get off my field!' }
                ]
            },
            {
                id: 's2_farm_dog',
                name: { sv: 'Gårdshund', en: 'Farm Dog' },
                role: NpcRole.DOG,
                behavior: NpcBehavior.HIDING,
                isDog: true,
                x: 316,
                z: -116,
                rotY: -0.8,
                gender: 'male',
                ageGroup: 'adult',
                jacketColor: 0x5c3d28,
                hp: 65,
                greeting: {
                    sv: '*Nosar nyfiket på dina kängor och viftar på svansen*',
                    en: '*Sniffs your boots curiously and wags its tail*'
                },
                choices: [
                    {
                        id: 's2_dog_pet',
                        label: { sv: 'Klappa hunden', en: 'Pet the dog' },
                        reply: { sv: 'Mysigt...', en: 'Cozy...' },
                        action: 'PET_DOG'
                    },
                    {
                        id: 's2_dog_follow',
                        label: { sv: 'Be hunden följa med', en: 'Call dog to follow' },
                        reply: { sv: 'Kom hit!', en: 'Come here!' },
                        action: 'FOLLOW_PLAYER'
                    }
                ],
                barks: [
                    { sv: '*Voff!*', en: '*Woof!*' }
                ]
            }
        ]
    },

    // =========================================================================
    // SEKTOR 3 — BILSKROTEN (BORÅS BILDEMONTERING)
    // =========================================================================
    3: {
        sectorIndex: 3,
        stations: [
            {
                // Byscha beside the Magnetic Scrap Crane (PoiType.SCRAP_CRANE)
                id: 's3_crane_workbench',
                type: UpgradeStationType.WEAPONS,
                x: 34,
                z: -16,
                radius: 4.5,
                label: { sv: 'KRANBYSCHANS ARBETSBÄNK', en: 'CRANE SHED WORKBENCH' }
            }
        ],
        specialWeapon: {
            // Hidden by cryo/AC service container beyond the magnetic crane
            id: 's3_weapon_cryo_cannon',
            weaponId: WeaponID.CRYO_CANNON,
            x: 68,
            z: -54,
            clueLabel: { sv: 'KYLCONTAINERN BORTOM KRANEN', en: 'CRYO CONTAINER PAST CRANE' }
        },
        npcs: [
            {
                id: 's3_wounded_worker',
                name: { sv: 'Micke (Skrotarbetare)', en: 'Micke (Scrapyard Worker)' },
                role: NpcRole.SCRAPYARD_WORKER,
                behavior: NpcBehavior.INJURED,
                x: 8,
                z: 46,
                rotY: -0.4,
                gender: 'male',
                ageGroup: 'adult',
                jacketColor: 0x4b5563,
                hp: 70,
                greeting: {
                    sv: 'Agh... benet... bilarna brinner och jag kommer inte härifrån! Det ligger ett förbandskit borta vid skrotpressen — snälla, hämta det åt mig!',
                    en: 'Agh... my leg... the cars are burning and I can\'t move! There\'s a medkit over by the crusher — please, grab it for me!'
                },
                activeQuestGreeting: {
                    sv: 'Förbandskitet ligger markerat... skynda dig innan röken eller zombierna tar mig!',
                    en: 'The medkit is marked... hurry before the smoke or the zombies get me!'
                },
                turnInGreeting: {
                    sv: 'Åh, det bränner... men blödningen stannar! Lyssna — bortom magnetkranen finns en kylservice-container med en flytande kväve-kanon. Ta den!',
                    en: 'Ah, stings... but the bleeding is stopping! Listen — past the magnetic crane is an AC service container with a liquid-nitrogen cannon. Take it!'
                },
                completedGreeting: {
                    sv: 'Tack kompis. Använd verktygen i byschan vid kranen om du vill trimma vapnen.',
                    en: 'Thanks buddy. Use the tools in the crane shed if you want to tune your weapons.'
                },
                quest: {
                    id: 's3_quest_medkit',
                    type: NpcQuestType.QUEST_MEDKIT,
                    title: { sv: 'Hämta medkit till Micke', en: 'Fetch Medkit for Micke' },
                    description: {
                        sv: 'Hämta förbandskitet på bilskroten och återvänd till Micke vid de brinnande bilarna.',
                        en: 'Retrieve the medkit in the scrapyard and return to Micke by the burning cars.'
                    },
                    targetX: -18,
                    targetZ: 14,
                    rewardScrap: 200,
                    rewardSp: 1,
                    rewardXp: 500,
                    rewardWaypoint: {
                        id: 'wp_s3_cryo_cannon',
                        x: 68,
                        z: -54,
                        label: { sv: 'Cryo Cannon (Kylcontainern)', en: 'Cryo Cannon (Cryo Container)' },
                        color: 'purple'
                    }
                },
                choices: [
                    {
                        id: 's3_wk_quest',
                        label: { sv: 'Jag hämtar förbandskitet — håll ut!', en: 'I\'ll get the medkit — hang in there!' },
                        reply: {
                            sv: 'Tack... du hittar det bland vraken nordväst härifrån. Se upp för skrotkrossaren.',
                            en: 'Thanks... you\'ll find it among the wrecks northwest of here. Watch out for the crusher.'
                        },
                        action: 'ACCEPT_QUEST'
                    },
                    {
                        id: 's3_wk_weapon',
                        label: { sv: 'Finns det något vapen här som biter på bossen?', en: 'Any weapon here that can hurt the boss?' },
                        reply: {
                            sv: 'Kylteknikerna lämnade en trycksatt kväve-kanon i containern bortom den stora magnetkranen. Den fryser allt till is.',
                            en: 'The cooling techs left a pressurized nitrogen cannon in the container past the big magnetic crane. Freezes anything solid.'
                        },
                        action: 'REVEAL_WEAPON_CLUE',
                        waypoint: {
                            id: 'wp_s3_cryo_cannon',
                            x: 68,
                            z: -54,
                            label: { sv: 'Kylcontainern (Cryo Cannon)', en: 'Cryo Container (Cryo Cannon)' },
                            color: 'purple'
                        }
                    },
                    {
                        id: 's3_wk_turnin',
                        label: { sv: 'Här är förbandskitet — låt mig lägga om benet.', en: 'Here\'s the medkit — let me wrap your leg.' },
                        reply: {
                            sv: 'Du räddade mitt liv! Ta skrotet och se till att plocka upp kväve-kanonen bortom kranen.',
                            en: 'You saved my life! Take the scrap and make sure to grab that nitrogen cannon past the crane.'
                        },
                        action: 'TURN_IN_QUEST'
                    }
                ],
                barks: [
                    { sv: 'Snälla... någon... mitt ben!', en: 'Please... somebody... my leg!' }
                ]
            },
            {
                id: 's3_paramedic_ambulance',
                name: { sv: 'Sara (Ambulanssjukvårdare)', en: 'Sara (Paramedic)' },
                role: NpcRole.PARAMEDIC,
                behavior: NpcBehavior.HIDING,
                x: -36,
                z: -24,
                rotY: 0.7,
                gender: 'female',
                ageGroup: 'adult',
                jacketColor: 0xd4e21b,
                hp: 95,
                stationService: UpgradeStationType.SKILLS,
                greeting: {
                    sv: 'Ambulansen fick punktering rakt inne på skroten... Jag har fortfarande adrenalin och utrustning kvar om du behöver vård.',
                    en: 'The ambulance blew a tire right inside the scrapyard... I still have adrenaline and gear left if you need care.'
                },
                choices: [
                    {
                        id: 's3_med_skills',
                        label: { sv: 'Jag behöver vård (Uppgradera Skills)', en: 'I need care (Upgrade Skills)' },
                        reply: {
                            sv: 'Kom hit till ambulansen så går vi igenom dina värden.',
                            en: 'Step over by the ambulance and let\'s boost you up.'
                        },
                        action: 'OPEN_SKILLS'
                    },
                    {
                        id: 's3_med_crane',
                        label: { sv: 'Vet du var verkstaden ligger?', en: 'Know where the workshop is?' },
                        reply: {
                            sv: 'Bredvid den stora blå magnetkranen finns en liten arbetsbyscha. Arbetslampan lyser där inne.',
                            en: 'Right beside the big blue magnetic crane is a small work shed. The work lamp is still on inside.'
                        },
                        action: 'REVEAL_TIP',
                        waypoint: {
                            id: 'wp_s3_crane_bench',
                            x: 34,
                            z: -16,
                            label: { sv: 'Kranbyschans arbetsbänk', en: 'Crane Shed Workbench' },
                            color: 'gold'
                        }
                    }
                ],
                barks: [
                    { sv: 'Här borta vid ambulansen!', en: 'Over here by the ambulance!' }
                ]
            }
        ]
    }
};
