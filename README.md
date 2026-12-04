# Timeboxing

En frittstående nettapp (PWA) for daglig timeboxing på iPad med Apple Pencil. Den har ingen konto og ingen server, og alt lagres lokalt på iPaden.

## Legg appen på hjemskjermen

1. Åpne https://ole-s-berg.github.io/timeboxing/ i **Safari** på iPaden (ikke Chrome).
2. Trykk **Del**-knappen (firkanten med pil opp).
3. Velg **Legg til på Hjem-skjerm**, og trykk **Legg til**.
4. Åpne appen fra hjemskjermen én gang mens du har nett. Etter det virker den uten nett.

## Sikkerhetskopi

Alt ligger bare på iPaden. Nederst i appen finner du «Eksporter alt», som lagrer én JSON-fil med alle dagene (håndskrift inkludert). Legg den i Filer eller iCloud Drive. «Importer» slår fila sammen med det som finnes, og beholder den nyeste versjonen av hver dag og hvert felt.

Sletter du appen fra hjemskjermen, sletter iPadOS også dataene. Eksporter først.

## Filer

- `index.html`, `styles.css`, `app.js`: selve appen, uten rammeverk og byggesteg.
- `manifest.webmanifest`, `icons/`: det som trengs for hjemskjermen.
- `sw.js`: service worker som lagrer filene for bruk uten nett. **Øk `VERSION` i `sw.js` og `APP_VERSION` i `app.js` til samme tall hver gang en fil endres**, ellers får iPaden ikke den nye versjonen. Versjonsnummeret vises nederst i appen.
- `fonts/caveat-600.woff2`: fonten Caveat (SIL Open Font License), lagt lokalt for bruk uten nett.
- `referanse_index.html`: prototypen appen er bygget fra.

## Kjør lokalt

```bash
python3 -m http.server 8787 --directory .
```

Åpne så http://localhost:8787.

## Hosting

GitHub Pages fra `main` i repoet `Ole-S-Berg/timeboxing`. Push til `main` publiserer på nytt i løpet av et par minutter. Husk å øke `VERSION` i `sw.js` først.
