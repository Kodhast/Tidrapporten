# 0026. Kommande dagar räknas inte i en öppen veckas flex

- **Status:** Beslutat
- **Datum:** 2026-12-29

## Sammanhang

En öppen veckas flex är faktisk tid minus normen hittills (0012). Normen räknas bara till och med i
dag, men beslutet säger inget om faktisk tid efter i dag. Koden räknade med den, så semester inlagd
på torsdagen gav redan på måndagen 8 timmar plus. En sjukskrivning (0025) räknar fram alla dagar i
veckan och hade gjort samma fel varje vecka, med upp till 32 timmar.

## Beslut

I en öppen vecka räknas varken norm eller faktisk tid för dagar efter i dag. Regeln gäller all
frånvaro, inte bara sjukskrivningar, och den otäckta normen i anställningens flex (0021) som förut.

En skickad vecka eller period räknas oförändrat: hela dess tid minus det rapporterade.

Exempel: måndag kväll, norm 8 h, arbete 8 h och semester inlagd på torsdagen. Flexen är 0, tidigare
+8 h. På torsdagen räknas semestern mot dagens norm och flexen är fortfarande 0.

## Följder

- Flexen för en vecka med inlagd kommande frånvaro blir lägre än förut fram till dagen. När veckan är
  slut är talet detsamma som med den gamla regeln.
- Beslutet kompletterar stycket om öppen vecka i 0012. Ingen data ändras.
