# Backlog

## NPC
* Implementera planen.

## Modellvisaren
### Familj
* Lägg till möjligheten att animera mun/läppar samt ögon. På sådant vis kan vi skapa reaktioner för olika tillstånd (pratar, skriker/ropar, gråter, springer, dör, skjuten, frusen, drunknar etc.)

### Zombies
* Lägg till möjligheten att öppna munnen när de biter eller vrålar/när de gör ljud.

## Buggar
- Inga kända.

## Prestandaoptimeringar

Vi behöver undersöka och analysera koden i spelet för att utröna om vi har begränsningar av CPU/GPU/Minne pga animationer, modeller, texturer, ljud, grafik etc. Det viktigaste är förstås om vi kan förbättra upplevelsen med bättre prestanda, men det kan också vara värt att uppdatera tekniker etc. om vi kan uppnå bättre prestanda till en försumbar kostnad.

Allt utan att påverka utseende eller logik negativt. Vi kan t.t.o.m. passa på att utföra visuella förbättringar av saker och ting om det behövs och ger bättre prestanda. (Ex. med bumpmaps, normalmaps, partiklar, ljus etc.)

### Animationer
Vi har nu animationer för familjemedlemmar, vapen, zombies, bossar, djur etc. Undersök och kontrollera om optimera animationerna - med bibehållen kvalité - på något vis.

### FX
Finns det möjlighet att optimera grafik/effekter/partiklar etc. på något vis?

### Ljud
Finns optimeringar att göra?

### Vädersystem
SkySystem, WindSystem, WaterSystem, FogSystem etc., granska koden och se om vi kan tillämpa bättre tekniker etc.

### Allmänt
- ZeroGC?
- Minnesläckor?
- Statistik: 
- UI: Ska inte kosta någonting, typ. Har vi lyckats lösa det eller har vi orsakat fler problem? Kontrollerade HudState osv. och se om det finns utrymme för förbättringar. Viktigt att vi inte får React Re-renders.