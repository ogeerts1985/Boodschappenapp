# Boodschappen (web-app)

Dezelfde boodschappen-app als de Android-versie, maar dan in de browser. Werkt op elke telefoon met Chrome (Android) of Safari (iPhone), en je kunt hem op je beginscherm zetten.

- **Voorraad scannen**: foto van koelkast, diepvries of voorraadkast; Claude of Gemini herkent de producten. Of scan een barcode (Chrome op Android), of typ de cijfers.
- **350 recepten zonder varkensvlees**, filteren op thema, tijd, favorieten en zoekwoord. De AI kan ook recepten bedenken met wat je in huis hebt.
- **Boodschappenlijst**: plan recepten in en tik op *Maak lijst*. Vaste boodschappen met één tik.
- **Naar Albert Heijn of Colruyt**: kopiëren, delen, winkel-app openen, en per product 🔍 (naam naar het klembord, zoekpagina of app openen).

## Op je telefoon zetten

1. Open https://ogeerts1985.github.io/boodschappenapp/ in Chrome.
2. Menu (⋮) → **Toevoegen aan startscherm** (of *App installeren*). Op een iPhone: Safari → Deel → *Zet op beginscherm*.
3. Vul bij **Instellingen** je Claude- of Gemini-sleutel in.

## Direct op je AH-lijst (via Home Assistant)

Albert Heijn heeft geen officiële koppeling. Met Home Assistant en de onofficiële integratie **HA Appie** zet de knop *Zet op mijn AH-lijst* je boodschappen rechtstreeks op de lijst in de AH-app. HA Appie zoekt bij een naam als "melk" zelf het AH-product. Let op: dit kan stoppen met werken als Albert Heijn iets verandert, en het valt mogelijk niet binnen hun voorwaarden.

1. **HA Appie installeren**: HACS → ⋮ → *Custom repositories* → `https://github.com/HazlittM/ha_appie`, type *Integration*. Installeer en herstart Home Assistant.
2. **Inloggen bij AH**: *Instellingen → Apparaten & diensten → Integratie toevoegen → HA Appie*, en volg de stappen in het venster. Dat moet op een computer: je kopieert een `login-exit?code=…`-adres uit de ontwikkelaarshulpmiddelen (F12 → Netwerk) van je browser en plakt het meteen in Home Assistant. De lijst heet daarna `todo.ha_appie_boodschappenlijst`.
3. **De web-app toestaan**: zet in `configuration.yaml` van Home Assistant en herstart:
   ```yaml
   http:
     cors_allowed_origins:
       - https://ogeerts1985.github.io
   ```
4. **Token maken**: in Home Assistant je profiel → *Beveiliging* → *Langdurige toegangstokens* → *Token aanmaken*. Kopieer hem.
5. **In de app**: *Instellingen* → *Direct op je AH-lijst*: vul het **https**-adres van Home Assistant in (bijvoorbeeld je Home Assistant Cloud-adres `https://…ui.nabu.casa`) en de token, en tik op *Verbinding testen*.

Home Assistant moet via **https** bereikbaar zijn; een `http://`-adres zoals `http://homeassistant.local:8123` blokkeert de browser vanaf een https-pagina. De token staat alleen in de browser op je telefoon en geeft toegang tot je Home Assistant: deel je telefoon of reservekopie niet zomaar (de reservekopie bevat geen token).

## Privacy

Alles (voorraad, lijst, sleutels) staat alleen in de browser op je telefoon. Foto's en vragen gaan rechtstreeks naar Claude of Gemini; barcodes naar Open Food Facts. Er is geen eigen server. Bij **Instellingen → Gegevens** maak je een reservekopie (zonder sleutels).

## Bestanden

| Bestand | Inhoud |
|---|---|
| `index.html`, `css/app.css` | Pagina en opmaak |
| `js/app.js` | Schermen: Voorraad, Scannen, Recepten, Lijst, Instellingen |
| `js/logic.js` | Ingrediënten, namen vergelijken, lijst samenstellen |
| `js/homeassistant.js` | AH-lijst via Home Assistant (HA Appie) |
| `js/ai.js` | Claude (officiële Anthropic-bibliotheek in `vendor/`) en Gemini, Open Food Facts |
| `js/recipes.js` | De 350 recepten (uit de Android-app) |
| `sw.js`, `manifest.webmanifest` | Offline werken en op het beginscherm zetten |

Er is geen bouwstap: de map is direct als website te publiceren (bijvoorbeeld met GitHub Pages).

## Testen

```bash
node --test test/*.test.mjs                 # tests
python3 -m http.server 8000                 # lokaal bekijken op http://localhost:8000
```

`vendor/anthropic.mjs` is `@anthropic-ai/sdk` 1.17.0, gebundeld met esbuild (licentie in `vendor/anthropic-LICENSE.txt`).
