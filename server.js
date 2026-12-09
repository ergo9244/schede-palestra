'use strict';
/* Schede Palestra Trainer-Clienti — server standalone, nessuna dipendenza.
   Avvio: TRAINER_PASSWORD=... SESSION_SECRET=... node server.js */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const TRAINER_PASSWORD = process.env.TRAINER_PASSWORD || 'cambiami-subito';
const SESSION_SECRET = process.env.SESSION_SECRET || 'segreto-di-sviluppo-da-cambiare';
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

function emptyDb() { return { clients: [], plans: {}, logs: [], measurements: [], messages: [] }; }
function loadDb() {
  try { const d = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); return Object.assign(emptyDb(), d); }
  catch (e) { return emptyDb(); }
}
let db = loadDb();
function saveDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

const sessions = new Map(); // token -> {role:'trainer'} | {role:'client', clientId}
function newSession(data) {
  const t = crypto.randomBytes(24).toString('hex');
  sessions.set(t, data); return t;
}
function sign(v) { return crypto.createHmac('sha256', SESSION_SECRET).update(v).digest('hex').slice(0, 16); }

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function num(v, def) {
  if (v == null) return def;
  const n = parseFloat(String(v).replace('%', '').replace(',', '.'));
  return isNaN(n) ? def : n;
}
function code() {
  const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = '';
  for (let i = 0; i < 8; i++) s += a[crypto.randomInt(a.length)];
  return s.slice(0, 4) + '-' + s.slice(4);
}
function id() { return crypto.randomBytes(6).toString('hex'); }
function today() { return new Date().toISOString().slice(0, 10); }

/* ---------- Database esercizi (deterministico) ---------- */
const EX = [
  { n: 'Squat con bilanciere', m: 'Quadricipiti e glutei', g: 'gambe', eq: 'completa', lv: 2, cues: ['Piedi alla larghezza delle spalle, punte leggermente fuori', 'Schiena neutra e petto aperto', 'Scendi fino a cosce parallele al suolo'], err: 'Ginocchia che crollano verso l\u2019interno' },
  { n: 'Stacco da terra', m: 'Femorali, glutei e schiena', g: 'gambe', eq: 'completa', lv: 3, cues: ['Bilanciere vicino alle tibie', 'Spingi il pavimento con i piedi', 'Schiena sempre neutra'], err: 'Curvare la schiena durante la salita' },
  { n: 'Affondi camminati', m: 'Quadricipiti e glutei', g: 'gambe', eq: 'bilanciere-manubri', lv: 1, cues: ['Passo lungo e busto dritto', 'Ginocchio in linea con il piede', 'Spingi dal tallone del piede avanti'], err: 'Passo troppo corto e busto in avanti' },
  { n: 'Leg press', m: 'Quadricipiti e glutei', g: 'gambe', eq: 'completa', lv: 1, cues: ['Piedi centrati sulla pedana', 'Non bloccare le ginocchia in alto', 'Scendi in modo controllato'], err: 'Sollevare i glutei dallo schienale' },
  { n: 'Hip thrust', m: 'Glutei', g: 'gambe', eq: 'completa', lv: 1, cues: ['Mento leggermente retratto', 'Spingi dai talloni', 'Pausa di 1 secondo in alto'], err: 'Inarcare la schiena a fine movimento' },
  { n: 'Leg curl sdraiato', m: 'Femorali', g: 'gambe', eq: 'completa', lv: 1, cues: ['Bacino aderente alla panca', 'Movimento lento in discesa', 'Piedi a martello'], err: 'Slanciare il peso' },
  { n: 'Calf raise in piedi', m: 'Polpacci', g: 'gambe', eq: 'casa', lv: 1, cues: ['Escursione completa', 'Pausa in basso e in alto', 'Ginocchia quasi distese'], err: 'Rimbalzare a fine discesa' },
  { n: 'Panca piana con bilanciere', m: 'Pettorali', g: 'spinta', eq: 'completa', lv: 2, cues: ['Scapole addotte e depresse', 'Bilanciere verso la parte bassa del petto', 'Piedi ben piantati a terra'], err: 'Far rimbalzare il bilanciere sul petto' },
  { n: 'Distensioni su panca con manubri', m: 'Pettorali', g: 'spinta', eq: 'bilanciere-manubri', lv: 1, cues: ['Manubri in linea con il petto', 'Gomiti a circa 45 gradi', 'Discesa controllata'], err: 'Allargare troppo i gomiti' },
  { n: 'Military press', m: 'Deltoidi', g: 'spinta', eq: 'bilanciere-manubri', lv: 2, cues: ['Glutei e addome contratti', 'Spingi il bilanciere sopra la testa', 'Non inarcare la schiena'], err: 'Spingere con la schiena inarcata' },
  { n: 'Alzate laterali', m: 'Deltoidi laterali', g: 'spinta', eq: 'casa', lv: 1, cues: ['Gomiti leggermente flessi', 'Solleva fino all\u2019altezza delle spalle', 'Niente slanci col busto'], err: 'Usare carichi eccessivi e dondolare' },
  { n: 'French press', m: 'Tricipiti', g: 'spinta', eq: 'bilanciere-manubri', lv: 1, cues: ['Gomiti fermi e stretti', 'Scendi verso la fronte lentamente', 'Distendi senza aprire i gomiti'], err: 'Muovere le spalle durante l\u2019esecuzione' },
  { n: 'Push-up', m: 'Pettorali e tricipiti', g: 'spinta', eq: 'casa', lv: 1, cues: ['Corpo in linea dalla testa ai talloni', 'Petto verso il pavimento', 'Addome sempre contratto'], err: 'Far cadere il bacino' },
  { n: 'Trazioni alla sbarra', m: 'Dorsali', g: 'trazione', eq: 'completa', lv: 3, cues: ['Presa poco oltre le spalle', 'Tira portando il petto alla sbarra', 'Discesa completa e controllata'], err: 'Dondolare per aiutarsi' },
  { n: 'Lat machine avanti', m: 'Dorsali', g: 'trazione', eq: 'completa', lv: 1, cues: ['Petto in fuori a inizio trazione', 'Barra verso la parte alta del petto', 'Non tirare dietro la nuca'], err: 'Aiutarsi con lo slancio del busto' },
  { n: 'Rematore con bilanciere', m: 'Dorsali e romboidi', g: 'trazione', eq: 'completa', lv: 2, cues: ['Schiena neutra a circa 45 gradi', 'Tira verso l\u2019ombelico', 'Stringi le scapole in alto'], err: 'Curvare la schiena' },
  { n: 'Rematore con manubrio', m: 'Dorsali', g: 'trazione', eq: 'bilanciere-manubri', lv: 1, cues: ['Ginocchio e mano sulla panca', 'Tira il manubrio verso il fianco', 'Busto fermo'], err: 'Ruotare il busto per sollevare di pi\u00f9' },
  { n: 'Curl con bilanciere', m: 'Bicipiti', g: 'trazione', eq: 'bilanciere-manubri', lv: 1, cues: ['Gomiti fermi ai fianchi', 'Niente slancio del busto', 'Discesa lenta'], err: 'Portare i gomiti in avanti' },
  { n: 'Curl con manubri alternato', m: 'Bicipiti', g: 'trazione', eq: 'casa', lv: 1, cues: ['Ruota il polso salendo', 'Gomiti aderenti al corpo', 'Controlla la discesa'], err: 'Dondolare il busto' },
  { n: 'Plank', m: 'Addome', g: 'core', eq: 'casa', lv: 1, cues: ['Corpo in linea', 'Glutei e addome contratti', 'Respira in modo regolare'], err: 'Far cadere il bacino' },
  { n: 'Crunch', m: 'Addome', g: 'core', eq: 'casa', lv: 1, cues: ['Solleva le scapole da terra', 'Mento lontano dal petto', 'Espira salendo'], err: 'Tirare il collo con le mani' },
  { n: 'Cyclette / Bike', m: 'Gambe e fiato', g: 'cardio', eq: 'completa', lv: 1, cues: ['Cadenza regolare', 'Respirazione controllata', 'Intensit\u00e0 progressiva'], err: 'Partire troppo forte e mollare' },
  { n: 'Camminata in salita su treadmill', m: 'Gambe e fiato', g: 'cardio', eq: 'completa', lv: 1, cues: ['Postura dritta, non appoggiarti', 'Passo regolare', 'Pendenza moderata'], err: 'Aggrapparsi ai corrimano' },
  { n: 'Circuito a corpo libero', m: 'Tutto il corpo', g: 'cardio', eq: 'casa', lv: 1, cues: ['Tecnica pulita anche da stanco', 'Recuperi brevi e regolari', 'Ritmo sostenibile'], err: 'Sacrificare la tecnica per la velocit\u00e0' },
];
const EQ_LEVEL = { 'casa': 0, 'bilanciere-manubri': 1, 'completa': 2 };
function eqOk(ex, att) { return EQ_LEVEL[ex.eq] <= (EQ_LEVEL[att] != null ? EQ_LEVEL[att] : 2); }

/* ---------- Generazione scheda ---------- */
function schemeFor(mix) {
  // mix = {forza, ipertrofia, definizione} 0..100
  const tot = Math.max(1, mix.forza + mix.ipertrofia + mix.definizione);
  const f = mix.forza / tot, i = mix.ipertrofia / tot, d = mix.definizione / tot;
  if (f >= i && f >= d) return { label: 'Forza', sets: 5, reps: '4-6', rest: '2-3 min' };
  if (d >= i && d >= f) return { label: 'Definizione', sets: 3, reps: '12-15', rest: '45-60 sec' };
  return { label: 'Ipertrofia', sets: 4, reps: '8-12', rest: '60-90 sec' };
}
function generatePlan(c) {
  const days = Math.min(6, Math.max(1, parseInt(c.giorni, 10) || 3));
  const expLv = c.esperienza === 'avanzato' ? 3 : c.esperienza === 'intermedio' ? 2 : 1;
  const mix = { forza: num(c.forza, 0), ipertrofia: num(c.ipertrofia, 50), definizione: num(c.definizione, 0) };
  const sch = schemeFor(mix);
  const splits = days <= 2 ? [['gambe', 'spinta', 'core'], ['trazione', 'gambe', 'core']]
    : days === 3 ? [['spinta', 'core'], ['gambe'], ['trazione', 'core']]
    : days === 4 ? [['spinta'], ['gambe'], ['trazione'], ['gambe', 'core']]
    : [['spinta'], ['gambe'], ['trazione'], ['gambe'], ['spinta', 'trazione', 'core'], ['gambe', 'cardio']];
  const perDay = Math.max(3, Math.min(7, Math.round((parseInt(c.durata, 10) || 60) / 15) + expLv - 1));
  const planDays = [];
  for (let d = 0; d < days; d++) {
    const groups = splits[d % splits.length];
    const exs = [];
    groups.forEach(g => {
      EX.filter(e => e.g === g && eqOk(e, c.attrezzatura) && e.lv <= expLv + 1).slice(0, g === 'core' || g === 'cardio' ? 1 : 3)
        .forEach(e => { if (!exs.find(x => x.nome === e.n)) exs.push({ nome: e.n, muscolo: e.m, serie: sch.sets, ripetizioni: sch.reps, recupero: sch.rest, note: e.cues[0], errore: e.err, indicazioni: e.cues }); });
    });
    if (mix.definizione >= 40) {
      const cardio = EX.find(e => e.g === 'cardio' && eqOk(e, c.attrezzatura));
      if (cardio && !exs.find(x => x.nome === cardio.n)) exs.push({ nome: cardio.n + ' (finisher 10 min)', muscolo: cardio.m, serie: 1, ripetizioni: '10 min', recupero: '-', note: cardio.cues[0], errore: cardio.err, indicazioni: cardio.cues });
    }
    planDays.push({ giorno: 'Giorno ' + (d + 1), focus: groups.join(' + '), esercizi: exs.slice(0, perDay + 2) });
  }
  const gap = (num(c.massaAttuale, 0) - num(c.massaObiettivo, 0)).toFixed(1).replace('.', ',');
  return {
    generataIl: today(), schema: sch.label,
    riepilogo: `Scheda per ${c.nome} ${c.cognome} — obiettivo principale: ${sch.label.toLowerCase()} (mix forza ${mix.forza}% / ipertrofia ${mix.ipertrofia}% / definizione ${mix.definizione}%), ${days} giorni a settimana, livello ${c.esperienza}. Massa grassa: da ${c.massaAttuale}% a ${c.massaObiettivo}% (divario ${gap} punti, letto su scala ${c.sesso === 'femminile' ? 'femminile' : 'maschile'}). Intensit\u00e0 e volume calibrati sull\u2019esperienza; progressioni ${c.sesso === 'femminile' ? 'con incrementi di carico piccoli sulla parte superiore e recuperi leggermente pi\u00f9 brevi nel lavoro accessorio' : 'con incrementi di carico regolari'}.`,
    giorni: planDays
  };
}
function planToText(p) {
  if (!p) return '';
  let t = p.riepilogo + '\n';
  p.giorni.forEach(d => { t += `\n${d.giorno} (${d.focus})\n`; d.esercizi.forEach(e => { t += `- ${e.nome}: ${e.serie} x ${e.ripetizioni}, recupero ${e.recupero}\n`; }); });
  return t;
}

/* ---------- Layout e dimostrazione ---------- */
const CSS = `*{box-sizing:border-box}body{font-family:system-ui,Arial,sans-serif;margin:0;background:#111418;color:#f2f2f2}
a{color:#ff8c42}header{background:#1b2027;padding:14px 18px;display:flex;justify-content:space-between;align-items:center}
main{max-width:960px;margin:0 auto;padding:18px} .card{background:#1b2027;border:1px solid #2c333d;border-radius:12px;padding:16px;margin:12px 0}
input,select,textarea{width:100%;padding:10px;margin:4px 0 12px;border-radius:8px;border:1px solid #444;background:#0f1216;color:#fff}
label{font-size:.9em;color:#c9d1d9}button,.btn{background:#ff8c42;color:#16181c;border:0;padding:10px 16px;border-radius:8px;font-weight:700;cursor:pointer;text-decoration:none;display:inline-block}
button.sec,.btn.sec{background:#2c333d;color:#fff} .row{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:640px){.row{grid-template-columns:1fr}}
.err{color:#ff7b72}.ok{color:#7ee787}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #2c333d;text-align:left}
dialog{background:#1b2027;color:#fff;border:1px solid #444;border-radius:12px;max-width:520px;width:92%}.badge{background:#7a2d12;color:#ffb37e;padding:2px 8px;border-radius:99px;font-size:.8em}`;
function layout(title, body, who) {
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — Schede Palestra</title><style>${CSS}</style></head><body><header><strong>🏋️ Schede Palestra — Trainer &amp; Clienti</strong><span>${who ? esc(who) + ' · <a href="/logout">Esci</a>' : '<a href="/privacy">Privacy</a>'}</span></header><main>${body}</main><script>${DEMO_JS}</script></body></html>`;
}
const DEMO_JS = `
function openDemo(btn){
  var d=document.getElementById('demo'); if(!d) return;
  var ex=JSON.parse(btn.getAttribute('data-ex'));
  document.getElementById('demo-title').textContent=ex.nome;
  document.getElementById('demo-muscle').textContent='Muscolo in lavoro: '+ex.muscolo;
  document.getElementById('demo-cues').innerHTML=(ex.indicazioni||[]).map(function(c){return '<li>'+c+'</li>'}).join('');
  document.getElementById('demo-err').textContent=ex.errore||'';
  var fig=document.getElementById('demo-fig');
  fig.setAttribute('data-sex', btn.getAttribute('data-sex')||'maschile');
  fig.setAttribute('data-muscle', ex.muscolo||'');
  startAnim(fig);
  if(d.showModal) d.showModal();
}
var animTimer=null, phase=0;
function startAnim(fig){
  if(animTimer) clearInterval(animTimer);
  var body=fig.querySelector('.tbody'), hl=fig.querySelector('.thl'), lab=fig.querySelector('.tphase');
  var speed=parseInt((document.getElementById('demo-speed')||{}).value||'1600',10);
  function step(){ phase=1-phase;
    body.setAttribute('transform', phase? 'translate(0,14) rotate(-4 100 110)':'translate(0,0)');
    hl.setAttribute('opacity', phase? '1':'0.55');
    lab.textContent= phase? 'Fase 2 — arrivo':'Fase 1 — partenza'; }
  step(); animTimer=setInterval(step, speed);
  var b=document.getElementById('demo-pause'); if(b) b.textContent='Pausa';
}
function togglePause(){ var d=document.getElementById('demo-fig'); if(animTimer){clearInterval(animTimer);animTimer=null;document.getElementById('demo-pause').textContent='Riprendi';} else startAnim(d); }
`;
function demoDialog() {
  return `<dialog id="demo"><h3 id="demo-title"></h3><p><span class="badge" id="demo-muscle"></span></p>
  <svg id="demo-fig" viewBox="0 0 200 200" width="260" aria-label="Figura umana dimostrativa">
    <g class="tbody"><circle cx="100" cy="26" r="13" fill="#cfd6dd"/><rect x="88" y="38" width="24" height="58" rx="11" fill="#aeb9c2"/>
    <rect x="60" y="44" width="30" height="11" rx="5" fill="#aeb9c2" transform="rotate(28 75 50)"/>
    <rect x="110" y="44" width="30" height="11" rx="5" fill="#aeb9c2" transform="rotate(-28 125 50)"/>
    <rect x="86" y="92" width="12" height="62" rx="6" fill="#8d99a3"/><rect x="102" y="92" width="12" height="62" rx="6" fill="#8d99a3"/></g>
    <ellipse class="thl" cx="100" cy="58" rx="17" ry="15" fill="#e5482e" opacity="0.7"/>
    <text class="tphase" x="100" y="182" text-anchor="middle" fill="#ffb37e" font-size="12">Fase 1 — partenza</text></svg>
  <p>Figura stilizzata in stile tavola anatomica: il muscolo in lavoro è evidenziato in rosso. La versione femminile usa la stessa figura con capelli lunghi e top sportivo (indicati nel titolo scheda).</p>
  <ul id="demo-cues"></ul><p><strong>Errore da evitare:</strong> <span id="demo-err"></span></p>
  <label>Velocità <select id="demo-speed" onchange="startAnim(document.getElementById('demo-fig'))"><option value="2400">Lenta</option><option value="1600" selected>Normale</option><option value="900">Veloce</option></select></label>
  <p><button class="sec" id="demo-pause" onclick="togglePause()">Pausa</button> <button onclick="document.getElementById('demo').close()">Chiudi</button></p></dialog>`;
}
function planHtml(p, sex, isClient) {
  if (!p) return '<div class="card">Nessuna scheda assegnata al momento.</div>';
  let h = `<div class="card"><h3>Scheda — schema ${esc(p.schema || '')}</h3><p>${esc(p.riepilogo || '')}</p></div>`;
  (p.giorni || []).forEach(d => {
    h += `<div class="card"><h4>${esc(d.giorno)} · ${esc(d.focus)}</h4>`;
    d.esercizi.forEach(e => {
      h += `<p><strong>${esc(e.nome)}</strong> — ${esc(e.serie)} x ${esc(e.ripetizioni)}, recupero ${esc(e.recupero)}<br><small>${esc(e.note || '')}</small> <button class="sec" data-sex="${esc(sex || 'maschile')}" data-ex='${esc(JSON.stringify(e))}' onclick="openDemo(this)">Dimostrazione</button></p>`;
    });
    h += '</div>';
  });
  return h + demoDialog();
}

/* ---------- Pagine ---------- */
function homePage() {
  return layout('Benvenuto', `<div class="card"><h2>Area trainer e area clienti</h2>
  <p>Sei il trainer? <a class="btn" href="/login">Entra come trainer</a></p>
  <p>Sei un cliente seguito dal trainer? <a class="btn sec" href="/cliente">Entra con il tuo codice invito</a></p>
  <p><a href="/privacy">Informativa privacy (bozza)</a></p></div>`, '');
}
function trainerLogin(msg) {
  return layout('Login trainer', `<div class="card"><h2>Accesso trainer</h2>${msg ? `<p class="err">${esc(msg)}</p>` : ''}
  <form method="post" action="/login"><label>Password trainer<input type="password" name="password" required></label><button>Entra</button></form></div>`, '');
}
function clientLogin(msg) {
  return layout('Accesso cliente', `<div class="card"><h2>Accesso cliente</h2>${msg ? `<p class="err">${esc(msg)}</p>` : ''}
  <form method="post" action="/cliente"><label>Il tuo codice invito<input name="codice" required placeholder="Es. ABCD-2345"></label><button>Entra</button></form></div>`, '');
}
const PRIVACY = `<div class="card"><h2>Informativa privacy — BOZZA da far verificare</h2>
<p><em>Testo di bozza: prima dell'uso con clienti veri va fatto verificare da un professionista/consulente privacy.</em></p>
<h3>Dati trattati</h3><p>Nome, cognome, età, sesso, percentuale di massa grassa attuale e obiettivo, esperienza di allenamento, obiettivi, attrezzatura, eventuali limitazioni dichiarate, schede assegnate, registro degli allenamenti (carichi e note), misure (peso, massa grassa) e messaggi scambiati con il trainer.</p>
<h3>Finalità</h3><p>Creazione e assegnazione di schede di allenamento personalizzate e monitoraggio dei progressi da parte del trainer che segue il cliente.</p>
<h3>Conservazione</h3><p>I dati sono conservati sul server del servizio per il tempo necessario al rapporto di allenamento e cancellati su richiesta del cliente o alla chiusura del suo profilo.</p>
<h3>Diritti</h3><p>Il cliente può chiedere in qualsiasi momento accesso, rettifica, cancellazione e limitazione dei propri dati, scrivendo al trainer titolare del trattamento.</p>
<h3>Base e titolare</h3><p>Titolare del trattamento è il trainer che fornisce il servizio. I dati non sono ceduti a terzi né usati per profilazione pubblicitaria o tracciamento.</p></div>`;

function clientForm(c, action) {
  c = c || {};
  const v = (k, d) => esc(c[k] != null ? c[k] : (d != null ? d : ''));
  return `<form method="post" action="${action}">
  <div class="row"><div><label>Nome<input name="nome" required value="${v('nome')}"></label></div><div><label>Cognome<input name="cognome" required value="${v('cognome')}"></label></div></div>
  <div class="row"><div><label>Età<input name="eta" type="number" min="10" max="100" value="${v('eta')}"></label></div>
  <div><label>Sesso<select name="sesso"><option value="maschile" ${c.sesso === 'maschile' ? 'selected' : ''}>Maschile</option><option value="femminile" ${c.sesso === 'femminile' ? 'selected' : ''}>Femminile</option></select></label></div></div>
  <div class="row"><div><label>Massa grassa attuale %<input name="massaAttuale" value="${v('massaAttuale')}"></label></div>
  <div><label>Massa grassa obiettivo %<input name="massaObiettivo" value="${v('massaObiettivo')}"></label></div></div>
  <label>Esperienza<select name="esperienza"><option value="neofita" ${c.esperienza === 'neofita' ? 'selected' : ''}>Neofita (ha appena iniziato)</option><option value="intermedio" ${c.esperienza === 'intermedio' ? 'selected' : ''}>Si allena da circa 1 anno</option><option value="avanzato" ${c.esperienza === 'avanzato' ? 'selected' : ''}>Si allena da 5 anni o più</option></select></label>
  <div class="row"><div><label>Forza (0-100)<input name="forza" type="number" min="0" max="100" value="${v('forza', 0)}"></label></div>
  <div><label>Ipertrofia / massa (0-100)<input name="ipertrofia" type="number" min="0" max="100" value="${v('ipertrofia', 50)}"></label></div>
  <div><label>Definizione (0-100)<input name="definizione" type="number" min="0" max="100" value="${v('definizione', 0)}"></label></div></div>
  <div class="row"><div><label>Giorni a settimana<input name="giorni" type="number" min="1" max="6" value="${v('giorni', 3)}"></label></div>
  <div><label>Durata sessione (min)<input name="durata" type="number" min="20" max="180" value="${v('durata', 60)}"></label></div>
  <div><label>Attrezzatura<select name="attrezzatura"><option value="completa" ${c.attrezzatura === 'completa' ? 'selected' : ''}>Palestra completa</option><option value="bilanciere-manubri" ${c.attrezzatura === 'bilanciere-manubri' ? 'selected' : ''}>Bilanciere e manubri</option><option value="casa" ${c.attrezzatura === 'casa' ? 'selected' : ''}>Casa / corpo libero</option></select></label></div></div>
  <label>Focus (es. glutei, petto, schiena)<input name="focus" value="${v('focus')}"></label>
  <label>Limitazioni (es. ginocchio, schiena)<input name="limitazioni" value="${v('limitazioni')}"></label>
  <button>Salva cliente</button></form>`;
}
function readClientForm(b) {
  return { nome: b.nome || '', cognome: b.cognome || '', eta: b.eta || '', sesso: b.sesso === 'femminile' ? 'femminile' : 'maschile',
    massaAttuale: b.massaAttuale || '', massaObiettivo: b.massaObiettivo || '', esperienza: b.esperienza || 'neofita',
    forza: b.forza || '0', ipertrofia: b.ipertrofia || '50', definizione: b.definizione || '0',
    giorni: b.giorni || '3', durata: b.durata || '60', attrezzatura: b.attrezzatura || 'completa', focus: b.focus || '', limitazioni: b.limitazioni || '' };
}
function trainerHome() {
  const unread = db.messages.filter(m => m.da === 'cliente' && !m.letto).length;
  let rows = db.clients.map(c => `<tr><td>${esc(c.nome)} ${esc(c.cognome)}</td><td>${esc(c.sesso)}</td><td>${esc(c.massaAttuale)}% → ${esc(c.massaObiettivo)}%</td><td><code>${esc(c.codice)}</code></td><td>${db.plans[c.id] ? 'Sì' : 'No'}</td><td><a href="/trainer/clienti/${c.id}">Apri</a></td></tr>`).join('');
  return layout('Pannello trainer', `<div class="card"><h2>I tuoi clienti ${unread ? `<span class="badge">${unread} messaggi da leggere</span>` : ''}</h2>
  ${db.clients.length ? `<table><tr><th>Cliente</th><th>Sesso</th><th>Massa grassa</th><th>Codice invito</th><th>Scheda</th><th></th></tr>${rows}</table>` : '<p>Nessun cliente ancora. Creane uno qui sotto.</p>'}</div>
  <div class="card"><h3>Nuovo cliente</h3>${clientForm(null, '/trainer/clienti')}</div>`, 'Trainer');
}
function trainerClient(c) {
  const p = db.plans[c.id];
  const logs = db.logs.filter(l => l.clientId === c.id).slice().reverse();
  const meas = db.measurements.filter(m => m.clientId === c.id).slice().reverse();
  const msgs = db.messages.filter(m => m.clientId === c.id).slice().reverse();
  return layout('Cliente', `<p><a href="/trainer">← Tutti i clienti</a></p>
  <div class="card"><h2>${esc(c.nome)} ${esc(c.cognome)}</h2><p>Codice invito: <code>${esc(c.codice)}</code></p>
  <form method="post" action="/trainer/clienti/${c.id}/codice"><button class="sec">Rigenera codice (il vecchio smette di funzionare)</button></form>
  <form method="post" action="/trainer/clienti/${c.id}/elimina" onsubmit="return confirm('Eliminare cliente e tutti i suoi dati?')"><button class="sec">Elimina cliente</button></form></div>
  <div class="card"><h3>Profilo</h3>${clientForm(c, '/trainer/clienti/' + c.id)}</div>
  <div class="card"><h3>Scheda assegnata</h3>
  <form method="post" action="/trainer/clienti/${c.id}/genera"><button>Genera scheda dal profilo</button></form>
  ${p ? planHtml(p, c.sesso, false) : '<p>Nessuna scheda generata.</p>'}
  <h4>Modifica scheda (testo)</h4><form method="post" action="/trainer/clienti/${c.id}/scheda-testo"><label>Testo scheda<textarea name="testo" rows="12">${esc(p && p.testoLibero ? p.testoLibero : planToText(p))}</textarea></label><button class="sec">Salva testo scheda</button></form></div>
  <div class="card"><h3>Allenamenti registrati dal cliente</h3>${logs.length ? logs.map(l => `<p>${esc(l.data)} — ${esc(l.testo)} ${l.carichi ? '· Carichi: ' + esc(l.carichi) : ''}</p>`).join('') : '<p>Nessun allenamento registrato.</p>'}</div>
  <div class="card"><h3>Misure del cliente</h3>${meas.length ? meas.map(m => `<p>${esc(m.data)} — Peso: ${esc(m.peso)} kg · Massa grassa: ${esc(m.massa)}%</p>`).join('') : '<p>Nessuna misura registrata.</p>'}</div>
  <div class="card"><h3>Messaggi</h3>${msgs.length ? msgs.map(m => `<p><strong>${m.da === 'cliente' ? 'Cliente' : 'Trainer'}:</strong> ${esc(m.testo)} <small>(${esc(m.data)})</small></p>`).join('') : '<p>Nessun messaggio.</p>'}
  <form method="post" action="/trainer/clienti/${c.id}/messaggio"><label>Rispondi al cliente<textarea name="testo" required rows="3"></textarea></label><button>Invia risposta</button></form></div>`, 'Trainer');
}
function clientHome(c) {
  const p = db.plans[c.id];
  const msgs = db.messages.filter(m => m.clientId === c.id).slice().reverse();
  return layout('La mia scheda', `<div class="card"><h2>Ciao ${esc(c.nome)}!</h2><p>Questa è la tua area personale: vedi solo la tua scheda.</p></div>
  ${planHtml(p, c.sesso, true)}
  <div class="card"><h3>Registra un allenamento</h3><form method="post" action="/app/allenamento"><label>Cosa hai allenato<input name="testo" required placeholder="Es. Giorno 1 completato"></label><label>Carichi usati<input name="carichi" placeholder="Es. Panca 40 kg, Squat 60 kg"></label><button>Salva allenamento</button></form></div>
  <div class="card"><h3>Registra le misure</h3><form method="post" action="/app/misure"><div class="row"><div><label>Peso (kg)<input name="peso"></label></div><div><label>Massa grassa %<input name="massa"></label></div></div><button>Salva misure</button></form></div>
  <div class="card"><h3>Messaggi con il trainer</h3>${msgs.length ? msgs.map(m => `<p><strong>${m.da === 'cliente' ? 'Tu' : 'Trainer'}:</strong> ${esc(m.testo)} <small>(${esc(m.data)})</small></p>`).join('') : '<p>Nessun messaggio.</p>'}
  <form method="post" action="/app/messaggio"><label>Scrivi al trainer<textarea name="testo" required rows="3"></textarea></label><button>Invia</button></form></div>`, c.nome + ' ' + c.cognome);
}

/* ---------- Routing ---------- */
function parseBody(req) {
  return new Promise(res => { let s = ''; req.on('data', d => { s += d; if (s.length > 1e6) req.destroy(); }); req.on('end', () => res(Object.fromEntries(new URLSearchParams(s)))); });
}
function cookies(req) { const o = {}; (req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = p.slice(i + 1).trim(); }); return o; }
function session(req) { const t = cookies(req).sid; return t ? sessions.get(t) : null; }
function send(res, codeStatus, html, headers) { res.writeHead(codeStatus, Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, headers || {})); res.end(html); }
function redirect(res, url, cookie) { const h = { Location: url }; if (cookie) h['Set-Cookie'] = cookie; res.writeHead(302, h); res.end(); }
function setSession(res, url, data) { const t = newSession(data); redirect(res, url, `sid=${t}; HttpOnly; Path=/; SameSite=Lax`); }

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const pth = u.pathname; const s = session(req);
  try {
    if (pth === '/') return send(res, 200, homePage());
    if (pth === '/privacy') return send(res, 200, layout('Privacy', PRIVACY, ''));
    if (pth === '/logout') { const t = cookies(req).sid; if (t) sessions.delete(t); return redirect(res, '/'); }
    if (pth === '/login' && req.method === 'GET') return send(res, 200, trainerLogin());
    if (pth === '/login' && req.method === 'POST') { const b = await parseBody(req); if (b.password === TRAINER_PASSWORD) return setSession(res, '/trainer', { role: 'trainer' }); return send(res, 401, trainerLogin('Password non corretta.')); }
    if (pth === '/cliente' && req.method === 'GET') return send(res, 200, clientLogin());
    if (pth === '/cliente' && req.method === 'POST') { const b = await parseBody(req); const c = db.clients.find(x => x.codice === String(b.codice || '').trim().toUpperCase()); if (c) return setSession(res, '/app', { role: 'client', clientId: c.id }); return send(res, 401, clientLogin('Codice invito non valido.')); }

    if (pth.startsWith('/trainer')) {
      if (!s || s.role !== 'trainer') return redirect(res, '/login');
      if (pth === '/trainer' && req.method === 'GET') return send(res, 200, trainerHome());
      if (pth === '/trainer/clienti' && req.method === 'POST') { const b = await parseBody(req); const c = Object.assign({ id: id(), codice: code() }, readClientForm(b)); db.clients.push(c); saveDb(); return redirect(res, '/trainer/clienti/' + c.id); }
      const m = pth.match(/^\/trainer\/clienti\/([a-z0-9]+)(\/(codice|elimina|genera|scheda-testo|messaggio))?$/);
      if (m) {
        const c = db.clients.find(x => x.id === m[1]); if (!c) return send(res, 404, layout('Non trovato', '<div class="card">Cliente non trovato.</div>', 'Trainer'));
        const act = m[3];
        if (!act && req.method === 'GET') { db.messages.forEach(x => { if (x.clientId === c.id && x.da === 'cliente') x.letto = true; }); saveDb(); return send(res, 200, trainerClient(c)); }
        if (!act && req.method === 'POST') { Object.assign(c, readClientForm(await parseBody(req))); saveDb(); return redirect(res, '/trainer/clienti/' + c.id); }
        if (act === 'codice') { c.codice = code(); saveDb(); return redirect(res, '/trainer/clienti/' + c.id); }
        if (act === 'elimina') { db.clients = db.clients.filter(x => x.id !== c.id); delete db.plans[c.id]; db.logs = db.logs.filter(x => x.clientId !== c.id); db.measurements = db.measurements.filter(x => x.clientId !== c.id); db.messages = db.messages.filter(x => x.clientId !== c.id); saveDb(); return redirect(res, '/trainer'); }
        if (act === 'genera') { db.plans[c.id] = generatePlan(c); saveDb(); return redirect(res, '/trainer/clienti/' + c.id); }
        if (act === 'scheda-testo') { const b = await parseBody(req); const cur = db.plans[c.id] || generatePlan(c); cur.testoLibero = b.testo || ''; cur.riepilogo = (b.testo || '').split('\n')[0] || cur.riepilogo; db.plans[c.id] = cur; saveDb(); return redirect(res, '/trainer/clienti/' + c.id); }
        if (act === 'messaggio') { const b = await parseBody(req); if (b.testo) db.messages.push({ id: id(), clientId: c.id, da: 'trainer', testo: b.testo, data: today(), letto: true }); saveDb(); return redirect(res, '/trainer/clienti/' + c.id); }
      }
      return send(res, 404, layout('Non trovato', '<div class="card">Pagina non trovata.</div>', 'Trainer'));
    }

    if (pth.startsWith('/app')) {
      if (!s || s.role !== 'client') return redirect(res, '/cliente');
      const c = db.clients.find(x => x.id === s.clientId); if (!c) return redirect(res, '/cliente');
      if (pth === '/app' && req.method === 'GET') return send(res, 200, clientHome(c));
      const b = await parseBody(req);
      if (pth === '/app/allenamento') { if (b.testo) db.logs.push({ id: id(), clientId: c.id, data: today(), testo: b.testo, carichi: b.carichi || '' }); saveDb(); return redirect(res, '/app'); }
      if (pth === '/app/misure') { db.measurements.push({ id: id(), clientId: c.id, data: today(), peso: b.peso || '', massa: b.massa || '' }); saveDb(); return redirect(res, '/app'); }
      if (pth === '/app/messaggio') { if (b.testo) db.messages.push({ id: id(), clientId: c.id, da: 'cliente', testo: b.testo, data: today(), letto: false }); saveDb(); return redirect(res, '/app'); }
      return send(res, 404, layout('Non trovato', '<div class="card">Pagina non trovata.</div>', c.nome));
    }
    return send(res, 404, layout('Non trovato', '<div class="card"><h2>Pagina non trovata</h2><p><a href="/">Torna alla home</a></p></div>', ''));
  } catch (e) { console.error(e); return send(res, 500, layout('Errore', '<div class="card"><p class="err">Errore interno del server.</p></div>', '')); }
});
if (require.main === module) server.listen(PORT, () => console.log('Schede Palestra Trainer-Clienti in ascolto sulla porta ' + PORT));
module.exports = server;
