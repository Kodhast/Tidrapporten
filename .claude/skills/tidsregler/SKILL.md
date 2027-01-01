---
name: tidsregler
description: 'Tidrapportens räkneregler – svensk tid och sommartid, ISO-veckor, helgdagar och aftnar, norm, faktisk tid, frånvarons tre sätt att räknas, flex för öppen och skickad vecka, saldo, veckoförslag (fyllt mot normen eller faktisk tid per kvart), luckor, överlapp och glömd timer. Enda källan för formlerna och de räknade exemplen. Ladda när en beräkning i src/domain/ läggs till, ändras eller granskas. Trigger-ord: flex, saldo, norm, omfattning, arbetsdag, helgdag, afton, klämdag, sommartid, midnatt, ISO-vecka, frånvaro, komptid, semester, veckoförslag, avrundning, kvart, lucka, överlapp, timer.'
---

# Tidsregler

Beslutet bakom reglerna: [ADR 0012](../../../docs/beslut/0012-datamodell.md). Koden ligger i
`src/domain/` och har inga beroenden till Firebase eller React. Ändras en regel här ändras koden,
proven och vid behov ADR:en i samma PR – och ett nytt räknat exempel skrivs som tabellprov.

## Tid (`tid.ts`)

- Tidpunkter är millisekunder i UTC (`UtcMillis`). Dagar (`IsoDate`) och veckor (`IsoWeek`)
  gäller alltid `Europe/Stockholm`. Omvandlingen sker bara i `tid.ts`, med `Intl` – inget
  datumbibliotek.
- Ett dygn är 1 440 minuter, men 1 380 när sommartiden börjar och 1 500 när den slutar.
- Ett klockslag som inte finns (02:30 när sommartiden börjar) läses med vintertid och blir 03:30.
  Ett klockslag som finns två gånger (02:30 när sommartiden slutar) blir det första, sommartid.
- ISO-vecka: måndag till söndag, vecka 1 är den som har årets första torsdag.

## Helgdagar och lediga dagar (`helgdagar.ts`)

- Räknas fram, ingen tabell: påsk enligt Meeus/Jones/Butcher, och därifrån långfredag,
  annandag påsk, Kristi himmelsfärd (+39) och pingstdagen (+49). Fasta dagar: nyårsdagen,
  trettondedag jul, första maj, nationaldagen, juldagen och annandag jul. Midsommardagen är
  lördagen 20–26 juni och alla helgons dag lördagen 31 oktober–6 november.
- Aftnarna – midsommarafton (fredagen 19–25 juni), julafton och nyårsafton – är lediga som
  standard.
- Ägarens avvikelser (`freeDays`): `free: true` gör en vardag ledig (klämdag), `free: false` gör
  en afton till arbetsdag. Helgdagar, lördag och söndag är alltid lediga.
- Facit för 2024–2035 står i `helgdagar.test.ts`.

## Norm (`norm.ts`)

- Normen för en dag = `workdayMinutes × scopePercent / 100`, avrundad till närmaste kvart
  (ADR 0013): 80 % av 8 h ger 6:30, inte 6:24. En halv kvart avrundas uppåt.
- 0 på lediga dagar och utanför uppdragets start- och slutdatum (båda inräknade).
- Villkoren (`terms`) gäller från sitt datum; dagen räknas med de villkor som gällde då, så en
  ändrad omfattning skriver inte om flexen bakåt. Inga villkor än → 0.
- **Perioder** (`perioder.ts`, ADR 0021): villkoren är perioder kant i kant. En period varar från
  sitt `from` till dagen före nästa; den sista till `endDate` eller tills vidare. Omfattning
  0–100 %, och 0 % är ett uppehåll. Uppdraget och arbetsgivaren har var sina perioder med samma
  regel (`periodsNorm`).

## Faktisk tid och frånvaro (`flex.ts`, `timeByDay`)

Ett intervall över midnatt delas per dag (`splitByDay`) och räknas på verklig längd, så en natt
över ett sommartidsbyte blir en timme kortare eller längre. Minuterna räknas på hela
minutgränser så att delarna summerar exakt.

| Räknas som       | Faktisk tid för flexen                    | I rapporten             |
| ---------------- | ----------------------------------------- | ----------------------- |
| intern tidkod    | intervallets längd                        | intervallets längd      |
| `fillsNorm`      | intervallets längd, hel dag = dagens norm | samma                   |
| `flexWithdrawal` | 0 – normen står kvar, så flexen minskar   | längd, hel dag = normen |
| `worked`         | intervallets längd, hel dag = dagens norm | samma                   |

Frånvaro i minuter (`duration`, beslut 0025) räknas som ett intervall med samma längd, men har inga
klockslag: den överlappar inget och ger ingen lucka.

**Gå hem sjuk** (`sjuk.ts`): sjuktiden = dagens norm över arbetsgivarens uppdrag − all tid som redan
ligger på dagen, också komptid, minst 0. Den är på minuten, så att flexen blir 0. Den delas mellan
uppdragen efter deras norm i hela kvartar, och resten går till det med störst norm (`shareByNorm`);
ett uppdrag vars norm redan är fylld den dagen får ingen. Går timern över midnatt fylls dagen den
startade.
Exempel: arbete 08:00–11:00 av 8 h ger 5 h sjuk; 4:53 över två uppdrag på 50 % ger 2:38 och 2:15.

**Sjukskrivning** (`sjukskrivning.ts`, beslut 0025): `withSickLeaves` gör dokumentet till poster för
de dagar som visas. **Allt som läser tidposter och räknar eller visar tid går genom den**; det som
skrivs räknas på de sparade (`storedOnly`).

- Dagens sjuktid = schemats tid för veckodagen, högst dagens norm, delad med `shareByNorm`. `null` är
  hela dagen. Ingen på lediga dagar, helger och `exceptDates`. En egen sjukpost ersätter den.
- Graden är vad ägaren valt; schemat avgör tiden. 50 % av 8 h: 4 h varje dag, eller mån och tis hela
  och ons 4 h.
- Annan frånvaro bredvid sjuktiden (`leaveEffects` i `sjukplats.ts`, beslut 0027) ändras lika mycket som
  sjuktiden: heldag semester och ny sjuktid 2 h ger 6 h semester, en höjning till 4 h sjuk ger 4 h, och
  utan sjukskrivning blir den heldag igen. Dagens tid är oförändrad. Ny frånvaro resten av dagen räknas
  med `partSickOn` och `restOfDay` på poster där sjukskrivningen är med, och delas så att inget uppdrag får mer än
  det har kvar medan ett annat har plats (`shareWithin`).
- Arbete utöver schemat (`overSchedule`): sjuk 4 h och arbete 5 h av 8 h ger +1 h i flexen och en
  varning. Annan frånvaro räknas också bort: sjuk 2 h, semester 6 h och arbete 1 h ger 1 h.
- Arbetstiden på Idag (`sickDay` i `sjukdag.ts`): normen minus all frånvaro. 8 h med 2 h sjuk ger 6 h; efter
  3 h arbete klockan 11 är 3 h kvar och sjuktiden börjar cirka 14. Klockslaget är bara för visning.
- Dag 8 (intyg) räknas från sjukskrivningens första dag. Dag 14 (`lastSickPayDate`) räknar in tidigare
  sjukperioder med högst fem dagar emellan: sjuk till 19:e och igen 24:e fortsätter, 25:e börjar om.
  Källorna är inte eniga om gränsdagen.
- Påminnelserna (`paminnelser.ts`), sjuk från måndag 11 januari 2027: dagen före dag 8 är 17 januari,
  dag 14 är 24 januari. Bara om sjukskrivningen når dag 8 och går förbi dag 14. Är dagarna redan
  förbrukade av tidigare perioder kommer dag 14-notisen andra dagen. Slutdatumet: arbetsdagen före,
  så ett slut på en söndag ger fredagen. Texterna nämner aldrig sjukdom.

En frånvarotyp som inte finns i listan räknas som `fillsNorm`. Hel dags frånvaro på en ledig
dag ger 0.

Hel dags frånvaro på anställningen (beslut 0024, `absenceAssignments` i `dag.ts`): en post per
uppdrag hos arbetsgivaren som har norm den dagen; det interna uppdraget (0 %) får ingen. Exempel:
två uppdrag på 50 % av 8 h får 4 h var, tillsammans anställningens 8 h. Saknar alla norm, eller
uppdraget arbetsgivare, läggs frånvaron på det valda uppdraget.

## Flex (`flex.ts`)

- **Öppen vecka** (första mottagarens rapport saknas eller är `draft`): faktisk tid minus normen
  hittills. Dagar före i dag har hela sin norm; i dag har normen bara upp till den faktiska
  tiden (`min(norm, faktisk)`), så i dag kan ge plus men inte minus. Dagar efter i dag räknas inte
  alls (beslut 0026), varken norm eller tid: inlagd semester eller sjuktid är inget plus i förväg.
- **Skickad vecka** (första mottagarens rapport `sent` eller `unlocked`): faktisk tid minus
  rapporterad tid.
- **Första mottagaren** = mottagaren med lägst `position`, även om den är arkiverad, så att en
  arkivering inte räknar om tidigare veckor.
- **Saldo** = `openingFlex` + varje veckas flex från veckan med `startDate` till i dag eller
  `endDate`. Totalen är summan över uppdragen.
- **Flex mot anställningen** (`anstallning.ts`, ADR 0021), bara för en arbetsgivare med perioder:
  per vecka Σ uppdragens veckoflex − den norm uppdragen lämnar otäckt. Otäckt norm en dag =
  anställningens norm hittills − Σ uppdragens norm hittills, där "hittills" är som för öppen vecka
  (hel norm före i dag, `min(norm, faktisk)` i dag, 0 efter). Uppdrag som ber om mer än
  anställningen ger otäckt norm under noll, alltså plus. Arkiverade uppdrag räknas med till
  sitt slutdatum, som sätts när uppdraget arkiveras (issue 217); norm, flex,
  rapport och sjuktid frågar aldrig efter `archived`.
  Saldot = arbetsgivarens `openingFlex` + veckorna från första perioden till i dag eller `endDate`;
  uppdragens ingående saldon ingår inte. Uppdragens flex räknas i hela veckor, också den första
  och den sista, så `openingFlex` är saldot i början av veckan då första perioden börjar; den
  otäckta normen räknas bara för dagarna inom anställningen.
- **Otäckt norm i en period som är skickad till arbetsgivaren** (`coverReported`, issue 216) minskas med
  det som rapporterats utöver uppdragens norm, räknat över hela perioden och lägst till 0: den tiden är
  redan avdragen som rapporterad. Otäckt norm under noll lämnas, och dagar efter i dag eller utanför
  anställningen räknas inte. Exempel, anställning 100 % och en vecka: uppdrag 50 % 20 h och internt 20 h,
  allt rapporterat, ger 0; bara internt 40 h ger 0, också som 10 + 6 + 8 + 8 + 8; 38 h ger −2 h; 42 h
  rapporterat som 42 h ger 0 och som 40 h +2 h. En gammal veckorapport (före 0024) räknas som förut.
- **Totalen på startsidan** = anställningarnas saldon + saldot för varje uppdrag utan arbetsgivare,
  vars arbetsgivare saknar perioder eller vars anställning inte börjat än + uppdragens veckor efter
  anställningens sista vecka, när anställningen har slutat.
- Har en annan skickad rapport samma vecka en annan summa visar appen en varning
  (`reportsWithOtherSum`); flexen följer ändå den första mottagaren.

## Veckoförslag (`veckoforslag.ts`)

Varje intern kod och frånvarotyp avrundas eller fylls **före** mappningen till mottagarens koder,
så att alla mottagare med samma läge får samma summa.

- **`actualQuarter`:** varje kods och frånvarotyps tid från intervall avrundad till närmaste
  kvart per dag. Minuterna är hela, så 7 min blir 0 och 8 min blir 15. Hel dags frånvaro
  är exakt dagens norm, som redan är hela kvartar.
- **`fillNorm`:** samma avrundning, sedan görs dagen lika med normen genom att den interna kod
  som har mest tid ändras (lika mycket → lägst id); blir den 0 tas resten från nästa.
  Frånvaro ändras inte. En dag med norm 0 (helg, helgdag) rapporterar inget, så arbete då hamnar
  i flexen. En dag utan intern kod att fylla blir kvar under normen.
- En kod eller frånvarotyp utan mappning rapporteras inte och listas i `unmapped`.

## Rapportperiod (`rapportperiod.ts`, ADR 0024)

- En rapport till en mottagare gäller dagarna `from`–`to`, högst 14 dagar.
- **Förslaget till slut** är söndagen i veckan där perioden börjar, eller månadens sista dag om den
  kommer före söndagen och mottagaren bryter perioden vid månadsskifte (`breakAtMonthEnd`).
  28 december 2026 (måndag) ger 28–31 december, fyra dagar; utan brytning 28 december–3 januari.
  30 november 2026 (måndag) ger en period på en dag.
- **Nästa period** börjar dagen efter mottagarens senaste skickade eller upplåsta rapport. Före
  den första skickade rapporten börjar perioderna på mottagarens `firstFrom` (måndagen i veckan
  då mottagaren skapades; vid bytet från veckorapporter måndagen efter, om veckan redan var
  skickad). En mottagare utan `firstFrom` börjar med innevarande vecka.
- Två skickade eller upplåsta rapporter till samma mottagare får inte dela en dag. Utkast håller
  inga dagar. En rapport heter efter sin första dag och är högst 14 dagar, så bara rapporter som
  börjar från 13 dagar före perioden till dess slut kan krocka (`overlapCandidates`).

## Periodens förslag (`periodforslag.ts`, ADR 0024)

- **Räckvidd:** arbetsgivaren får tiden i alla sina uppdrag, kunden i sina, en annan mottagare i
  ett uppdrag (`inScope`).
- **Dagen räknas i ett stycke över räckvidden:** varje uppdrags tid per tidkod och frånvarotyp
  avrundas till kvart som i veckoförslaget, och med `fillNorm` görs dagen lika med dagens mål, genom
  att den tidkod som har mest tid ändras. Målet är **summan av uppdragens normer** den dagen. Till
  arbetsgivaren är det **minst dagens tid, högst anställningens norm**, eftersom intern tid inte har
  någon egen norm (issue 216); dagens tid är den avrundade tiden med frånvaro. Exempel, anställning 100 %:
  två uppdrag på 50 % med 4:15 och 3:15 och 1:00 internt ger 8:30 mot 8:00, så koden med 4:15 blir 3:45;
  ett uppdrag på 50 % med 4 h och 4 h internt ger 8 h; bara internt 8 h ger 8 h; 4 h för ett uppdrag på
  50 % och inget annat ger 4 h, inte 8. För ett uppdrag med anställningens omfattning och en hel vecka är
  förslaget detsamma som veckoförslaget (prov).
- En tidkod eller frånvarotyp utan rad, eller med en rad mottagaren inte längre har, rapporteras
  inte och listas i `unmapped`.
- **Ändrade celler** (`overrides`) ligger ovanpå förslaget; övriga celler följer förslaget tills
  rapporten skickas. En cell som sätts tillbaka till förslaget slutar vara ändrad. En ändring för
  en dag utanför perioden räknas inte.
- **Vems minuter en ändrad cell är** (`byAssignment`, som uppdragets flex räknas på): mer tid går
  till uppdraget med mest tid i cellen; är cellen tom till uppdraget med mest tid på raden i
  perioden, annars till räckviddens första uppdrag. Mindre tid tas från uppdraget med mest tid i
  cellen först, sedan nästa.

## Flex, låsning och påminnelse per period (ADR 0024)

- **Vilka rapporter som räknas** (`flexReports`): de skickade eller upplåsta rapporterna till
  mottagaren med räckvidden uppdragets arbetsgivare. Rapporter till kund eller annan mottagare
  flyttar inte flexen, och ett uppdrag utan arbetsgivare har inga.
- **Skickad period:** uppdragets faktiska tid i perioden minus uppdragets del i `byAssignment`.
  Summan läggs på veckan där periodens sista dag ligger. Periodens dagar räknas sedan inte i en
  öppen vecka. Exempel, vecka 40 2026 med månadsskifte på onsdagen: mån–ons 9:00 + 8:00 + 7:30 =
  24:30 skickat som 24:00 ger +0:30; tor 8:00 mot 8:00 och fre 8:30 mot 8:00 är öppna och ger
  +0:30; veckan +1:00, samma som när hela veckan var öppen.
- **Gammal veckorapport:** en vecka med skickad rapport från före 0024 räknas som förut. Ligger
  några av veckans dagar i en skickad period är de periodens, och den gamla rapporten behåller
  veckans övriga dagar med det som rapporterats på dem.
- **Två mottagare för samma arbetsgivare** med rapporter som delar dag: en räknas, den som inte
  är arkiverad och står först, så att ingen dags tid räknas två gånger.
- **Låst dag** (`lockingReports`, `dayStatus`): dagen ligger i en skickad eller upplåst period
  hos en mottagare vars räckvidd täcker uppdraget, även en arkiverad mottagare. En tidpost som
  rör en sådan dag loggas med periodens `from` och `to`; rör den också en gammal skickad vecka
  bär loggposten veckan i stället. Ett intervall över midnatt rör två dagar.
- **Ej skickat** (`overview`): en mottagares avslutade perioder i följd efter den senast skickade
  (`openPeriods`), när räckvidden har tid i perioden, och upplåsta rapporter. En period slutar
  där dess utkast säger när ägaren valt ett annat slut, annars på förslaget. Före mottagarens
  första skickade rapport börjar perioderna med innevarande vecka. Finns en mottagare på
  toppnivå som inte är arkiverad frågar de gamla mottagarna under uppdragen inte längre efter
  något.
- **Påminnelsen** går på periodens sista arbetsdag i mottagarens räckvidd: 30 september för
  perioden 28–30 september, fredagen för en period som slutar på söndagen, och onsdag 30 december
  för 28–31 december (nyårsafton är ledig). En period som inte skickats den dagen påminns om
  igen när nästa period slutar. En upplåst rapport räknas som inte skickad. Utan mottagare på toppnivå går påminnelsen på fredagen som förut.

## Luckor, överlapp och glömd timer (`intervall.ts`)

- **Luckor:** mellan dagens första start och sista slut, där inget intervall pågår. Hel dags
  frånvaro räknas inte.
- **Överlapp:** två intervall som delar tid; slut som möter start är inget överlapp.
- **Glömd timer:** har gått mer än 10 timmar. Förslaget på sluttid är starten plus dagens norm
  enligt villkoren (arbetsdag × omfattning, även en ledig dag; 8 h utan villkor), men aldrig efter
  midnatt eller nu.

## Räknade exempel

Ur ADR 0012, uppdrag 100 % och 8 h. Proven: `flex.test.ts` och `veckoforslag.test.ts`.

1. Öppen vecka, onsdag 14:00: mån 8:30, tis 7:45, ons 5:00 → **+0:15**.
2. Skickad vecka: 41:30 faktisk, 40:00 rapporterad → **+1:30**.
3. Semester mån, tis 9:00, ons 8:30, helgdag tors, komptid fre: norm 32:00, faktisk 25:30 →
   **−6:30** både som öppen och som skickad vecka (2026-W20, Kristi himmelsfärd).
4. Ingående +12:00 och exempel 2 och 3 → **+7:00**.

Anställningen 100 % och 8 h från måndag 2026-11-16 (vecka 47), prov i `anstallning.test.ts`:

5. Uppdrag A 50 %: 22:00 faktisk, 20:00 rapporterad och skickad → +2:00. Internt uppdrag 0 %:
   19:00 → +19:00. Otäckt norm 40:00 − 20:00 − 0 = 20:00. Anställningen: 2 + 19 − 20 =
   **+1:00** (41 h arbetat mot 20 h rapporterat och 20 h otäckt).
6. Bänk: inget uppdrag ber om norm hela veckan → **−40:00**.
7. Anställning 50 %, uppdrag 100 % arbetat till normen: uppdraget 0, otäckt norm −20:00 →
   **+20:00**.
