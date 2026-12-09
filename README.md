# Schede Palestra — Versione online Trainer & Clienti

App web in italiano, pronta da caricare su un server di hosting (es. Render).
Il trainer ha un pannello protetto da password dove crea i clienti, genera e
assegna le schede personalizzate; ogni cliente entra con un **codice invito
personale** e vede **solo la propria scheda**, con le dimostrazioni animate
degli esercizi, il registro degli allenamenti, le misure e i messaggi con il
trainer.

Nessuna dipendenza da installare: serve solo Node.js 18 o superiore.

---

## 1. Crea l'account di hosting

1. Vai su **render.com** e registrati (gratis, con email o account GitHub).
2. Per far restare l'app sempre accesa e **non perdere i dati** serve il piano
   a pagamento piccolo del servizio web (su Render il disco persistente, dove
   l'app salva clienti e schede, richiede un piano a pagamento).

## 2. Carica il progetto

Hai due strade:

**Strada A — con GitHub (consigliata per gli aggiornamenti)**
1. Crea un account su github.com, crea un nuovo repository (privato va bene).
2. Carica in quel repository tutti i file di questa cartella (tranne la
   cartella `data` con eventuali dati di prova).
3. Su Render: **New → Blueprint**, collega il repository: Render legge il file
   `render.yaml` incluso e crea da solo servizio e disco.

**Strada B — con Docker**
1. Su Render: **New → Web Service → Deploy an existing image / Docker**,
   oppure usa il `Dockerfile` incluso collegando il repository come sopra.

## 3. Imposta le variabili segrete (importantissimo)

Nella pagina del servizio su Render, sezione **Environment**, imposta:

| Variabile | Cosa mettere |
|---|---|
| `TRAINER_PASSWORD` | La password che userai TU per entrare nel pannello trainer. Lunga e non usata altrove. |
| `SESSION_SECRET` | Una stringa lunga e casuale (Render può generarla da solo: è già previsto nel `render.yaml`). |

Se non le imposti, l'app parte con valori di prova **non sicuri**: impostale
sempre prima di dare il link ai clienti.

- **Build Command:** lascia vuoto (non serve installare nulla).
- **Start Command:** `npm start`

Poi premi **Deploy**. Dopo qualche minuto Render ti dà l'indirizzo del sito,
del tipo `https://schede-palestra-xxxx.onrender.com`.

## 4. Come si usa

- **Tu (trainer):** apri l'indirizzo del sito → *Entra come trainer* →
  inserisci la tua `TRAINER_PASSWORD`. Da lì:
  - crei un cliente compilando il suo profilo (sesso, massa grassa attuale e
    obiettivo, esperienza, obiettivi forza/ipertrofia/definizione, giorni,
    durata, attrezzatura, focus, limitazioni);
  - l'app crea un **codice invito** per quel cliente: daglielo (WhatsApp va
    benissimo) insieme al link del sito;
  - premi *Genera scheda dal profilo* per creare e assegnare la sua scheda
    (puoi anche modificarne il testo a mano);
  - dalla pagina del cliente vedi allenamenti registrati, misure, messaggi e
    puoi rispondere. Puoi rigenerare il codice (il vecchio smette di
    funzionare) o eliminare il cliente.
- **Il cliente:** apre il link → *Entra con il tuo codice invito* → vede solo
  la sua scheda, tocca *Dimostrazione* su ogni esercizio per vedere la figura
  animata con il muscolo in lavoro evidenziato, segna gli allenamenti con i
  carichi, registra peso e massa grassa e ti scrive dalla sua pagina.

## 5. Privacy

Alla pagina `/privacy` del sito c'è una **bozza** di informativa per i
clienti. È una bozza: prima di usarla con clienti veri falla verificare da un
professionista/consulente privacy e completala con i tuoi dati da titolare.

## 6. Aggiornare l'app

- Con GitHub: carica i file aggiornati nel repository, Render rifà il deploy
  da solo. I dati dei clienti **non** si perdono: stanno sul disco persistente
  (cartella `data`), separati dal codice.
- Fai ogni tanto una copia di sicurezza del file `data/db.json`: contiene
  tutti i clienti, le schede, i registri e i messaggi.

## 7. Limiti da conoscere

- I dati sono salvati in un unico file JSON: perfetto per la lista clienti di
  un singolo trainer, non adatto a migliaia di utenti.
- Esiste **un solo account trainer** (la password condivisa nelle variabili).
- Le dimostrazioni sono figure animate disegnate dal codice (stile tavola
  anatomica, muscolo in lavoro in rosso), non video fotografici.

## Prova in locale (opzionale)

```bash
TRAINER_PASSWORD=prova SESSION_SECRET=prova node server.js
# poi apri http://localhost:3000
```
