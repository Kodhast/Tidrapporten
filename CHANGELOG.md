# Versionshistorik

Det användaren märker, en rad per ändring. Versionen höjs i PR:en som gör ändringen (se
`.claude/skills/release/SKILL.md`).

## 2.13.0

- Ett uppdrag som arkiveras får ett slutdatum (issue 217). Appen föreslår senaste dagen med tid, och det går att
  ändra innan du arkiverar. Från dagen efter räknas uppdraget inte längre in i normen, rapporten eller sjuktiden.
- Ett uppdrag som redan är arkiverat utan slutdatum säger det och har knappen Sätt slutdatum. Inget ändras av sig
  självt.
- Ett uppdrag vars slutdatum passerat, till exempel ett återställt, säger när det slutade.
- En period som är skickad för en kommande vecka räknas inte i totalen på Idag förrän veckan kommer, så att
  totalen stämmer med anställningens saldo.
- Påminnelsen om rapporten kommer också när rapporten är upplåst och inte skickad igen.
- En skickad rapport visar radernas namn som de var när den skickades, även om en rad bytt namn sedan dess.
- Semester och annan frånvaro bredvid en sjukskrivning ger inget uppdrag mer än det har kvar av dagen, så
  länge frånvaron ryms i de andra.
- Återställ från fil startar inte en gammal timer i ett konto som redan har tid. I ett tomt konto kommer den
  tillbaka som förut.
- Går något fel när ett uppdrag raderas ligger uppdraget kvar, så att det går att radera igen.
- Varningen om molnbudgeten försvinner när budgeten höjts.
- Saldot sjunker inte längre när en rapport med intern tid skickas (issue 216). Saldot för perioder som redan
  är skickade räknas om, uppåt där intern tid rapporterats.
- Fyll mot normen tar med den interna tiden i arbetsgivarens rapport, upp till anställningens norm, också en
  vecka utan kunduppdrag. En lång dag på ett deltidsuppdrag kommer med på samma sätt.
- Underlag visar ändringarna i en skickad period (issue 218): upplåsningen med skälet, det som ändrats och den
  nya sändningen, i varje vecka som perioden rör.
- En raderad frånvarotyp kommer inte tillbaka när appen startas om (issue 219).

## 2.12.0

- Lägg till paus på Idag och Dagen (issue 210): välj Lunch, Ärende eller Paus och tiderna, också en dag utan
  arbetstid. Ligger pausen i ett intervall delas det runt pausen, och går timern räknas den av från timern.
  Arket säger innan du sparar vad pausen dras av från. Visa dagen ligger nu under knapparna på Idag.
- Ett intervall som läggs över en paus sparas på var sida om den, så att pausen räknas av oavsett ordning.

## 2.11.0

- När du rapporterar syns periodens alla dagar (issue 208): en ledig dag står med skälet, till exempel
  Ledig · Nyårsafton eller Ledig · Helg. Samma sak i listan på Veckan.
- Saknar en tidkod eller frånvaro rad i rapporten lägger du till den direkt i guiden: en ny rad med namnet
  ifyllt, eller en rad som redan finns. Raden gäller också kommande rapporter.

## 2.10.0

- Idag visar en pågående sjukskrivning (issue 200): ett märke med graden som öppnar den, hur mycket som är
  kvar att jobba och sjuktiden sist på dagen, i listan och i hjulet. Medan timern går syns ungefär när
  arbetet är klart. En hel sjukdag visas som förut, med märket.
- Varningen om mer tid än schemat räknar också bort semester och annan frånvaro samma dag.

## 2.9.1

- Testmiljön utgår (issue 197, beslut 0028): appen publiceras bara på tid.kodhast.com, vid en release. Inget
  ändras i hur appen fungerar.

## 2.9.0

- Semester resten av en delvis sjuk dag (issue 196): har dagen sjuktid från en sjukskrivning är Resten av
  dagen förvald för semester och annan frånvaro, med tiden ifylld. Det går också för flera arbetsdagar,
  där varje dag får sin egen tid. Hela dagen ersätter sjuktiden, som förut.
- Ligger det redan semester där en delvis sjukskrivning läggs in kortas den till resten av dagen, i stället
  för att tas bort. En dag du väljer bort behåller hela semestern.
- Ändras sjuktiden följer semestern som fyllde dagen med, så att dagen fortfarande är full. Appen visar
  dagarna innan du sparar.

## 2.8.0

- Sjukskrivningar har en egen plats under Inställningar (issue 195): en lista över pågående, kommande
  och avslutade, och en knapp för att lägga till en ny, också bakåt i tiden.
- En sjukskrivning bakåt i tiden kan läggas på ett uppdrag som har slutat, om det gällde då.

## 2.7.0

- Fyra nya påminnelser under en sjukskrivning (issue 193): när du jobbat mer än dagens schema, dagen
  före dag 8 då läkarintyg behövs, dag 14 då sjuklönen tar slut och arbetsdagen före slutdatumet. De är
  på från början och stängs av var för sig under Inställningar → Påminnelser. Notiserna nämner inte
  att du är sjuk.
- Sjukskrivningen säger att du söker sjukpenning hos Försäkringskassan efter sjuklönens sista dag.

## 2.6.0

- Sjukskrivning (issue 191): en sjukskrivning kan gälla flera dagar, helt eller delvis, med eller utan
  slutdatum. Graden fyller i sjuktiden för måndag till fredag, och varje veckodag går att ändra. Den
  räknas i flexen, veckan, rapporten och underlaget. Välj Sjukdom i ett nytt intervall och sedan
  Sjukskrivning, eller Sjuk längre än idag? på Idag efter att du gått hem sjuk.
- Byt grad lägger till ett steg i samma sjukskrivning, och Jag är frisk avslutar den. Vyn visar också
  dag 8 (läkarintyg) och sjuklönens sista dag.
- Ligger det redan semester i perioden frågar appen vilka dagar som blir sjukdagar.
- Jobbar du mer än schemat en deltidssjuk dag säger Idag det. Flexen ökar med tiden.
- Frånvaro som är inlagd på kommande dagar i veckan ökar inte längre flexen i förväg.

## 2.5.0

- Gå hem sjuk (issue 187): när timern går finns en ny knapp under Lägg till intervall och Visa dagen.
  Ett tryck stoppar timern och lägger resten av dagens norm som sjuktid. Ångra finns i beskedet efteråt.
  Timmarna går att ändra genom att trycka på raden Resten av dagen. Med Sjukdom vald i ett nytt
  intervall finns också Resten av dagen, för den som lägger in det i efterhand.

## 2.4.1

- Appen är byggd med nyare delar, som täpper till kända säkerhetshål. Inget ser annorlunda ut
  (Kodhast/claude-android#124).

## 2.4.0

- Om Tidrapporten visar Android-appens version bredvid webbens (issue 177). Finns en nyare
  Android-app visas "Ny version av Android-appen finns" med Hämta, som öppnar release-sidan;
  installationen gör du själv. Kräver skalet 0.4.0 för att visa versionen; ett äldre skal visas som
  "Äldre version".

## 2.3.0

- Aktiv notis i Android-appen (issue 169): under lunch och ärende visar telefonen en notis som räknar
  tiden själv, med Tillbaka nu (och Stoppa dagen under en öppen paus). Ett ärende till ett klockslag
  räknar ned. Under Inställningar → Påminnelser kan notisen visas hela dagen medan timern går, tyst
  och utan ikon i statusraden, med Lunch och Stoppa. Kodens namn syns inte på låsskärmen. Kräver
  skalet 0.3.0, och molnfunktionen finns bara i drift.

## 2.2.0

- Android-appen kopplas till kontot (issue 169): appen skickar med telefonens adress för notiser när
  den öppnas, och webbappen sparar den som en egen enhet. Inget syns än; det är grunden för notisen
  om lunch och ärende. Påminnelserna går som förut bara till webbläsarna, så de kommer en gång.

## 2.1.0

- Lunch och ärende läggs till i efterhand (issue 168): tryck på ett intervall och välj Lunch eller
  Ärende. Pausen läggs in med början och längd som från timern, och intervallet delas runt den (eller
  kortas, när pausen ligger i början eller slutet). I skickad tid krävs ett skäl och ändringen
  loggas. En paus kan också byta sort mellan Lunch, Ärende och Paus i sitt eget ark.

## 2.0.0

- Ett nytt konto rapporterar per mottagare från start (beslut 0024, issue 166). Kom igång frågar
  efter anställningens omfattning (förval 100 %) och skapar arbetsgivarens tidrapport med en rad
  per tidkod och en för frånvaro, kundens tidrapport när kunden ska ha en, och arbetsgivarens
  interna tidkoder Internmöte, Kompetensutveckling och Administration. Det ingående flexsaldot läggs på
  anställningen. Konton som redan finns ändras inte; de byter själva under Inställningar.

## 1.34.0

- Bytet till rapport per mottagare görs i appen (beslut 0024, issue 164): Inställningar →
  Rapportering → Byt till rapport per mottagare. En kopia av all data laddas ner först.
  Arbetsgivaren får en mottagare med raderna från uppdragen, och varje kund som fick en rapport
  får sin. Skickade veckor rörs inte, det nya flödet börjar med innevarande vecka (veckan efter
  om den redan är skickad), och bytet görs inte medan en veckorapport är upplåst. Andra mottagare än arbetsgivaren och kunden
  flyttas inte.
- En ny mottagares första period ligger fast på veckan då mottagaren skapades. Förut flyttade
  den fram till innevarande vecka tills den första rapporten var skickad, så en vecka som inte
  rapporterades i tid slutade efterfrågas.

## 1.33.0

- Guiden går vidare till nästa mottagare (beslut 0024, issue 162), för konton vars mottagare
  flyttats till det nya flödet: när arbetsgivarens period är skickad leder sista steget till
  kundens rapport för samma dagar. En skickad period kan låsas upp med skäl, ändras och skickas
  om, och räknas som väntande tills den är skickad igen. Underlaget visar faktisk och rapporterad
  tid per mottagare och period.
- Texten när en ändring rör skickad tid säger "Tiden är skickad" i stället för "Veckan är
  skickad", eftersom en period också kan låsa.

## 1.32.0

- Guiden som rapporterar en period (beslut 0024, issue 160), för konton vars mottagare flyttats
  till det nya flödet: fliken Veckan säger vilken period som är slut och inte rapporterad, visar
  mottagarnas perioder med läge och dagarna som behöver ses över. Guiden går i tre steg: stäm av
  dagarna, mottagarens tidrapport som tabell där en siffra kan ändras och en rad kopieras, och
  klart när rapporten är markerad som skickad. Ändringar sparas som utkast direkt. Periodens slut
  kan ändras: månaden ut, veckan ut eller ett eget antal dagar, högst 14. Övriga konton ser ingen
  skillnad.

## 1.31.0

- Heldagsfrånvaro läggs på anställningen (beslut 0024, issue 158), för konton vars mottagare
  flyttats till det nya flödet: ny frånvaro för hela dagen hamnar på vart och ett av
  arbetsgivarens uppdrag som har arbetstid den dagen, så att den delas efter omfattningen. Arket
  säger vilka uppdrag det blir. Övriga konton ser ingen skillnad.

## 1.30.0

- Låsning och flex per period i vyerna (beslut 0024, issue 156), för konton vars mottagare
  flyttats till det nya flödet: tid som ändras på en dag i en skickad period kräver skäl och
  skrivs i ändringsloggen med perioden, standarddagen erbjuds inte på en sådan dag, och startsidan
  och veckosammanfattningen räknar flexen mot arbetsgivarens skickade perioder. Övriga konton ser
  ingen skillnad.

## 1.29.0

- Rapportens rader per mottagare i inställningarna (beslut 0024, issue 154), för konton vars
  mottagare flyttats till det nya flödet: arbetsgivaren visar raderna i sin tidrapport med vilken
  tid som hamnar på varje rad, varnar för tidkoder och frånvaro utan rad, och har valet för
  förslaget och för att bryta perioden vid månadsskifte. Uppdragets och de interna tidkoderna
  visar sin rad hos varje mottagare och väljer den i kodens ark; en ny tidkod får en egen rad hos
  arbetsgivaren. Kundens egen rapport slås på under kunden. Övriga konton ser ingen skillnad.

## 1.28.0

- Interna tidkoder hos arbetsgivaren (beslut 0024, issue 152): under arbetsgivaren i
  inställningarna läggs tidkoder för arbete som inte hör till något uppdrag. De väljs på timern
  som andra tidkoder, och tiden räknas mot anställningens flex. Kräver att anställningens
  omfattning är angiven. Tiden kommer inte med i någon rapport förrän mottagarna flyttats.
- Välj tidkod på Idag visar de mest använda koderna först, över alla uppdrag och de interna.
  Resten nås med Alla tidkoder.

## 1.27.0

- Räkningen för rapport per period (beslut 0024, issue 147): flex mot perioden som skickats till
  arbetsgivaren, vilka dagar en skickad period låser, ej skickade perioder och påminnelse på
  periodens sista arbetsdag. Appens vyer använder den inte än, så allt räknas per vecka som
  förut tills mottagarna flyttats.

## 1.26.0

- Grunden för rapport per mottagare och period (beslut 0024, issue 146): mottagare på toppnivå med
  räckvidd, rapport för ett datumintervall som kan brytas vid månadsskifte, förslag över alla
  uppdrag i räckvidden och utkast med ändrade celler. Inget i appens vyer ändras än. Exporten,
  återställningen och reglerna tar med de nya dokumenten.

## 1.25.1

- Tillbakapilen går inte längre runt i en slinga. Från ett uppdrag, Påminnelser eller Frånvaro gick
  pilen till Inställningar som en ny sida, och Inställningars pil gick sedan tillbaka till uppdraget
  igen. Nu går pilen tillbaka i historiken när sidan före är den pilen pekar på, annars dit utan en
  ny sida, och Inställningars pil går alltid till fliken den öppnades från eller till Idag. Samma sak
  i Dagen, veckans rapport, avskrift, sammanfattning och underlag.

## 1.25.0

- Sammanfattning för veckan: alla mottagares avskrifter på en sida, med veckans faktiska tid,
  rapporterad tid, flex och saldo. Varje kodrad har en kopiera-ikon som lägger radens timmar i
  urklipp, och varje mottagare har Markera som skickad (issue 141).
- Pillret "ej skickad" på Idag går att trycka på och öppnar sammanfattningen för den äldsta veckan
  som inte är skickad. Fredagsnotisen om veckorapporten öppnar också sammanfattningen.
- Fliken Veckan öppnar förra veckan på måndag och tisdag så länge den har en rapport som inte är
  skickad.

## 1.24.0

- Texten följer telefonens textstorlek: Chrome på Android skalar nu appens text när du ställt in större
  text i telefonen, och knappar, rader och ark växer med den. Hjulets timetal skalar också
  (web-ui 3.16.0).
- Chip, segmentval och stegare har 48 i tryckyta, och flikraden tar hänsyn till telefonens nedre kant
  (web-ui 3.16.0).

## 1.23.3

- Ett ark som är längre än skärmen rullar i stället för att trycka ihop sina rader. Förut kunde texten
  i en rad, som "Antal arbetsdagar" i frånvaroarket, ritas över texten under den på en liten telefon
  (web-ui 3.14.1).

## 1.23.2

- Den installerade appen laddar om sig själv till en ny version när den kommer fram och inget ark
  är öppet, en gång per version. Annars står "Ny version finns · Ladda om" kvar tills den nya
  versionen körs, i stället för att visas en gång (#128).

## 1.23.1

- Webbplatsen publicerar `/.well-known/assetlinks.json`, som knyter Android-appen till adressen så att
  den öppnas utan adressfält (#129). Appen i webbläsaren ändras inte.

## 1.23.0

- En paus sparas som en egen post med start, slut och sort, i stället för att hela dagen markeras.
  Paus på en lucka gör bara den luckan till paus, och resten av dagens luckor syns kvar.
- Lunch och ärende på timern sparas som pauser med sin sort, och syns som Lunch och Ärende på dagen.
- En dag som bara har den gamla markeringen visas som förut, tills en paus ändras den dagen: då
  blir dagens luckor egna pauser.
- Pauserna följer med i exporten och återställningen.

## 1.22.0

- Frånvaro för flera dagar: med Hela dagen på visar arket Antal arbetsdagar. Arket säger vilka dagar som läggs in,
  och Lägg in N dagar lägger en heldag på var och en. Helger, helgdagar, dina lediga dagar och dagar som redan har
  tid hoppas över. En dag i en skickad vecka kräver skäl och loggas.

## 1.21.0

- En påbörjad dag föreslår resten av standarddagen: det som saknas visas under dagens intervall, och
  Lägg in resten sparar det. Luckor som blir kvar räknas som paus.
- När ett intervall överlappar ett annat erbjuder varningen Dela det eller Korta det, som rättar det
  andra intervallet när du sparar. I en skickad vecka loggas också den ändringen.

## 1.20.0

- Efter ett stopp visas beskedet Timern stoppad med Ändra sluttid, som öppnar intervallet direkt.
- Tidkoden går att byta från ett tidigare klockslag: kodlistan har fältet Från med förvalet nu.
- Lägg till intervall finns också på Idag, och ett nytt intervall öppnas med tider ifyllda: där dagens förra
  intervall slutade och nu, eller en timme senare.
- Intervallet har fältet Anteckning, som syns i underlaget.
- En egen pauslängd minns till nästa gång och blir en fjärde knapp bredvid 30, 45 och 60 minuter.

## 1.19.1

- Pausarket har Fyll i, som ger luckan ett eget intervall, och Ingen paus i dag, som tar bort dagens
  pausmarkering. Knapparna fanns på pausraden före 1.19.0.

## 1.19.0

- Lunch och Ärende startar med ett tryck: pausen börjar nu och räknar upp tills du trycker Tillbaka nu. Ett slut går
  att ange i Ändra pausen men behövs inte. Lunch utanför 10:30–14:00 öppnar arket med början och slut, för en lunch
  som redan varit.
- Pauser går att ändra och radera: Ändra pausen flyttar början och slutet, och Radera pausen låter timern gå vidare som
  om pausen aldrig startats. En pausrad i efterhand öppnar ett ark med Började och Slutade, där intervallen före och
  efter följer med.
- Ett tryck på ett intervall på Idag öppnar arket direkt, i stället för dagvyn.

## 1.18.1

- Korten ser ut som i de andra apparna: 16 mellan kort som står under varandra, kortets egen luft kring raderna,
  och Farozonen är ett tonat rött kort i stället för en ram. Utskriften har ramen i temats färg.

## 1.18.0

- Skärmbyten och tillbakapil: Inställningar och Om glider in från Idag och Veckan och tillbaka. Tillbakapilen går
  bakåt i historiken (alltså till Veckan om du kom därifrån), annars till Idag. Efter Logga ut visas "Du är utloggad."

## 1.17.0

- Ny version syns: kontomenyn och sidhuvudet visar att en nyare version finns (appen frågar version.json högst en
  gång i timmen), en ruta "Ny version X finns" med Ladda om visas en gång per version, och Om Tidrapporten har
  en knapp Ladda om. Kontots ring syns grå utan anslutning.

## 1.16.0

- Underlaget går att rätta rad för rad: en rad under Dag för dag öppnar samma ark som i dagvyn.
  I en skickad vecka krävs ett skäl, och ändringen loggas som i dagvyn.
- Standarddagen kan ha pauser, till exempel lunch: en paus delar passet den ligger i, visas i
  förslaget i dagvyn och markerar dagen med paus när den läggs in. En lucka mellan två pass
  markeras också som paus (#104).

## 1.15.0

- Omfattning per period: uppdraget och arbetsgivaren har en lista med perioder, var och en med
  omfattning och arbetsdag, från ett datum till nästa period eller tills vidare. 0 % är ett
  uppehåll. En arbetsgivare med perioder får en egen flex mot anställningen, som räknar med den
  tid uppdragen inte täcker, och den är det som summeras i flexen på startsidan.

## 1.14.0

- Pausen kan få en egen längd: arket har ett rullhjul för när pausen slutar, och knapparna
  30 min, 45 min och 1 h ställer det. Ärende har 30 minuter som förval, som lunch. Ändra pausen
  visar pausens verkliga längd.

## 1.13.0

- Lunch och Ärende under timern: pausen läggs ovanpå den pågående timern och räknas av, utan att
  timern stoppas. Förvalt är lunch 30 minuter och ärende 15, från nu eller en tidigare tid.
  Timern står still under pausen och fortsätter själv när den är slut, och Tillbaka nu och Ändra
  pausen finns under tiden.

## 1.12.0

- På datorn går tidshjulen att dra med musen: ta tag med vänster knapp och dra, och släpp med fart
  så glider hjulet vidare som med fingret. Ett klick på talet ovanför eller under väljer det som
  förut.

## 1.11.0

- Alla klockslag väljs med rullhjul för timme och minut i stället för att skrivas: intervallen i
  dagvyn, timerns starttid, sluttiden för en glömd timer, standarddagens pass och påminnelserna.
  Faktisk tid går minut för minut, standarddagen i kvartar och påminnelserna i steg om fem
  minuter.

## 1.10.0

- Underlag för en vecka: faktisk mot rapporterad tid per mottagare med skillnaden, intervallen
  dag för dag och veckans ändringar. Öppnas från Veckan, och Skriv ut ger en ren utskrift eller
  PDF.

## 1.9.0

- Standarddag: ställ in passen för en vanlig dag på uppdraget. En arbetsdag utan tid föreslår
  standarddagen i dagvyn, och Lägg in skapar intervallen med ett tryck.

## 1.8.0

- På en dator eller annan bred skärm ligger appen i ett kort med skugga mitt i fönstret i stället
  för att fylla hela skärmen. Telefonen ser ut som förut.

## 1.7.0

- Debiteringsgraden syns bredvid flexen på startsidan: tiden på debiterbara tidkoder delat med
  all arbetad tid, för veckan. Tryck på den för veckan och månaden per uppdrag. Frånvaro räknas
  inte.
- Arbetsgivare, kunder, tidkoder, frånvarotyper och mottagare kan arkiveras och raderas. Det som
  används (har tid, uppdrag eller skickade veckor) raderas inte; det arkiveras i stället.
- Mottagarens egna koder kan byta namn och tas bort: tryck på koden.

## 1.6.0

- Starttiden på en timer som går kan ändras: tryck på raden som pågår på startsidan. Förvalet är
  slutet på senaste intervallet, så att luckan fylls. Kräver nät.
- Ett uppdrag kan få ett slutdatum, och ändrad omfattning eller arbetsdag kan gälla från en dag du
  väljer, också bakåt i tiden.
- En tidkod kan byta namn: tryck på koden i uppdraget.

## 1.5.3

- Påminnelserna går att driftsätta: releasen av 1.5.2 stoppades av schemat för dem.

## 1.5.2

- Notiserna kan slås på i Inställningar → Påminnelser: nycklarna för Web Push finns nu i test och
  drift. Påminnelserna själva kommer i drift efter releasen.

## 1.5.1

- Töm kontot står i en röd farozon längst ner under Data, med en text om att allt raderas, skickade
  veckor och ändringsloggen också.

## 1.5.0

- Töm kontot i Inställningar → Data: först laddas en kopia av all data ner, sedan raderas allt,
  ändringsloggen också, och appen börjar om med Kom igång. Du skriver TÖM för att bekräfta. Ett
  uppdrag kan raderas med sina tider och rapportutkast; har det skickade veckor går det bara att
  arkivera. Kommer efter nästa release (#26).

## 1.4.0

- Påminnelser som notiser i telefonen: ingen timer igång på morgonen, timern igång på kvällen, en
  dag utan tid, veckorapporten inte skickad på fredagen och flexsaldot över gränsen. Knapparna i
  notisen startar eller stoppar timern eller öppnar dagen eller veckan. Varje påminnelse slås av
  och på och får sin tid i Inställningar → Påminnelser, där också notiserna på enheten slås på och en
  provnotis kan skickas. Notiserna visar inga uppdrag eller mottagare. Kommer efter nästa release,
  när nycklarna för notiser finns (#22).

## 1.3.0

- Kontot uppe till höger, som i Kodhästs andra appar: din Google-bild i sidhuvudet och en meny med
  Inställningar, Om Tidrapporten och Logga ut. Fliken Inställningar är borta; inställningarna öppnas
  från menyn med en tillbakapil. Flex står på första raden på Idag, och sidhuvudet visar versionen.
  Kodhäst-klockan med de två prickarna är appens ikon överallt (#66).

## 1.2.0

- Kom igång: utan uppdrag leder startsidan genom fyra steg – arbetsgivaren, kunden, uppdraget och
  tidkoderna – och sparar allt på en gång. Sedan kan timern startas direkt (#64).

## 1.1.0

- Arbetsgivare och kunder: inställningarna visar uppdragen under sin arbetsgivare, och kunderna
  med antal uppdrag. Ett nytt uppdrag väljer arbetsgivare och kund och får arbetsgivaren som
  mottagare 1, och kunden som mottagare 2 om den också ska få veckorapporten. Mottagarnas koder
  blir uppdragets tidkoder (#65).

## 1.0.0

- Första versionen i drift på tid.kodhast.com: timer, dagvy, startsida med flex, veckorapporter
  per mottagare med avskrift och låsning, inställningar, export och återställning från fil, och
  genvägar på appikonen (#8).

## 0.13.0

- Genvägar på appikonen: en lång tryckning ger "Starta timern", "Stoppa timern" och "Idag".
  Starta och stoppa gör samma sak som huvudknappen, en gång (#59).

## 0.12.0

- Inställningar: "Återställ från fil" läser en export och lägger tillbaka det som saknas, med
  tider och ändringslogg som de var. Inget som finns skrivs över, och återställningen loggas
  (#57).

## 0.11.0

- Inställningar: "Exportera all data" laddar ner all din data som en JSON-fil, med uppdrag, tid,
  rapporter och ändringsloggen. Exporten läser från servern och kräver nätet (#21).

## 0.10.0

- Veckan: en ny flik med veckans faktiska tid, norm och flex och en rapport per mottagare i
  kedjans ordning. Rapporten föreslås fylld mot normen eller som faktisk tid per kvart, timmarna
  per kod justeras i kvartar, och avskriften visar mottagarens koder med timmar per dag.
  "Markera som skickad" låser rapporten som den ser ut då; den låses upp med ett skäl, och
  upplåsningen och den nya sändningen loggas (#20).

## 0.9.0

- Startsidan: arbetsdagens hjul 07–19 runt timern med dagens intervall i tidkodens färg, dagens
  tid mot normen, dagens intervall och luckor (nyast först, en lucka blir paus med ett tryck) och
  antalet veckorapporter som inte är skickade. Flexen syns i sidhuvudet och per uppdrag med
  veckan mot normen i ett ark. Appen har fått temat Kanel, ljust och mörkt (#19).

## 0.8.0

- Dagvyn: dagens intervall i tidsordning, med luckorna emellan. Ett intervall rättas, läggs till
  eller raderas i ett ark med start, slut, uppdrag och tidkod, och frånvaro registreras som ett
  intervall eller en hel dag. En lucka fylls eller markeras som paus, och överlappande intervall
  varnar. En rättning i en skickad vecka kräver ett skäl och skrivs i ändringsloggen. Dagvyn nås
  med "Dagens intervall" på startsidan (#29).

## 0.7.0

- Timern finns på startsidan: huvudknappen i flikraden startar och stoppar den, och kodchipet
  visar tidkoden och byter den medan timern går. Timern syns direkt på telefonen och datorn
  samtidigt och går att starta och stoppa utan nät. Har den gått över 10 timmar frågar appen när
  arbetet slutade. Utan nät går den inte att stoppa in i en skickad vecka (#18).

## 0.6.0

- Inställningarna finns: lägg till uppdrag med omfattning, arbetsdag, startdatum och ingående
  flexsaldo, tidkoder som är debiterbara eller inte, och mottagarna i kedjan med egna koder,
  kodmappning och förslagsläge. Frånvarotyperna finns från början och går att ändra, och
  aftnarna och egna lediga dagar ställs in under Frånvaro och lediga dagar. Inget går att spara
  utan nät. En flikrad längst ner leder mellan Idag och Inställningar (#17).

## 0.5.0

- Molnbudgeten bevakas: från 90 % av budgeten visar appen en varning överst, och från 100 %
  stängs betalningen av i testmiljön. Driften stoppas aldrig (#28).

## 0.4.1

- Appen ligger på Cloudflare: varje ändring går att prova på en egen förhandsadress, och
  testmiljön finns på test.tid.kodhast.com (#12).

## 0.4.0

- Inloggningen finns: knappen Logga in på startsidan loggar in med Google genom kodhast.com och
  visar vem du är inloggad som. Den fungerar på riktigt först när appen ligger på Cloudflare
  (#11, beslut 0017).

## 0.3.2

- Startsidan har en knapp från det nya komponentbiblioteket web-ui-react, ännu utan funktion
  (#13).

## 0.3.1

- Reglerna är strängare: bara inloggningen via kodhast.com släpps in, en ändring av saldo,
  startdatum, villkor, lediga dagar, frånvarotypens räkning eller mottagarens plats hamnar alltid
  i ändringsloggen, loggposten för en låst ändring visar före och efter, och tiden en rapport
  skickades är serverns (#39, beslut 0016).

## 0.3.0

- Datan ligger säkert i Firestore: bara du kommer åt den, en skickad veckorapport går bara att
  låsa upp med ett skäl, och varje ändring av en låst vecka hamnar i en ändringslogg som inte
  går att ändra (#15).

## 0.2.0

- Räknereglerna bakom appen: svensk tid och sommartid, helgdagar, norm, flex och förslag till
  veckorapporter. Inget syns ännu, vyerna kommer i senare versioner (#14).
- Normen per dag avrundas till närmaste kvart, så att en ifylld veckorapport alltid går i steg
  om 15 minuter, också vid till exempel 80 % omfattning (beslut 0013).

## 0.1.0

- Första skelettet: en tom startsida med appens namn som går att installera som app på telefonen
  (#9).
