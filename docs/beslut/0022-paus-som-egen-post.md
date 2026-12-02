# 0022. Paus som egen post

- **Status:** Beslutat
- **Datum:** 2026-12-02

## Sammanhang

En paus är i dag en markering per dag (`pauses/{datum}`, 0012): finns den är alla dagens luckor
pauser och varnar inte. En lunch och en verklig lucka samma dag går då inte att skilja åt, sorten
(lunch, ärende) kan inte höra till en viss paus, och pausen har inga egna tider – den är det som blir
över mellan två intervall. Ägarens val 2026-12-02: varje paus blir en egen post med början och slut.
Underlag: issue 116. Beslutet ersätter stycket om paus i 0012; resten av 0012 gäller.

## Beslut

Varje paus sparas som en egen post med början, slut och sort i en egen samling. En lucka som ingen
paus täcker är en lucka och varnar. Gamla dagsmarkeringar läses kvar, och inget skrivs om i drift.

- **Samlingen** `breaks/{id}`: `start`, `end` (tidsstämplar, UTC) och
  `kind: 'lunch' | 'errand' | 'other'`, plus de gemensamma fälten. Id:t är slumpat, utom för en paus
  från timern: `timer-<pausens början i millisekunder>`, så att två enheter som avslutar samma paus
  ger en post och inte två.
- **Egen samling, inte en ny sort i `entries`,** så att ingen beräkning som summerar intervall (flex,
  veckoförslag, debitering, underlag, rapport) kan räkna en paus som tid.
- **Gränser som för ett intervall:** slut efter början, högst 24 timmar, och en paus över midnatt
  delas per dag. En paus får inte överlappa ett intervall eller en annan paus. Reglerna kan inte fråga
  över samlingar, så appen hindrar det, som den gör med överlapp mellan intervall i dag. Den del av en
  lucka som ingen paus täcker är fortfarande en lucka.
- **Timern:** en paus på timern skriver sin post när slutet är känt: direkt för en paus med slut
  (issue 95), och när en öppen paus (issue 115) avslutas med _Tillbaka nu_, ett angivet slut eller
  stopp. Flyttas slutet medan pausen pågår ändras posten i samma skrivning som timern. _Radera pausen_
  tar bort posten i samma skrivning som den sätter tillbaka timern. `pausedSince` och `pauseKind` i
  `state/timer` finns kvar som de är.
- **Standarddagen** (issue 104) skriver sina pauser som poster med sorten `other` när förslaget läggs
  in, i samma batch som intervallen.
- **Ingen logg och inget skäl för en paus**, inte heller i en skickad vecka. En paus ändrar varken
  rapporten eller flexen. Reglerna frågar därför inte efter veckans status för `breaks`. Flyttar en
  ändrad paus kanten på ett intervall går intervallets ändring som vanligt, med logg och skäl i en
  skickad vecka.
- **Offline:** pauser skrivs med vanliga batchar och fungerar utan nät, som timern.
- **Gamla markeringar:** `pauses/{datum}` slutar skrivas. En dag med markering och utan poster visar
  sina luckor som pauser, som i dag. Har dagen en post gäller posterna och markeringen bortses från.
  Ändras, läggs till eller raderas en paus en dag med markering och utan poster skrivs dagens övriga
  luckor som poster med sorten `other` och markeringen tas bort, i samma batch, så att inget som var
  en paus blir en lucka av att en annan paus ändrades. Ingen engångsflytt körs i drift.
- **Data:** `breaks` följer med i JSON-exporten, återställningen och tömningen av kontot (0020), och i
  de schemalagda backuperna (0018) av sig själv. `pauses` står kvar i exporten och återställningen så
  länge gamla markeringar finns.

## Följder

- En lunch och en verklig lucka samma dag visas olika, och pausen kan ändras och raderas för sig.
- Två sätt att läsa en dags pauser lever sida vid sida tills ägaren ber om en flytt av de gamla
  markeringarna (med `tools/db`, 0009). Läsningen av markeringen kan tas bort först efter en sådan
  flytt.
- Överlapp mellan paus och intervall hindras bara i appen. Två enheter som skriver offline kan ge ett
  överlapp, som då visas som en varning.
- Påminnelsen om dag med luckor (Functions) läser `breaks` och räknar en täckt lucka som förklarad.
- En paus i en skickad vecka kan ändras utan spår i loggen. Det är medvetet: den är inte tid.
