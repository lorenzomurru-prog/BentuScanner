# BentuScanner

Scanner di documenti e lettore di PDF per il telefono, libero e senza pubblicità. Fotografi un foglio, l'app trova i bordi, lo raddrizza, toglie le ombre e crea un PDF ricercabile. Apre anche i PDF che hai già: li leggi, li ascolti, li firmi con il dito e li unisci. Foto e documenti restano sul tuo dispositivo: non c'è un server e non serve un account.

*Free, ad-free document scanner and PDF reader that runs entirely in the browser: edge detection, perspective and shadow correction, multi-page searchable PDF, on-device Italian OCR, due-date detection, ID card front and back on one page, live camera with automatic capture, PDF reading with search, night mode and read-aloud, handwritten signature, merging and reordering pages. No server, no account. The interface is in Italian.*

<p>
<img src="immagini/inizio.png" width="240" alt="Schermata iniziale con il pulsante Installa l'app">
<img src="immagini/archivio.png" width="240" alt="I documenti come schede colorate, una sull'altra, con le scadenze in giallo">
<img src="immagini/ritaglio.png" width="240" alt="Bordi del foglio trovati sulla foto">
<img src="immagini/documento.png" width="240" alt="Documento con la scadenza trovata e il pulsante Condividi">
<img src="immagini/firma.png" width="240" alt="Una firma a mano messa su un PDF">
<img src="immagini/unisci.png" width="240" alt="Pagine di documenti diversi da riordinare in un solo PDF">
<img src="immagini/lettore.png" width="240" alt="Un PDF aperto nel lettore, con la scadenza trovata nel testo">
</p>

## Installarla

Apri **https://lorenzomurru-prog.github.io/BentuScanner/** dal telefono e tocca **Installa l'app** nella prima schermata. Su iPhone, da Safari: Condividi, poi «Aggiungi alla schermata Home». Dopo il primo uso funziona anche senza rete.

## Cosa fa

- **Scatto automatico**: inquadri il foglio e la foto parte da sola quando il telefono sta fermo. Poi giri pagina e continui. Si può spegnere e scattare a mano, o usare la fotocamera del telefono.
- Trova da sola i bordi del foglio; gli angoli si possono spostare a mano con la lente.
- Raddrizza la pagina e toglie ombre e ingiallimento. Filtri: pulito, bianco e nero, grigi, originale.
- Unisce più pagine in un PDF, in A4 o nel formato del foglio.
- **Condividi PDF** apre il menu del telefono: email, WhatsApp, WhatsApp Business e le altre app installate. Prima di inviare puoi cambiare il nome del file.
- **Scadenze**: riconosce le date di scadenza su bollette, rate, lettere e tessere e le propone per il calendario.
- **Fronte e retro**: mette i due lati di una tessera su un solo foglio A4, a grandezza naturale.
- Legge il testo in italiano sul dispositivo. Il PDF diventa ricercabile e il documento prende il nome dal suo titolo.
- Cerca nell'archivio anche dentro il testo delle pagine e dei PDF, e mostra in alto le **prossime scadenze**.

**Firmare, unire, ascoltare**

- **Firma**: la disegni con il dito, la metti dove serve e salvi una copia firmata. Puoi aggiungere anche un testo, per esempio luogo e data. L'originale non cambia. La firma si conserva sul dispositivo solo se lo chiedi.
- **Unisci**: scansioni e PDF in un unico file. Le pagine si spostano trascinandole, si ruotano e si tolgono.
- **Ascolta**: legge ad alta voce PDF e scansioni, evidenziando la frase nella pagina. Usa solo le voci installate sul dispositivo, quindi il testo non esce da lì.

**Lettore di PDF**

- Scorrimento continuo, zoom con le dita, doppio tocco, salto alla pagina, collegamenti e testo selezionabile.
- Ricerca nel documento, anche scrivendo senza accenti.
- Lettura notturna, e riapertura dal punto in cui eri rimasto.
- Apre i PDF con password. La password non viene salvata, e di quei file l'archivio non conserva né anteprima né testo.
- Con l'app installata su Android, BentuScanner compare fra le app quando condividi un PDF o una foto. Su computer, con Chrome o Edge, compare in «Apri con».

## Limiti noti

- Finora è stata provata solo con foto generate al computer. Su 119 foto casuali di prova ha trovato i quattro angoli entro 5 pixel in 100 casi. Gli errori capitano soprattutto su tovaglie a quadri e su tessere con una fascia colorata.
- Le scadenze si riconoscono da parole come «scadenza» o «entro il» vicine a una data: controlla sempre il giorno prima di salvarlo.
- L'archivio sta nel browser: se cancelli i dati del browser spariscono anche le scansioni. Salva in PDF quello che vuoi conservare.
- Su iPhone e iPad il sistema non permette a un'app web di comparire nel menu Condividi: il PDF si apre dall'app, con **+** e poi **Apri PDF**.
- Lo scatto automatico è stato provato con un video, non ancora con la fotocamera di un telefono.
- La firma è l'immagine di una firma a mano, non una firma digitale con certificato. Se il PDF ne aveva già una digitale, nella copia non è più valida.
- Unendo i PDF, segnalibri e moduli compilabili possono andare persi. I PDF il cui autore ha vietato modifiche o copia non si firmano e non si uniscono.
- La lettura ad alta voce dipende dalle voci del dispositivo: se ne manca una italiana, si aggiunge dalle impostazioni di sintesi vocale.
- Il lettore non compila moduli e non cambia il testo dei PDF. I caratteri cinesi, giapponesi e coreani non incorporati nel file possono mancare.
- La lettura del testo dalle foto è solo in italiano e non riconosce la scrittura a mano.

## Provarla sul computer

Sono file statici, senza passaggi di compilazione:

```bash
python3 -m http.server 8000
```

Poi apri `http://localhost:8000`. Dopo ogni modifica ai file cambia `VERSIONE` in `sw.js`, altrimenti chi ha già installato l'app continua a usare la versione vecchia.

| File | Contenuto |
|---|---|
| `app.js` | schermate, archivio, creazione dei PDF, condivisione |
| `lettore.js` | lettore di PDF: pagine, zoom, ricerca |
| `penna.js` | firma e unione dei PDF |
| `scatto.js` | fotocamera dal vivo e scatto automatico |
| `voce.js` | lettura ad alta voce |
| `pdf/` | pdf.js, che disegna le pagine dei PDF, e pdf-lib, che li modifica |
| `scadenze.js` | ricerca delle scadenze nel testo |
| `motore.js` | ricerca dei bordi, raddrizzamento, filtri |
| `rete.wasm`, `angoli.bin` | piccola rete neurale che aiuta a trovare gli angoli |
| `testo/` | lettore del testo e dati per l'italiano |
| `sw.js` | uso senza rete, file ricevuti da altre app |

## Codice di altri

| Componente | Origine | Licenza |
|---|---|---|
| `rete.wasm`, `angoli.bin` | [scanic](https://github.com/marquaye/scanic) 2.0.0 e scanic-ml 0.3.0 | [MIT](licenze/scanic-MIT.txt) |
| Architettura della rete | [DocCornerNet-CoordClass](https://github.com/mapo80/DocCornerNet-CoordClass) | [MIT](licenze/DocCornerNet-MIT.txt) |
| `testo/*.js` | [tesseract.js](https://github.com/naptha/tesseract.js) e tesseract.js-core 7.0.0, con [Tesseract](https://github.com/tesseract-ocr/tesseract) | [Apache 2.0](licenze/Apache-2.0.txt), [parti incluse](licenze/tesseract.js-inclusi.txt) |
| Leptonica, dentro tesseract.js-core | [leptonica](https://github.com/DanBloomberg/leptonica) | [BSD a 2 clausole](licenze/Leptonica-BSD-2.txt) |
| `testo/ita.traineddata` | [tessdata_best](https://github.com/tesseract-ocr/tessdata_best), dal pacchetto `@tesseract.js-data/ita` | [Apache 2.0](licenze/Apache-2.0.txt) |
| `pdf/`, tranne `pdf-lib.min.js` | [pdf.js](https://github.com/mozilla/pdf.js) 6.5.438 di Mozilla, dal pacchetto `pdfjs-dist` | [Apache 2.0](licenze/Apache-2.0.txt), [parti incluse](licenze/pdf.js-inclusi.txt) |
| `pdf/pdf-lib.min.js` | [pdf-lib](https://github.com/cantoo-scribe/pdf-lib) 2.11.1, versione mantenuta da Cantoo, dal pacchetto `@cantoo/pdf-lib` | [MIT e parti incluse](licenze/pdf-lib-inclusi.txt) |
| Carattere Montserrat | [Montserrat](https://github.com/JulietaUla/Montserrat) | [OFL 1.1](licenze/Montserrat-OFL-1.1.txt) |

`rete.wasm` è estratto dal pacchetto scanic senza modifiche al codice; `angoli.bin` è il file `doccornernet_lean.bin` rinominato. I file di pdf.js sono quelli della versione «legacy», con l'estensione cambiata da `.mjs` a `.js`.

## Licenza

Il codice di BentuScanner è distribuito con licenza [MIT](LICENSE). Il nome e il marchio Bentu Experience, compreso il ricciolo del logo, restano di Bentu Experience e non sono coperti dalla licenza.
