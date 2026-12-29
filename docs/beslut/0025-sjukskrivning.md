# 0025. Sjukskrivning som eget dokument och frånvaro i timmar

- **Status:** Beslutat, punkten om annan frånvaro i perioden ersatt av 0027
- **Datum:** 2026-12-29

## Sammanhang

Frånvaro är i dag en tidpost: hel dag eller mellan två klockslag (0012). En sjukskrivning med grad
går inte att uttrycka så. Den kan sakna slutdatum, ha olika sjuktid per veckodag och byta grad under
vägen. Den som går hem sjuk vet hur många timmar som saknas, inte mellan vilka klockslag.
Ägarens val 2026-12-29: eget schema per veckodag, valfritt slutdatum, en sjukskrivning med flera
steg, sjuktiden delad efter uppdragens omfattning och flex som i dag. Underlag: issue 187.

Två sätt vägdes: en tidpost per dag, eller ett dokument som dagarna räknas fram ur. Med en post per
dag måste något skriva nya poster varje dag så länge slutet är öppet, och ett bytt steg skriver om
många poster.

## Beslut

En sjukskrivning sparas som ett eget dokument, och dagarnas sjuktid räknas fram ur det. En tidpost
kan dessutom vara frånvaro i minuter utan klockslag.

- **Frånvaro i minuter:** `EntryTime` får sorten `duration` med `date` och `minutes`, bara för
  frånvaro. Den räknas som ett intervall med samma längd: `minutes` i flexen och rapporten enligt
  frånvarotypens inställning (0012). Den överlappar inget och ger ingen lucka.
- **Samlingen** `sickLeaves/{id}` har arbetsgivaren, frånvarotypen, första dagen, sista dagen eller
  `null`, stegen, undantagna dagar och `lastChangeId`. För ett uppdrag utan arbetsgivare pekar den på
  uppdraget i stället.
- **Stegen** ligger kant i kant som perioderna i 0021. Varje steg har en grad och sjuktid för måndag
  till fredag, där `null` är hela dagen. Schemat avgör sjuktiden; graden är det ägaren valt och visas.
- **En dags sjuktid** är schemats tid, högst dagens norm. Lediga dagar (`isDayOff`), lördag, söndag
  och undantagna dagar har ingen. Den delas mellan arbetsgivarens uppdrag efter deras norm den dagen i
  hela kvartar, och resten går till uppdraget med störst norm. Det interna uppdraget (0 %) får ingen.
- **En egen tidpost med samma frånvarotyp** hos arbetsgivaren ersätter sjukskrivningens tid den
  dagen. Så rättas en enskild dag, och så fungerar _Gå hem sjuk_ en deltidssjuk dag.
- **Arbetad tid minskar aldrig sjuktiden.** Arbete utöver schemat blir plus i flexen, och appen varnar.
- **Annan frånvaro i perioden,** som semester, ersätts eller behålls efter ägarens val. Ersätts den
  raderas tidposten i samma batch; behålls den blir dagen undantagen.
- **Loggen (0016):** varje ny, ändrad eller raderad sjukskrivning ger en post i ändringsloggen, som kan
  ha tomt skäl. Reglerna kräver posten när en sjukskrivning skapas eller ändras. Rör ändringen en dag i
  en skickad period kräver appen ett skäl. Reglerna kan inte fråga efter perioderna, så det säkras i
  appen, som för tidposter i dag.
- **Två sjukskrivningar hos samma arbetsgivare får inte överlappa.** Det säkras också i appen.

```ts
type EntryTime =
	| { kind: 'interval'; start: UtcMillis; end: UtcMillis }
	| { kind: 'allDay'; date: IsoDate }
	| { kind: 'duration'; date: IsoDate; minutes: Minutes }; // only for absence, 1–1440

interface SickLeaveStep {
	from: IsoDate; // the first step starts on the leave's `from`
	percent: number; // 1–100, as chosen; the weekdays decide the time
	weekdays: (Minutes | null)[]; // Monday to Friday, null = the whole day
}

interface SickLeave {
	id: Id;
	employerId: Id | null;
	assignmentId: Id | null; // set only when employerId is null
	absenceTypeId: Id;
	from: IsoDate;
	to: IsoDate | null; // null = until further notice
	steps: SickLeaveStep[]; // sorted by `from`
	exceptDates: IsoDate[]; // days that keep their other absence
	lastChangeId: Id | null;
}
```

## Följder

- En öppen sjukskrivning fungerar utan att något körs varje dag, och ett bytt steg ändrar ett dokument.
- Alla som räknar på tidposter måste också få sjukskrivningarna: startsidan, dagen, veckan, rapporten,
  underlaget och påminnelsefunktionen. En ren funktion i `src/domain/` gör om dem till poster för de
  dagar som visas, så att formlerna i 0012 och 0024 inte ändras. Glöms den på ett ställe visar det
  stället fel flex; proven ska täcka varje läsare.
- En skickad rapport ändras inte av en ändrad sjukskrivning, men flexen gör det, som i 0012.
- En framräknad dag har inget eget dokument. Den kan inte svepas bort; dagen rättas med en egen
  tidpost eller i sjukskrivningen.
- Ett uppdrag, en arbetsgivare eller en frånvarotyp som en sjukskrivning pekar på får arkiveras men
  inte raderas.
- En äldre version av appen känner inte till `duration` och läser posten som ett intervall utan
  giltiga tider. Appen laddar om sig själv när en ny version finns, så fönstret är kort.
- Sjukfrånvaro är känslig. Den loggas inte i driftloggarna, och notiserna nämner den inte i klartext
  på låsskärmen. Skyddet i 0007 gäller i övrigt oförändrat.
- `duration` och `sickLeaves` ska in i kodarna, reglerna, fixturen, JSON-exporten, återställningen,
  tömningen (0020) och rundturen (skill `datasakerhet`). Inget gammalt dokument skrivs om.
- Karens och sjuklön räknas inte ut.
