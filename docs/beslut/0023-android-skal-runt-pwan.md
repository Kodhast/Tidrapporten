# 0023. Android-app: ett skal runt PWA:n med en liten Kotlin-del

- **Status:** Beslutat, testmiljön ersatt av 0028
- **Datum:** 2026-12-17

## Sammanhang

Ägaren vill ha det Android ger och en PWA inte kan: en pågående notis med löpande tid, en widget
och knappar i notisen, med så lite dubbel kod som möjligt. Beslut 0005 säger att appen är en PWA.
Tre vägar vägdes 2026-12-17:

- **En Kotlin-app** skriver vyerna och tidsreglerna en gång till, och varje ny funktion byggs två
  gånger.
- **Capacitor** (webbkoden i en webbvy) delar koden, men Google vägrar inloggning i en webbvy och
  webbpush når den inte. Inloggningen (0017) och påminnelserna måste då byggas om, och webben får
  en andra leverans som APK.
- **Trusted Web Activity (TWA):** ett Android-skal där Chrome visar appen från `tid.kodhast.com`.
  Inloggningen, service workern, påminnelserna, offline-timern och leveransen via Pages är
  oförändrade. Skalet når inte webbens lagring; de samordnas med adresser.

## Beslut

Tidrapporten förblir en PWA (0005 gäller). Android-appen är ett TWA-skal runt den, med en liten
Kotlin-del i samma APK för det som bara Android kan: pågående notis med löpande tid, widget och
snabbinställningsruta.

- **Var:** `android/` i det här repot, skapat med Bubblewrap och incheckat. Paketnamn
  `se.kodhast.tidrapporten`, och `se.kodhast.tidrapporten.test` mot testmiljön.
  `/.well-known/assetlinks.json` på varje adress binder skalet till sin miljö.
- **Kotlin-delen visar, webben gör.** Den har inga tidsregler, läser och skriver inte Firestore
  och loggar inte in. Knappar i notis, widget och ruta öppnar PWA:n med `?gor=starta` eller
  `?gor=stoppa` (issue 59), så varje skrivning går genom webbkoden.
- **Timerns läge kommer från servern.** En molnfunktion med utlösare på `state/timer` skickar
  läget med Cloud Messaging till Android-enheterna. Det den räknar ut räknas med `src/domain/`
  (0014).
- **Parkoppling utan andra inloggning.** Skalet öppnar PWA:n med sin Cloud Messaging-adress i
  adressen, och den inloggade PWA:n sparar den i `devices`, där webbläsarnas adresser redan ligger.
- **Leverans:** en signerad APK på GitHub Releases, som Kodhästs andra Android-appar. Inte Google
  Play.
- **Capacitor är reserven.** Fungerar inte inloggningen, påminnelserna eller offline-timern i
  skalet på ägarens telefon tas ett nytt beslut.

## Följder

- En ändring i webben når telefonen som i dag, utan ny APK. En ny APK behövs bara när skalet
  eller Kotlin-delen ändras.
- Notisen och widgeten ändras när meddelandet kommer fram, också när timern startas på telefonen.
  Utan nät på telefonen ändras de först när nätet är tillbaka. Starttiden följer med, så klockan
  visar rätt även efter en fördröjning.
- En knapp som agerar utan att appen öppnas kräver att servern skriver, och därmed ett eget beslut.
- CI får ett Gradle-jobb som bara körs när `android/` ändrats, så en vanlig PR kostar som i dag.
  `gradle/actions` och `dorny/paths-filter` är redan tillåtna.
- Nya hemligheter: signeringsnyckeln. `google-services.json` är klientkonfiguration och ingen
  hemlighet. Signeringens fingeravtryck i `assetlinks.json` är offentligt.
- `devices` får ett fält för enhetens sort, med regel, kodare och export (skill `datasakerhet`).
- Appen hänger på Chrome, som PWA:n redan gör (bara Chrome stöds).
- Kotlin-koden följer inte Android-apparnas ramar (android-ui, Kodhast/db): den har inga skärmar
  och ingen databas.
