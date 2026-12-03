# Plan stranica brendova — Moja Zdravica

Stranica brenda = naša urednička stranica proizvoda u `src/content/products/<slug>.md`, na adresi `/<kategorija>/<slug>/`.
Katalog stranica `/ponude/rs/<slug>/` istog proizvoda posle toga dobija canonical na nju, pa Google rangira samo jednu.
Pravila za pisanje su u [`BLOG-PRAVILA.md`](./BLOG-PRAVILA.md), odeljak „Stranice brendova“.

Ritam od 03.12.2026: **1 stranica brenda + 2 vodiča dnevno.** Dnevni zadatak uzima prvi red sa statusom `planirano` iz tabele „Red“.

## Objavljeno

| Slug | Brend | Kategorija | Adresa | Objavljeno |
|---|---|---|---|---|
| nautubone | Nautubone | zglobovi-i-bolovi | /zglobovi-i-bolovi/nautubone/ | pre 24.11. |
| bone-control | BoneControl | zglobovi-i-bolovi | /zglobovi-i-bolovi/bonecontrol/ | pre 24.11. |
| parazol | Parazol | paraziti-i-detoks | /paraziti-i-detoks/parazol/ | pre 24.11. |
| testoy | TestoY | prostata-i-musko-zdravlje | /prostata-i-musko-zdravlje/testoy/ | 03.12. |
| goslim | Go Slim | mrsavljenje-i-metabolizam | /mrsavljenje-i-metabolizam/goslim/ | 03.12. |
| u-caps | U Caps | sluh-i-usi | /sluh-i-usi/u-caps/ | 03.12. |
| prostamid | Prostamid | prostata-i-musko-zdravlje | /prostata-i-musko-zdravlje/prostamid/ | 03.12. |

## Red (redom kojim se rade)

Prvo P1 brendovi iz SEO analize od 22.11. (imaju najviše pretraga u Srbiji i LC ih već rangira), zatim ostali po kategoriji.
Slug = slug iz kataloga (`src/data/products.json`, `country: RS`), da bi porudžbina i cene radile bez dodatnog mapiranja.

| # | Slug | Brend | Kategorija | Napomena | Status |
|---|---|---|---|---|---|
| 2 | hypertea | Hyper Tea | srce-i-pritisak | čaj; LC #5; „ne prekidajte terapiju“ | planirano |
| 3 | mikoherb | Mikoherb | koza-kosa-i-nokti | gljivice; LC /ba/ rangira u Srbiji umesto /rs/ | planirano |
| 4 | varcolex | Varcolex | vene-i-cirkulacija | oblik proveri na LC pre pisanja | planirano |
| 5 | diatea | Dia Tea | secer-u-krvi | čaj; „ne prekidajte terapiju“ | planirano |
| 6 | para-caps | Para Caps | paraziti-i-detoks | kapsule | planirano |
| 7 | pro-caps | Pro Caps | prostata-i-musko-zdravlje | kapsule | planirano |
| 8 | hyper-caps | Hyper Caps | srce-i-pritisak | kapsule | planirano |
| 9 | dia-caps | Dia Caps | secer-u-krvi | kapsule | planirano |
| 10 | mikotea | Mikotea | koza-kosa-i-nokti | čaj; gljivice | planirano |
| 11 | o-caps | O Caps | vid-i-oci | kapsule | planirano |
| 12 | varcosin | Varcosin | vene-i-cirkulacija | oblik proveri na LC | planirano |
| 13 | keto-tea | Keto Tea | mrsavljenje-i-metabolizam | čaj; bez obećanja kilograma | planirano |
| 14 | hyper-drops | Hyper Drops | srce-i-pritisak | kapi | planirano |
| 15 | dia-drops | Dia Drops | secer-u-krvi | kapi | planirano |
| 16 | pro-drops | Pro Drops | prostata-i-musko-zdravlje | kapi | planirano |
| 17 | gluco-caps | Gluco Caps | secer-u-krvi | kapsule | planirano |
| 18 | cardio-zen | Cardio Zen | srce-i-pritisak | | planirano |
| 19 | hydromax | Hydromax | srce-i-pritisak | | planirano |
| 20 | vasculief | Vasculief | vene-i-cirkulacija | oblik proveri na LC | planirano |
| 21 | lossless | Lossless | koza-kosa-i-nokti | kosa | planirano |
| 22 | easy-slim | Easy Slim | mrsavljenje-i-metabolizam | | planirano |
| 23 | apolloss | Apolloss | mrsavljenje-i-metabolizam | | planirano |
| 24 | quick-fit | Quick Fit | mrsavljenje-i-metabolizam | | planirano |
| 25 | secretdiet | SecretDiet | mrsavljenje-i-metabolizam | | planirano |
| 26 | erek-x | Erek X | prostata-i-musko-zdravlje | potencija; bez tvrdnji o leku za erekciju | planirano |
| 27 | omni-potent | Omni Potent | prostata-i-musko-zdravlje | potencija | planirano |
| 28 | testoy-gel | TestoY Gel | prostata-i-musko-zdravlje | proveri kanibalizaciju sa /testoy/ | planirano |

## Čeka novu kategoriju (ne radi dnevni zadatak)

Ovi brendovi nemaju odgovarajuću kategoriju na sajtu. Kategoriju pravimo ručno (kao `sluh-i-usi` 03.12.), pa ih tek onda vraćamo u red.

| Slug | Brend | Treba kategorija |
|---|---|---|
| nefro-aktiv | Nefro Aktiv | bubrezi i mokraćni putevi (P1) |
| altea | Altea | jetra (P1; ponuda je i za alkohol, pažljivo) |
| liv-caps | Liv Caps | jetra |
| hemomax, hemoroclear | Hemomax, Hemoroclear | hemoroidi |
| deep-inhale | Deep Inhale | pluća i disanje |
| dermal | Dermal | psorijaza (može u koza-kosa-i-nokti ako se proširi) |
| acnosin | Acnosin | akne (može u koza-kosa-i-nokti ako se proširi) |
| cellulflex | Cellulflex | celulit |
| valerisan | Valerisan | pamćenje i koncentracija |
| fertilitea, intimotea | Fertilitea, Intimotea | žensko zdravlje (bez tema o trudnoći) |

## Ne radimo

- **Viva Lift, Power Pulse XXL, GoPotent:** ponuda je za povećanje grudi ili polnog organa. To ne možemo da opišemo pošteno i sa izvorima.
- **Pure Argan Oil, Beauty Derm, PreNutra, Wrinkless:** kozmetika bez jasne pretrage u Srbiji; vraćamo ih ako se pokaže potražnja.
