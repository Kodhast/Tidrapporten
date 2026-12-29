# 0028. En miljö: drift, och emulatorerna i stället för test

- **Status:** Beslutat
- **Datum:** 2026-12-29

## Sammanhang

Beslut 0009 gav två miljöer: `main` och varje PR publicerades mot ett eget Firebase-projekt för
test, och drift fick bara releaser. Ägaren vill ta bort testmiljön (issue 197). Den kräver egna
hemligheter, en egen Android-variant och ett eget Firebase-projekt. Molnfunktionerna har aldrig
funnits där, så påminnelser, notiser, återställning och tömning har bara gått att prova i
emulatorerna eller i drift.

Tre andra vägar vägdes: att varje merge går till drift, provadresser med påhittad data utan
Firebase, och att behålla testmiljön.

## Beslut

Drift är den enda miljön. `main` och PR:er publiceras ingenstans, och drift ändras bara av en
release som ägaren ber om.

- **Före en release** prövas ändringen av Vitest, reglernas prov och Playwright mot emulatorerna,
  och av skärmdumpar i PR:en när något syns. Releasens provkörning prövar reglerna mot drift.
- **Bara `--mode drift` når drift.** Utvecklingsservern går mot emulatorerna, och ett bygge som
  varken är drift eller emulator stoppar.
- **Betalstoppet tas bort**, eftersom det bara stängde av testprojektet. Budgeten på 100 kr,
  larmen och banderollen är kvar, och drift stoppas fortfarande aldrig.
- **Återställningsprovet** återställer driftens backup till en egen databas i driftprojektet, som
  sedan raderas. Raderingsskydd slås på för `(default)` före det första provet.
- **Android-skalet** finns bara i varianten för drift.
- **Verktygen** för riktig data kräver att drift anges uttryckligen.
- **Provet av custom token** (`scripts/prova-custom-token.mjs`, 0017) tas bort, eftersom det bara
  går mot testprojektet. Inloggningen kontrolleras i drift efter varje release.

Beslutet ersätter det som gäller testmiljön i 0006, 0008, 0009, 0010, 0015, 0017, 0018 och 0023. Resten
av dem gäller.

## Följder

- Färre hemligheter, en Android-variant mindre och ett kortare CI. Testdata och riktig data kan
  inte förväxlas.
- En mergad ändring går inte att prova på telefonen före release. Ett fel som emulatorerna inte
  visar, till exempel ett index som saknas eller ett fel i inloggningen genom Access, syns först
  i drift. Efter varje release kontrolleras därför versionen, inloggningen och timern.
- Webben backas med Pages-rollback, men regler och index kräver en ny release.
- Återställningsprovet körs i samma projekt som den riktiga datan. Skriptet får därför bara radera
  databaser med sitt eget prefix.
- Testmiljön rivs först när ändringen är släppt till drift, och varje radering kräver ägarens ok.
  Innan Firebase-projektet raderas kontrolleras att OAuth-klienten för Google-inloggningen inte
  ligger där.
- Behövs en testmiljö igen krävs ett nytt Firebase-projekt och nya nycklar.
