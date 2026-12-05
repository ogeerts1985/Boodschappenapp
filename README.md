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

## Privacy

Alles (voorraad, lijst, sleutels) staat alleen in de browser op je telefoon. Foto's en vragen gaan rechtstreeks naar Claude of Gemini; barcodes naar Open Food Facts. Er is geen eigen server. Bij **Instellingen → Gegevens** maak je een reservekopie (zonder sleutels).

## Bestanden

| Bestand | Inhoud |
|---|---|
| `index.html`, `css/app.css` | Pagina en opmaak |
| `js/app.js` | Schermen: Voorraad, Scannen, Recepten, Lijst, Instellingen |
| `js/logic.js` | Ingrediënten, namen vergelijken, lijst samenstellen |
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
