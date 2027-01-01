# 0024. Rapporten hör till mottagaren och gäller en period

- **Status:** Beslutat
- **Datum:** 2026-12-21

## Sammanhang

I 0012 och 0019 ligger mottagarna under uppdraget, och en rapport gäller ett uppdrag, en mottagare
och en ISO-vecka. Arbetsgivarens tidrapport är i verkligheten en tabell för hela perioden, med rader
för varje kunduppdrag, för internt arbete och för frånvaro. I appen blev den en rapport per uppdrag,
arbetsgivarens rader skrevs in en gång per uppdrag, internt arbete krävde ett eget uppdrag med egen
mottagare, och det som ändrades i en rapport sparades inte förrän den skickades. Arbetsgivarens
system stänger dessutom månaden, så en vecka över ett månadsskifte delas och en kort stump kan läggas
ihop med veckan före. Ägarens val 2026-12-20 och 2026-12-21: en rapport per mottagare, tidkoder för
internt arbete hos arbetsgivaren, en guide när perioden är slut, och perioder som kan vara kortare
eller längre än en vecka. Underlag och mockup: issue 144.

Beslutet ersätter mottagarna per uppdrag och rapportens nyckel i 0012 och 0019, och det 0012 säger
om att låsning och flex räknas per ISO-vecka. Resten av 0012, 0019 och 0021 gäller.

## Beslut

En mottagare är ett eget dokument med en räckvidd, och en rapport gäller en mottagare och ett
datumintervall. Internt arbete hos arbetsgivaren ligger i ett inbyggt internt uppdrag.

- **`receivers/{id}`** på toppnivå: `name`, `scope`, `suggestionMode`, `rows` (mottagarens rader i
  mottagarens ordning; det som hette `codes`), `mapping` (intern tidkod eller frånvarotyp → rad),
  `breakAtMonthEnd`, `firstFrom`, `archived`, `order`. Slumpat id; vid flytten av gamla mottagare
  arbetsgivarens eller kundens id, så att en flytt som görs två gånger inte ger två mottagare.
- **Räckvidden** `scope` är `{ kind: 'employer' | 'customer' | 'assignment'; id }`. Arbetsgivaren
  får all tid i sina uppdrag, det interna och frånvaron. Kunden får tiden i sina uppdrag. En annan
  mottagare (mellanhand) får ett uppdrags tid. Varje arbetsgivare har en mottagare; en kund har en
  när den ska ha en rapport.
- **Internt arbete:** varje arbetsgivare har ett inbyggt internt uppdrag, `Assignment.internal:
true`, utan kund och med 0 % omfattning. Dess tidkoder är arbetsgivarens interna tidkoder.
  Gränssnittet visar dem under arbetsgivaren och inte som ett uppdrag. Tidposten (`Entry`) ändras
  inte. Flexen för intern tid räknas mot anställningen (0021), så anställningens omfattning måste
  finnas när intern tid finns.
- **Heldagsfrånvaro** läggs en gång och fördelas på arbetsgivarens uppdrag efter deras norm den
  dagen, en post per uppdrag i samma batch.
- **Perioden:** en rapport gäller `from`–`to` (kalenderdagar i Europe/Stockholm), högst 14 dagar. En
  mottagares perioder ligger i följd utan luckor och överlapp: nästa börjar dagen efter den senast
  skickade. Förslaget till slut är söndagen, eller månadens sista dag om den kommer först och
  mottagaren har `breakAtMonthEnd` (förval: på för arbetsgivaren, av för övriga). Ägaren kan ändra
  slutet innan rapporten skickas. Mottagarens första period börjar på `firstFrom`: måndagen i
  veckan då mottagaren skapades, eller måndagen efter om veckan redan var skickad i det gamla
  formatet. En mottagare utan `firstFrom` börjar med innevarande vecka.
- **`reports/{receiverId}_{from}`:** `receiverId`, `from`, `to`, `status`
  (`draft | sent | unlocked`), `mode`, `lines` (rad och minuter per dag i periodens längd),
  `overrides` (de celler ägaren ändrat för hand), `byAssignment` (rapporterade minuter per uppdrag,
  satt när den skickas), `snapshot`, `lastChangeId`.
- **Utkast:** det ägaren ändrar för hand sparas direkt som `draft`, och bara de ändrade cellerna.
  Övriga celler följer förslaget tills rapporten skickas. Ett utkast är inte låst och loggas inte.
- **Låsning:** en dag är låst för ett uppdrag när den ligger i en skickad period hos en mottagare
  vars räckvidd täcker uppdraget. En ändring där kräver loggpost och skäl, som i 0012.
  `changeLog` får `from` och `to` bredvid `week`.
- **Flexen** räknas per period: i en period som är skickad till arbetsgivaren är den faktisk tid
  minus rapporterad tid, för uppdraget med dess del i `byAssignment`. Dagar utanför skickade
  perioder räknas som en öppen vecka i 0012: faktisk tid mot normen hittills. Rapporter till andra
  mottagare än arbetsgivaren påverkar inte flexen.
- **Gamla dokument:** `assignments/{id}/receivers` och rapporter med nyckeln
  `{assignmentId}_{receiverId}_{week}` slutar skrivas. Skickade gamla rapporter rörs inte; de läses
  som perioden måndag–söndag och räknas som i 0012. Mottagarna flyttas en gång till den nya
  samlingen, där arbetsgivarens mottagare i flera uppdrag slås ihop till en, med backup före och en
  post i ändringsloggen (0009).

```ts
interface Receiver {
	id: Id;
	name: string;
	scope: { kind: 'employer' | 'customer' | 'assignment'; id: Id };
	suggestionMode: SuggestionMode;
	rows: ReceiverCode[];
	mapping: Record<Id, Id>; // time code or absence type id -> row id
	breakAtMonthEnd: boolean;
	firstFrom: IsoDate | null; // the first day of its first period
	archived: boolean;
	order: number;
}

interface Report {
	id: Id; // `${receiverId}_${from}`
	receiverId: Id;
	from: IsoDate;
	to: IsoDate; // at most 13 days after `from`
	status: ReportStatus;
	mode: SuggestionMode;
	lines: { rowId: Id; minutesPerDay: Minutes[] }[]; // one value per day of the period
	overrides: { rowId: Id; date: IsoDate; minutes: Minutes }[];
	byAssignment: Record<Id, Minutes> | null; // set when sent
	snapshot: ReportSnapshot | null;
	lastChangeId: Id | null;
}

// Added to Assignment
internal: boolean; // the employer's built-in assignment for internal work
```

## Följder

- Arbetsgivaren får en rapport för perioden, också med flera kunduppdrag och intern tid, och raderna
  skrivs in en gång.
- Samma tid kan stå på olika rader hos arbetsgivaren och kunden, och de kan ha olika perioder samma
  vecka.
- Veckan slutar vara nyckel för rapport, låsning och flex. Beräkningarna i `src/domain/`, reglerna
  och påminnelserna skrivs om till perioder, med räknade exempel för delad vecka, hopslagen period
  och årsskifte. Fliken Veckan är kvar som kalenderöversikt.
- Två rapportformat lever sida vid sida: det gamla läses för skickade veckor, det nya skrivs.
  Läsningen av det gamla kan tas bort först om ägaren ber om en flytt av de gamla rapporterna.
- Att perioder inte överlappar går inte att kontrollera i reglerna; det säkras i transaktionen som
  skickar rapporten. Två enheter offline kan inte skicka, eftersom en rapport skickas i en
  transaktion (0012).
- Uppdragets flex i en skickad period bygger på `byAssignment`. Två uppdrags tid på samma rad går
  därför att skilja åt i flexen, men inte i det mottagaren ser.
- `receivers`, det nya rapportformatet och `internal` ska in i reglerna, kodarna, fixturen,
  JSON-exporten, återställningen, tömningen (0020) och rundturen (skill `datasakerhet`).
- Mellanhanden finns kvar som räckvidden `assignment` men byggs sist; den har låg prioritet.

## Tillägg 2027-01-01: intern tid i arbetsgivarens rapport

Intern tid har ingen egen norm, och därför räknades den fel på två ställen (issue 216, ägarens ok
2027-01-01). Formlerna med räknade exempel står i skillen `tidsregler`.

- **Flexen mot anställningen:** i en period som är skickad till arbetsgivaren minskas den otäckta
  normen (0021) med det som rapporterats utöver uppdragens norm, lägst till 0. Annars dras samma tid
  två gånger, som rapporterad och som otäckt norm. Det räknas över perioden och inte dag för dag, så
  att ojämna dagar ger samma saldo före och efter att rapporten skickas.
- **Förslaget till arbetsgivaren** med `fillNorm` fylls mot det största av uppdragens normer och
  dagens tid, den senare högst anställningens norm. Kunder och andra mottagare fylls som förut.
  En lång dag för en kund på deltid rapporteras därför i sin helhet till arbetsgivaren men till kundens
  norm hos kunden.
- Rapporteras mindre än uppdragens norm gäller som förut faktisk tid minus rapporterad tid: den
  saknade normen i uppdraget drar inte ner saldot när perioden är skickad.
- Saldot för redan skickade perioder med intern tid räknas om, eftersom flexen alltid räknas fram.
  Inget sparat ändras.
