# Backlog

## Modellvisaren
### Familj
* Lägg till möjligheten att animera mun/läppar samt ögon. På sådant vis kan vi skapa reaktioner för olika tillstånd (pratar, skriker/ropar, gråter, springer, dör, skjuten, frusen, drunknar etc.)

### Zombies
* Lägg till möjligheten att öppna munnen när de biter eller vrålar/när de gör ljud.

## Buggar
- Inga kända.

## Prestandaoptimeringar

Vi behöver undersöka och analysera koden i spelet för att utröna om vi har begränsningar av CPU/GPU/Minne pga animationer, modeller, texturer, ljud, grafik etc. Det viktigaste är förstås om vi kan förbättra upplevelsen med bättre prestanda, men det kan också vara värt att uppdatera tekniker etc. om vi kan uppnå bättre prestanda till en försumbar kostnad.

### Animationer
Vi har nu animationer för familjemedlemmar, vapen, zombies, bossar, djur etc. Undersök och kontrollera om optimera animationerna - med bibehållen kvalité - på något vis.

### VFX

### Ljud
Finns optimeringar att göra?

### Allmänt
- ZeroGC?
- Minnesläckor?
- React re-renders?