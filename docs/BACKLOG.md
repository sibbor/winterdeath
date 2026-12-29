# Backlog

## Modellvisaren - Fas 1 ✅
- [x] Lade till kategorierna `POIs` och `Collectibles` i `ScreenModelViewer.tsx` med sektortabbar (standard Sektor 0) och sömlös pilnavigering över sektorer.

## 3D-förhandsvisningar i menyer - Fas 1 ✅
- [x] **ScreenArmory:** interaktiv 3D-modell per vapen (`WeaponPreview.tsx`).
- [x] **ScreenAdventureLog – Zombies & Bossar:** interaktiv 3D-modell per fiendetyp/boss (`EnemyPreview.tsx`) med mörk silhuett + `?` för oupptäckta.

## Buggar - Fas 2
### Kamera & cutscenes
- [ ] Vidare finjustering av spelarens sikte (ficklampa/laser) vid extrem kameravinkel om något kvarstår i gameplay.

### Sector1.js
- [ ] Testa/justera mjuk uttoning av utsidan/bergtak vid grottingången.

## POI – Fas 3
- [x] **Bergrummet (`MOUNTAIN_VAULT`):** Flerfacetterad bergvägg, kraftig betongportal med gul-svart varningslist & ventilationsgaller, två tydligt separata rostiga/flagnande ståldörrar med bultar i ytterkanten, gångjärn, låsrattar och pulserande röd varningslampa i skyddsbur.
- [x] **Grottingången (`CAVE_ENTRANCE`):** 3 ramar av träbalkar/gruvstöttor längs sidor & tak, järnbeslag, smalspårig räls, skulpterad bergvägg, stenbråte & pulserande gruvlykta.
- [x] **Sector 1 Grottsystemet:** Ny tydlig gul-svart generator med egen beacon-lampa, ombyggda industriella grottlampor (+9 korridorlampor), organiska klippblock, 5 reflekterande vattenpölar med plask & plaskljud, samt komplett rumsinteriör (akutsjukvård, hyllsystem, långbord/bänkar, förlegat radiobord).
- [x] **Lägerelden (`CAMPFIRE`):** Live eldflammor, rök, gnistor & fladdrande eldljus i både Modellvisaren och Adventure Log-previewn.
- [x] **Tågtunneln (`TRAIN_TUNNEL`):** Kullersten med bumpmap, valvkrans av kilstenar & kollapsad stenhög med collider som blockerar öppningen.
- [x] **SMU-gården (`SMU`):** Ombyggd efter referensbilder med faluröd locklistpanel, mossgrönt tak, två framåtskjutande flyglar, rombformade vinds-/takfönster, vit farstukvist med mörkgrön dubbeldörr, låg stenmur & stolplyktor.
- [x] **ICA Hjärtat (`GROCERY_STORE`):** Ombyggd efter referensbilder med vit tegelsockel, mörkgrå träpanel, lågt sadeltak, röd `"HJÄRTAT"`-skärm, vit `"ICA nära"`-boxskylt, glasade dubbeldörrar & skyltfönster, AC-enhet, `"Öppet alla dagar 7-21"`-hörnskylt, 3 reklamtavlor mot gymmet, flaggstänger & stenblock.
- [x] **Gym Gånghester (`GYM`):** Ombyggd efter Google Maps-referens med lång ljus tvåvåningskropp, silvergrått plåttak med takventiler, mörkare förhöjd östra torn-/tillbyggnadsdel, yttre ståltrappa på västra gaveln, entrétak & `"GÅNGHESTER GYM"`-skylt.
- [x] **Café 9:an (`CAFE`):** Ombyggd efter Google Maps-referens som U-formad gulputsad innergård med tegelröda sadeltak, vita takkupor/vindskivor, rödentrétak, gräsmatta/gångväg med rund rabatt och `"CAFÉ 9:an"`-skylt.
- [x] **Gånghester Pizzeria (`PIZZERIA`):** Ombyggd efter referensbilder med vit puts, tegelrött valmat tak, två skorstenar, blå markiser, `"GÅNGHESTER PIZZERIA"`-skylt, två plåtbalkonger, parabol och inhägnad uteservering med bord & röda vindskydd.
- [x] **Gånghesters Kyrka (`CHURCH`):** Ombyggd efter referensbilder med L-format rödbrunt tegelhus på betongsockel, mörkt skiffertak, koppargrön takryttare med spira, hög svart skorsten, vitt entréskärmtak och fristående träklockstapel med 8 sneda stöttor, klocka & spira.
- [x] **Borås Bildemontering AB (`DEALERSHIP`):** Ombyggd efter referensbilder som tvådelat industrikomplex med lägre vit kontors-/garageflygel (`"BORÅS BILDEMONTERING AB"`-skylt, garageportar & låst entré där Nathalie väntar) och större hall med blågrå plåtfasad, mörkt tak & lastkaj.
- [ ] Uppgradera övriga POI-modeller i `PoiGenerator.ts` / `PoiPreview.tsx` utifrån referensbilder (sektor för sektor).

