# 0027. Annan frånvaro ger plats åt sjuktiden

- **Status:** Beslutat
- **Datum:** 2026-12-29

## Sammanhang

I 0025 ersätts annan frånvaro, som semester, av sjuktiden eller behålls. Det fungerar när hela dagen är
sjuk. Med 2 h sjuktid av 8 h försvinner hela semestern och flexen får 6 h minus. Den som fyller en
delvis sjuk dag med semester får också fel dag när graden ändras: 6 h semester och en höjning från 2
till 4 h sjuk blir 10 h.

Ägarens val 2026-12-29 (issue 196): semester som redan finns kortas till resten av dagen som förval.

## Beslut

Annan frånvaro ändras lika mycket som sjuktiden, så att dagens tid och flexen är oförändrade.

- **En ny sjukskrivning, eller sjuktid på en ny dag,** kortar frånvaron med den sjuktid som inte får
  plats på dagen. Blir inget kvar raderas tidposten, som en hel sjukdag. Appen visar dagarna, alla är
  förvalda, och en dag som väljs bort behåller hela frånvaron och blir undantagen, som i 0025.
- **Ändrad sjuktid på en dag som redan har den** (ny grad, nytt schema, annat slut eller borttagen
  sjukskrivning) kortar frånvaron på samma sätt när sjuktiden ökar. När den minskar förlängs frånvaron
  lika mycket, om dagen var full. Appen visar dagarna före spara, utan val per dag.
- **Rörs inte:** arbetad tid och frånvaro som räknas som arbetad (0012), frånvaro som redan får plats,
  och heldagsfrånvaro som lagts in ovanpå en sjukskrivning, eftersom den ersätter sjuktiden. Frånvaro
  med klockslag förlängs aldrig.
- **Formen:** kortad frånvaro sparas i minuter utan klockslag (`duration`, 0025), också när den hade
  klockslag. Fyller den hela dagen igen blir den heldag. Ett intervall över midnatt kortas inte utan
  raderas när det inte får plats.
- **Flera uppdrag:** platsen räknas först för varje uppdrag mot dess egen norm och egen del av sjuktiden.
  Är dagen ändå för lång, som när ett annat uppdrag är fullt av arbete, kortas frånvaron där den finns.
- **Långt fram:** blir dagarna hela sjukdagar i en sjukskrivning utan slutdatum tas frånvaro som fyllde
  dagen inte bort mer än 14 dagar fram. Den blir heldag och går före sjuktiden, tills den ändras. Har
  dagen två sorters frånvaro blir den första heldag och den andra tas bort; appen visar det före spara.
  Komptid drar då hela dagen från flexen.
- **Loggen:** tidposterna skrivs i samma batch som sjukskrivningen. Är dagen skickad krävs skäl och
  varje ändrad tidpost loggas (0012, 0024).

| Dag med 8 h norm                            | Före                   | Efter                              |
| ------------------------------------------- | ---------------------- | ---------------------------------- |
| Heldag semester, ny sjuktid 2 h             | 8 h semester           | 6 h semester, 2 h sjuk             |
| Graden höjs från 2 till 4 h                 | 6 h semester, 2 h sjuk | 4 h semester, 4 h sjuk             |
| Sjukskrivningen tas bort                    | 6 h semester, 2 h sjuk | heldag semester                    |
| 4 h semester och 2 h arbete, ny sjuktid 2 h | 6 h                    | 4 h semester, 2 h arbete, 2 h sjuk |

## Följder

- Punkten i 0025 om annan frånvaro i perioden ersätts av det här beslutet.
- Klockslagen på kortad frånvaro finns bara kvar i ändringsloggen, och bara när dagen var skickad.
- Arbete utöver normen ligger kvar som plus i flexen.
- Inget nytt fält och ingen ny samling. Inget gammalt dokument skrivs om.
- Appen räknar timmar. Hur arbetsgivaren drar semesterdagar en delvis sjuk dag avgörs inte här.
