# BentuScanner

Scanner di documenti per il telefono, libero e senza pubblicità. Fotografi un foglio, l'app trova i bordi, lo raddrizza, toglie le ombre e crea un PDF ricercabile. Le foto restano sul tuo dispositivo: non c'è un server e non serve un account.

*Free, ad-free document scanner that runs entirely in the browser: edge detection, perspective and shadow correction, multi-page searchable PDF, on-device Italian OCR, due-date detection, ID card front and back on one page. No server, no account. The interface is in Italian.*

<p>
<img src="immagini/inizio.png" width="240" alt="Schermata iniziale con il pulsante Installa l'app">
<img src="immagini/ritaglio.png" width="240" alt="Bordi del foglio trovati sulla foto">
<img src="immagini/documento.png" width="240" alt="Documento con la scadenza trovata e il pulsante Condividi PDF">
</p>

## Installarla

Apri **https://lorenzomurru-prog.github.io/BentuScanner/** dal telefono e tocca **Installa l'app** nella prima schermata. Su iPhone, da Safari: Condividi, poi «Aggiungi alla schermata Home». Dopo il primo uso funziona anche senza rete.

## Cosa fa

- Trova da sola i bordi del foglio; gli angoli si possono spostare a mano con la lente.
- Raddrizza la pagina e toglie ombre e ingiallimento. Filtri: pulito, bianco e nero, grigi, originale.
- Unisce più pagine in un PDF, in A4 o nel formato del foglio.
- **Condividi PDF** apre il menu del telefono: email, WhatsApp, WhatsApp Business e le altre app installate. Prima di inviare puoi cambiare il nome del file.
- **Scadenze**: riconosce le date di scadenza su bollette, rate, lettere e tessere e le propone per il calendario.
- **Fronte e retro**: mette i due lati di una tessera su un solo foglio A4, a grandezza naturale.
- Legge il testo in italiano sul dispositivo. Il PDF diventa ricercabile e il documento prende il nome dal suo titolo.
- Cerca nell'archivio anche dentro il testo delle pagine.

## Limiti noti

- Finora è stata provata solo con foto generate al computer. Su 119 foto casuali di prova ha trovato i quattro angoli entro 5 pixel in 100 casi. Gli errori capitano soprattutto su tovaglie a quadri e su tessere con una fascia colorata.
- Le scadenze si riconoscono da parole come «scadenza» o «entro il» vicine a una data: controlla sempre il giorno prima di salvarlo.
- L'archivio sta nel browser: se cancelli i dati del browser spariscono anche le scansioni. Salva in PDF quello che vuoi conservare.
- La lettura del testo è solo in italiano e non riconosce la scrittura a mano.

## Provarla sul computer

Sono file statici, senza passaggi di compilazione:

```bash
python3 -m http.server 8000
```

Poi apri `http://localhost:8000`. Dopo ogni modifica ai file cambia `VERSIONE` in `sw.js`, altrimenti chi ha già installato l'app continua a usare la versione vecchia.

| File | Contenuto |
|---|---|
| `app.js` | schermate, archivio, PDF, condivisione |
| `scadenze.js` | ricerca delle scadenze nel testo |
| `motore.js` | ricerca dei bordi, raddrizzamento, filtri |
| `rete.wasm`, `angoli.bin` | piccola rete neurale che aiuta a trovare gli angoli |
| `testo/` | lettore del testo e dati per l'italiano |
| `sw.js` | uso senza rete |

## Codice di altri

| Componente | Origine | Licenza |
|---|---|---|
| `rete.wasm`, `angoli.bin` | [scanic](https://github.com/marquaye/scanic) 2.0.0 e scanic-ml 0.3.0 | [MIT](licenze/scanic-MIT.txt) |
| Architettura della rete | [DocCornerNet-CoordClass](https://github.com/mapo80/DocCornerNet-CoordClass) | [MIT](licenze/DocCornerNet-MIT.txt) |
| `testo/*.js` | [tesseract.js](https://github.com/naptha/tesseract.js) e tesseract.js-core 7.0.0, con [Tesseract](https://github.com/tesseract-ocr/tesseract) | [Apache 2.0](licenze/Apache-2.0.txt), [parti incluse](licenze/tesseract.js-inclusi.txt) |
| Leptonica, dentro tesseract.js-core | [leptonica](https://github.com/DanBloomberg/leptonica) | [BSD a 2 clausole](licenze/Leptonica-BSD-2.txt) |
| `testo/ita.traineddata` | [tessdata_best](https://github.com/tesseract-ocr/tessdata_best), dal pacchetto `@tesseract.js-data/ita` | [Apache 2.0](licenze/Apache-2.0.txt) |
| Carattere Montserrat | [Montserrat](https://github.com/JulietaUla/Montserrat) | [OFL 1.1](licenze/Montserrat-OFL-1.1.txt) |

`rete.wasm` è estratto dal pacchetto scanic senza modifiche al codice; `angoli.bin` è il file `doccornernet_lean.bin` rinominato.

## Licenza

Il codice di BentuScanner è distribuito con licenza [MIT](LICENSE). Il nome e il marchio Bentu Experience, compreso il ricciolo del logo, restano di Bentu Experience e non sono coperti dalla licenza.
