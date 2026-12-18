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

function emptyDb() { return { clients: [], plans: {}, planHistory: {}, mealPlans: {}, mealHistory: {}, logs: [], measurements: [], messages: [] }; }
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
/* Il cliente non deve mai sapere come sono stati creati scheda e piano alimentare:
   lato cliente si rimuove ogni riferimento all'AI, anche dai dati gia salvati.
   Lato trainer resta tutto visibile (pulsanti, istruzioni, schema con (AI)). */
function menzionaAI(t) {
  const x = String(t == null ? '' : t);
  return /\bAI\b|A\.I\./.test(x) || /intelligenza artificiale|chat\s*gpt|\bgroq\b|\bopenai\b|generat\w*\s+automaticamente|modello linguistico|algoritmo di generazione/i.test(x);
}
function testoCliente(t) {
  if (!t) return '';
  return String(t).split(/(?<=[.!?])\s+/).filter(fr => fr.trim() && !menzionaAI(fr)).join(' ').trim();
}
function titoloCliente(t, fallback) {
  const x = String(t == null ? '' : t).replace(/\(\s*AI\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
  return (x && !menzionaAI(x)) ? x : fallback;
}
function exCliente(e) {
  const c = Object.assign({}, e);
  c.nome = titoloCliente(e.nome, e.nome || '');
  c.muscolo = titoloCliente(e.muscolo, e.muscolo || '');
  c.note = testoCliente(e.note);
  c.errore = testoCliente(e.errore);
  if (Array.isArray(e.indicazioni)) c.indicazioni = e.indicazioni.map(testoCliente).filter(Boolean);
  return c;
}

/* ---------- Database esercizi (deterministico) ---------- */
const EX = [
  { n: 'Squat', m: 'Quadricipiti e glutei', g: 'gambe', eq: 'completa', lv: 2, cues: ['Piedi alla larghezza delle spalle, punte leggermente fuori', 'Schiena neutra e petto aperto', 'Scendi fino a cosce parallele al suolo'], err: 'Ginocchia che crollano verso l\u2019interno' },
  { n: 'Stacchi da terra', m: 'Femorali, glutei e schiena', g: 'gambe', eq: 'completa', lv: 3, cues: ['Bilanciere vicino alle tibie', 'Spingi il pavimento con i piedi', 'Schiena sempre neutra'], err: 'Curvare la schiena durante la salita' },
  { n: 'Affondi camminati', m: 'Quadricipiti e glutei', g: 'gambe', eq: 'bilanciere-manubri', lv: 1, cues: ['Passo lungo e busto dritto', 'Ginocchio in linea con il piede', 'Spingi dal tallone del piede avanti'], err: 'Passo troppo corto e busto in avanti' },
  { n: 'Leg press', m: 'Quadricipiti e glutei', g: 'gambe', eq: 'completa', lv: 1, cues: ['Piedi centrati sulla pedana', 'Non bloccare le ginocchia in alto', 'Scendi in modo controllato'], err: 'Sollevare i glutei dallo schienale' },
  { n: 'Hip thrust', m: 'Glutei', g: 'gambe', eq: 'completa', lv: 1, cues: ['Mento leggermente retratto', 'Spingi dai talloni', 'Pausa di 1 secondo in alto'], err: 'Inarcare la schiena a fine movimento' },
  { n: 'Leg curl', m: 'Femorali', g: 'gambe', eq: 'completa', lv: 1, cues: ['Bacino aderente alla panca', 'Movimento lento in discesa', 'Piedi a martello'], err: 'Slanciare il peso' },
  { n: 'Calf allo step', m: 'Polpacci', g: 'gambe', eq: 'casa', lv: 1, cues: ['Escursione completa', 'Pausa in basso e in alto', 'Ginocchia quasi distese'], err: 'Rimbalzare a fine discesa' },
  { n: 'Distensioni su panca piana', m: 'Pettorali', g: 'spinta', eq: 'completa', lv: 2, cues: ['Scapole addotte e depresse', 'Bilanciere verso la parte bassa del petto', 'Piedi ben piantati a terra'], err: 'Far rimbalzare il bilanciere sul petto' },
  { n: 'Distensioni con manubri su panca piana', m: 'Pettorali', g: 'spinta', eq: 'bilanciere-manubri', lv: 1, cues: ['Manubri in linea con il petto', 'Gomiti a circa 45 gradi', 'Discesa controllata'], err: 'Allargare troppo i gomiti' },
  { n: 'Military press bilanciere', m: 'Deltoidi', g: 'spinta', eq: 'bilanciere-manubri', lv: 2, cues: ['Glutei e addome contratti', 'Spingi il bilanciere sopra la testa', 'Non inarcare la schiena'], err: 'Spingere con la schiena inarcata' },
  { n: 'Alzate laterali con manubri', m: 'Deltoidi laterali', g: 'spinta', eq: 'casa', lv: 1, cues: ['Gomiti leggermente flessi', 'Solleva fino all\u2019altezza delle spalle', 'Niente slanci col busto'], err: 'Usare carichi eccessivi e dondolare' },
  { n: 'French press con bilanciere', m: 'Tricipiti', g: 'spinta', eq: 'bilanciere-manubri', lv: 1, cues: ['Gomiti fermi e stretti', 'Scendi verso la fronte lentamente', 'Distendi senza aprire i gomiti'], err: 'Muovere le spalle durante l\u2019esecuzione' },
  { n: 'Push up', m: 'Pettorali e tricipiti', g: 'spinta', eq: 'casa', lv: 1, cues: ['Corpo in linea dalla testa ai talloni', 'Petto verso il pavimento', 'Addome sempre contratto'], err: 'Far cadere il bacino' },
  { n: 'Trazioni alla sbarra', m: 'Dorsali', g: 'trazione', eq: 'completa', lv: 3, cues: ['Presa poco oltre le spalle', 'Tira portando il petto alla sbarra', 'Discesa completa e controllata'], err: 'Dondolare per aiutarsi' },
  { n: 'Lat machine avanti', m: 'Dorsali', g: 'trazione', eq: 'completa', lv: 1, cues: ['Petto in fuori a inizio trazione', 'Barra verso la parte alta del petto', 'Non tirare dietro la nuca'], err: 'Aiutarsi con lo slancio del busto' },
  { n: 'Rematore con bilanciere', m: 'Dorsali e romboidi', g: 'trazione', eq: 'completa', lv: 2, cues: ['Schiena neutra a circa 45 gradi', 'Tira verso l\u2019ombelico', 'Stringi le scapole in alto'], err: 'Curvare la schiena' },
  { n: 'Rematore con manubrio', m: 'Dorsali', g: 'trazione', eq: 'bilanciere-manubri', lv: 1, cues: ['Ginocchio e mano sulla panca', 'Tira il manubrio verso il fianco', 'Busto fermo'], err: 'Ruotare il busto per sollevare di pi\u00f9' },
  { n: 'Curl in piedi con bilanciere', m: 'Bicipiti', g: 'trazione', eq: 'bilanciere-manubri', lv: 1, cues: ['Gomiti fermi ai fianchi', 'Niente slancio del busto', 'Discesa lenta'], err: 'Portare i gomiti in avanti' },
  { n: 'Curl con manubri alternato', m: 'Bicipiti', g: 'trazione', eq: 'casa', lv: 1, cues: ['Ruota il polso salendo', 'Gomiti aderenti al corpo', 'Controlla la discesa'], err: 'Dondolare il busto' },
  { n: 'Plank', m: 'Addome', g: 'core', eq: 'casa', lv: 1, cues: ['Corpo in linea', 'Glutei e addome contratti', 'Respira in modo regolare'], err: 'Far cadere il bacino' },
  { n: 'Crunch', m: 'Addome', g: 'core', eq: 'casa', lv: 1, cues: ['Solleva le scapole da terra', 'Mento lontano dal petto', 'Espira salendo'], err: 'Tirare il collo con le mani' },
  { n: 'Cyclette', m: 'Gambe e fiato', g: 'cardio', eq: 'completa', lv: 1, cues: ['Cadenza regolare', 'Respirazione controllata', 'Intensit\u00e0 progressiva'], err: 'Partire troppo forte e mollare' },
  { n: 'Camminata in salita su treadmill', m: 'Gambe e fiato', g: 'cardio', eq: 'completa', lv: 1, cues: ['Postura dritta, non appoggiarti', 'Passo regolare', 'Pendenza moderata'], err: 'Aggrapparsi ai corrimano' },
  { n: 'Circuito a corpo libero', m: 'Tutto il corpo', g: 'cardio', eq: 'casa', lv: 1, cues: ['Tecnica pulita anche da stanco', 'Recuperi brevi e regolari', 'Ritmo sostenibile'], err: 'Sacrificare la tecnica per la velocit\u00e0' },
];
const EQ_LEVEL = { 'casa': 0, 'bilanciere-manubri': 1, 'completa': 2 };
const TIPO_ORIG = { 'Leg curl': 'mono', 'Calf allo step': 'mono', 'Alzate laterali con manubri': 'mono', 'French press con bilanciere': 'mono', 'Curl in piedi con bilanciere': 'mono', 'Curl con manubri alternato': 'mono', 'Plank': 'mono', 'Crunch': 'mono' };
try { EX.forEach(e => { e.orig = 1; e.tipo = TIPO_ORIG[e.n] || 'multi'; }); const EXTRA = require('./exercises_db.json'); EXTRA.forEach(e => EX.push(e)); console.log('Esercizi in libreria: ' + EX.length); } catch (err) { console.error('Caricamento esercizi extra fallito', err); }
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
/* Schemi da trainer: serie/ripetizioni/recupero diversi per ruolo dell'esercizio
   (fondamentale, complementare, isolamento, core) in base all'obiettivo. */
const SCHEMI = {
  'forza':            { label: 'Forza',            principale: { sets: 5, reps: '3-5',   rest: '3 min' },     secondario: { sets: 4, reps: '6-8',   rest: '2 min' },      isolamento: { sets: 3, reps: '10-12', rest: '60-90 sec' }, core: { sets: 3, reps: '10-15', repsIso: '30-45 sec', rest: '60 sec' }, finisher: 0 },
  'massa':            { label: 'Massa',            principale: { sets: 4, reps: '6-10',  rest: '90-120 sec' }, secondario: { sets: 3, reps: '8-12',  rest: '60-90 sec' },  isolamento: { sets: 3, reps: '12-15', rest: '45-60 sec' }, core: { sets: 3, reps: '12-15', repsIso: '30-45 sec', rest: '45 sec' }, finisher: 0 },
  'definizione':      { label: 'Definizione',      principale: { sets: 4, reps: '8-12',  rest: '60-90 sec' },  secondario: { sets: 3, reps: '10-15', rest: '45-60 sec' },  isolamento: { sets: 3, reps: '15-20', rest: '30-45 sec' }, core: { sets: 3, reps: '15-20', repsIso: '40-60 sec', rest: '30-45 sec' }, finisher: 12 },
  'forza-massa':      { label: 'Forza + Massa',    principale: { sets: 5, reps: '5',     rest: '3 min' },      secondario: { sets: 4, reps: '8-10',  rest: '90 sec' },     isolamento: { sets: 3, reps: '10-15', rest: '60 sec' },    core: { sets: 3, reps: '12-15', repsIso: '30-45 sec', rest: '45 sec' }, finisher: 0 },
  'forza-definizione':{ label: 'Forza + Definizione', principale: { sets: 5, reps: '3-5', rest: '2-3 min' },   secondario: { sets: 3, reps: '8-10',  rest: '60-90 sec' },  isolamento: { sets: 3, reps: '12-15', rest: '45-60 sec' }, core: { sets: 3, reps: '12-15', repsIso: '30-45 sec', rest: '45 sec' }, finisher: 10 },
  'massa-definizione':{ label: 'Massa + Definizione', principale: { sets: 4, reps: '8-10', rest: '90 sec' },    secondario: { sets: 3, reps: '10-12', rest: '60 sec' },     isolamento: { sets: 3, reps: '12-15', rest: '45 sec' },    core: { sets: 3, reps: '15-20', repsIso: '40-60 sec', rest: '30-45 sec' }, finisher: 8 },
  'tutti':            { label: 'Misto completo',   principale: { sets: 4, reps: '5-8',   rest: '2 min' },      secondario: { sets: 3, reps: '8-12',  rest: '60-90 sec' },  isolamento: { sets: 3, reps: '12-15', rest: '45-60 sec' }, core: { sets: 3, reps: '12-15', repsIso: '30-45 sec', rest: '45 sec' }, finisher: 8 }
};
const GEN_EXCLUDE = /stretching|allungament|snatch|strappo|\bclean\b|jerk|slancio|pliometric|plyo|box jump|box skip|slitta|\bsled\b|tire|flip|circonduzion|tecnica di corsa|\bskip\b|halo|pirate|around the world|lancio|throw|\bcarry\b|farmer|yoke|atlas|\bkeg\b|sandbag|battle rope|windmill|turkish|get-up|muscle-up|muscle up|handstand|rope climb|bear crawl|inchworm|burpee|mountain climber|jumping|\bjump\b|\bhop\b|skater|agility|ladder|shadow|dietro il collo|dietro la nuca|lento dietro|in ginocchio|asciugamano|elastico|fitball|palla medica|medicine ball|bosu|\btrx\b|suspension|salti|balzi|\bsalto\b|velocit|carioca|scivolament|accelerazione|sprint|shuffle|tocco delle punte|jammer|svend|see-saw|iron cross|\bstretch\b|circus|tecnica di|collo con disco|para press|rickshaw|car drivers|rotazioni con disco|con partner|manuali in posizione|pistol|automassaggio|balance|retroversione|frankenstein|anti-gravity|guillotine|scaption/i;
const GEN_EXCLUDE_SLUG = /stretch|jump|hop|bound|skip|sprint|shuffle|snatch|clean|jerk|throw|slam|toss|flip|carry|sandbag|yoke|atlas|keg|sled|tire|climb|crawl|burpee|mountain|windmill|turkish|get_up|muscle_up|handstand|plyo|depth|tuck|skater|ladder|cone|agility|shadow|boxing|swim|drill|jammer|svend|see.saw|iron_cross|axle|pinch|car_deadlift|behind|speed_|_speed|quick|carioca|wall_|toe_touch/i;
const genOk = e => !GEN_EXCLUDE.test(e.n) && !(e.f && GEN_EXCLUDE_SLUG.test(e.f));
/* Esperienza cliente: neofita / intermedio (~1 anno) / 2-4 anni / avanzato (5+ anni).
   expLevel 2.5 = intermedio-avanzato: esercizi di livello 3 come l'avanzato,
   +1 serie solo sul fondamentale, stesso numero di esercizi dell'intermedio. */
const ESPERIENZA_TESTO = { 'neofita': 'neofita (ha appena iniziato)', 'intermedio': 'circa 1 anno di allenamento', '2-4anni': '2-4 anni di allenamento', 'avanzato': '5 anni o pi\u00f9 di allenamento' };
function esperienzaTesto(c) { return ESPERIENZA_TESTO[c && c.esperienza] || ESPERIENZA_TESTO.neofita; }
function expLevel(c) { return c && c.esperienza === 'avanzato' ? 3 : c && c.esperienza === '2-4anni' ? 2.5 : c && c.esperienza === 'intermedio' ? 2 : 1; }
function generatePlan(c) {
  const days = Math.min(6, Math.max(1, parseInt(c.giorni, 10) || 3));
  const expLv = expLevel(c);
  const mix = { forza: num(c.forza, 0), ipertrofia: num(c.ipertrofia, 50), definizione: num(c.definizione, 0) };
  const sch = SCHEMI[c.obiettivo] || SCHEMI[schemeFor(mix).label === 'Forza' ? 'forza' : schemeFor(mix).label === 'Definizione' ? 'definizione' : 'massa'];
  const splits = days <= 2 ? [['gambe', 'spinta', 'core'], ['trazione', 'gambe', 'core']]
    : days === 3 ? [['spinta', 'core'], ['gambe'], ['trazione', 'core']]
    : days === 4 ? [['spinta'], ['gambe'], ['trazione'], ['gambe', 'core']]
    : [['spinta'], ['gambe'], ['trazione'], ['gambe'], ['spinta', 'trazione', 'core'], ['gambe', 'cardio']];
  const perDay = Math.max(3, Math.min(7, Math.round((parseInt(c.durata, 10) || 60) / 15) + Math.floor(expLv) - 1));
  const planDays = [];
  const schemeForRole = (role, e) => {
    const s = Object.assign({}, sch[role]);
    if (role === 'core' && e && (e.iso || /plank|vacuum|hollow|isometric/i.test(e.n || e.nome || '')) && s.repsIso) s.reps = s.repsIso;
    if (expLv === 1 && role === 'principale') { s.sets = Math.max(3, s.sets - 1); if (['forza', 'forza-massa', 'forza-definizione', 'tutti'].includes(c.obiettivo)) s.reps = '5'; }
    if (expLv === 3 && (role === 'principale' || role === 'secondario')) s.sets += 1;
    if (expLv === 2.5 && role === 'principale') s.sets += 1;
    return s;
  };
  for (let d = 0; d < days; d++) {
    const groups = splits[d % splits.length];
    const mainGroups = groups.filter(g => g !== 'core' && g !== 'cardio');
    const hasCore = groups.includes('core');
    const hasCardio = groups.includes('cardio');
    const coreQ = hasCore ? (perDay >= 6 ? 2 : 1) : 0;
    const rest = Math.max(mainGroups.length, perDay - coreQ - (hasCardio ? 1 : 0));
    const quota = {};
    mainGroups.forEach((g, i) => { quota[g] = Math.floor(rest / mainGroups.length) + (i < rest % mainGroups.length ? 1 : 0); });
    const picked = []; // {e, role, gi}
    const used = new Set();
    const seedFor = g => { let seed = 0; const sk = (c.nome || '') + (c.cognome || '') + d + g; for (let i = 0; i < sk.length; i++) seed = (seed * 31 + sk.charCodeAt(i)) >>> 0; return seed; };
    const rotate = (list, seed) => list.length ? list.slice(seed % list.length).concat(list.slice(0, seed % list.length)) : list;
    mainGroups.forEach((g, gi) => {
      const q = quota[g];
      const cand = EX.filter(e => e.g === g && eqOk(e, c.attrezzatura) && e.lv <= (expLv >= 2.5 ? 3 : 2) && genOk(e));
      if (!cand.length || q < 1) return;
      const seed = seedFor(g);
      const armKind = g === 'spinta' ? 'tricip' : g === 'trazione' ? 'bicip' : null;
      const nIso = q >= 5 ? 2 : q >= 3 ? 1 : (armKind ? 1 : 0);
      const nSec = Math.max(0, q - 1 - nIso);
      const tier = e => e.eq === 'completa' ? 2 : e.eq === 'bilanciere-manubri' ? 1 : 0;
      const byTier = list => rotate(list.filter(e => tier(e) >= 1), seed).concat(rotate(list.filter(e => tier(e) === 0), seed));
      const fondAll = cand.filter(e => e.orig && e.tipo !== 'mono');
      const fond = fondAll.filter(e => tier(e) >= 1).length ? fondAll.filter(e => tier(e) >= 1) : fondAll;
      const multi = byTier(cand.filter(e => e.tipo !== 'mono'));
      const mono = byTier(cand.filter(e => e.tipo === 'mono'));
      const take = (list, role) => { const e = list.find(x => !used.has(x.n)); if (e) { used.add(e.n); picked.push({ e, role, gi }); return true; } return false; };
      // 1) fondamentale: il multiarticolare principale del gruppo
      if (!take(fond.length ? rotate(fond, seed) : multi, 'principale')) take(multi, 'principale');
      // 2) complementari multiarticolari
      for (let i = 0; i < nSec; i++) { if (!take(multi, 'secondario')) take(mono, 'secondario'); }
      // 3) isolamento: braccia riservate nei giorni di spinta/trazione
      for (let i = 0; i < nIso; i++) {
        let done = false;
        if (armKind && i === 0) done = take(mono.filter(e => (e.m || '').toLowerCase().split(',')[0].includes(armKind)), 'isolamento');
        if (!done && !take(mono, 'isolamento')) take(multi, 'isolamento');
      }
    });
    if (hasCore) {
      const cand = EX.filter(e => e.g === 'core' && eqOk(e, c.attrezzatura) && e.lv <= (expLv >= 2.5 ? 3 : 2) && genOk(e));
      const seed = seedFor('core');
      const fond = cand.filter(e => e.orig);
      const list = rotate(fond, seed).concat(rotate(cand.filter(e => !e.orig), seed));
      for (let i = 0; i < coreQ; i++) { const e = list.find(x => !used.has(x.n)); if (e) { used.add(e.n); picked.push({ e, role: 'core', gi: 90 }); } }
    }
    const roleOrder = { principale: 0, secondario: 1, isolamento: 2, core: 3 };
    picked.sort((a, b) => roleOrder[a.role] - roleOrder[b.role] || a.gi - b.gi);
    const exs = picked.map(({ e, role }) => { const s = schemeForRole(role, e); return { nome: e.n, muscolo: e.m, serie: s.sets, ripetizioni: s.reps, recupero: s.rest, note: e.cues[0], errore: e.err, indicazioni: e.cues, foto: e.f || null, tipo: e.tipo || 'multi' }; });
    const finMin = hasCardio ? 10 : sch.finisher;
    if (finMin) {
      const cardio = EX.find(e => e.g === 'cardio' && eqOk(e, c.attrezzatura));
      if (cardio && !exs.find(x => x.nome.startsWith(cardio.n))) exs.push({ nome: cardio.n + ' (finisher ' + finMin + ' min)', muscolo: cardio.m, serie: 1, ripetizioni: finMin + ' min', recupero: '-', note: cardio.cues[0], errore: cardio.err, indicazioni: cardio.cues, foto: cardio.f || null });
    }
    planDays.push({ giorno: 'Giorno ' + (d + 1), focus: groups.join(' + '), esercizi: exs });
  }
  const p0 = schemeForRole('principale'), s0 = schemeForRole('secondario'), i0 = schemeForRole('isolamento');
  return {
    generataIl: today(), schema: sch.label,
    riepilogo: `Scheda per ${c.nome} ${c.cognome} — obiettivo: ${sch.label.toLowerCase()}, ${days} giorni a settimana, livello ${esperienzaTesto(c)}. Schema da trainer: fondamentali ${p0.sets} serie da ${p0.reps} ripetizioni con recupero ${p0.rest}; complementari ${s0.sets} serie da ${s0.reps} con recupero ${s0.rest}; isolamento ${i0.sets} serie da ${i0.reps} con recupero ${i0.rest}${sch.finisher ? '; finisher cardio ' + sch.finisher + ' minuti a fine seduta' : ''}. Esercizi in ordine: prima i fondamentali pesanti, poi i complementari, infine isolamento e core. Progressioni ${c.sesso === 'femminile' ? 'con incrementi di carico piccoli sulla parte superiore e recuperi leggermente pi\u00f9 brevi nel lavoro accessorio' : 'con incrementi di carico regolari quando completi tutte le ripetizioni con tecnica pulita'}.`,
    giorni: planDays
  };
}
function parsePiramidale(v) { const parts = Array.isArray(v) ? v : String(v == null ? '' : v).split(/[-/,\s;]+/).filter(Boolean); if (parts.length < 2 || parts.length > 6) return null; const nums = parts.map(x => parseInt(x, 10)); if (nums.some(n => !(n >= 1 && n <= 100))) return null; return nums; }
function pirSeq(e) { return e ? parsePiramidale(e.piramidale) : null; }
function pirTesto(e, inSup) { const s = pirSeq(e); return s ? ' + PIRAMIDALE ' + s.join('-') + ' (serie piramidali: ' + s.join(', ') + ' ripetizioni, ' + (inSup ? 'pausa solo a fine giro della superserie' : 'pausa di ' + (e.recupero || '2 min') + ' tra le serie') + ', a ogni serie aumenta il carico)' : ''; }
function stripTesto(e, inSup) { return stripPassiTesto(e, inSup); }
function planToText(p) {
  if (!p) return '';
  const lines = [p.riepilogo || ''];
  (p.giorni || []).forEach(g => {
    lines.push('', g.giorno + ' — ' + g.focus);
    let i = 0;
    while (i < g.esercizi.length) {
      const grp = [g.esercizi[i]];
      if (g.esercizi[i].super) { let j = i + 1; while (j < g.esercizi.length && g.esercizi[j].super === g.esercizi[i].super) grp.push(g.esercizi[j++]); i = j; }
      else { let j = i + 1; while (j < g.esercizi.length && g.esercizi[j].conSopra) grp.push(g.esercizi[j++]); i = j; }
      if (grp.length > 1) {
        lines.push('SUPERSERIE (esercizi uno dopo l\'altro, senza pausa tra un esercizio e l\'altro):');
        grp.forEach(e => lines.push('- ' + e.nome + ' (' + e.muscolo + '): ' + (e.stripping ? stripTesto(e, true) : e.serie + ' serie x ' + e.ripetizioni + ' ripetizioni' + pirTesto(e, true))));
        lines.push('  Pausa: ' + pausaSuperserie(grp) + ' solo dopo aver completato tutti gli esercizi della superserie, poi ripeti il giro.');
      } else {
        const e = grp[0];
        lines.push('- ' + e.nome + ' (' + e.muscolo + '): ' + (e.stripping ? stripTesto(e, false) : e.serie + ' serie x ' + e.ripetizioni + ' ripetizioni, recupero ' + e.recupero + pirTesto(e, false)));
      }
    }
  });
  return lines.join('\n');
}
const GROQ_KEY = process.env.GROQ_API_KEY || '';
const OPENAI_KEY = process.env.OPENAI_API_KEY || '';
const AI_KEY = GROQ_KEY || OPENAI_KEY;
const AI_BASE = GROQ_KEY ? (process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1') : 'https://api.openai.com/v1';
const AI_MODELS = GROQ_KEY ? ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'] : ['gpt-4o-mini'];
function emptyPlan(c) {
  const days = Math.min(6, Math.max(1, parseInt(c.giorni, 10) || 3));
  const giorni = [];
  for (let i = 0; i < days; i++) giorni.push({ giorno: 'Giorno ' + (i + 1), focus: 'Da definire', esercizi: [] });
  return { generataIl: today(), schema: 'Manuale', riepilogo: 'Scheda personalizzata preparata dal tuo trainer per ' + c.nome + ' ' + c.cognome + '.', giorni };
}
function aiRetryMs(msg, headers) {
  const ra = headers && headers.get && headers.get('retry-after');
  if (ra && !isNaN(parseFloat(ra))) return Math.round(parseFloat(ra) * 1000);
  const m = String(msg || '').match(/try again in\s+([\d.]+)\s*(ms|s|m)\b/i);
  if (m) { const v = parseFloat(m[1]); return Math.round(m[2].toLowerCase() === 'ms' ? v : m[2].toLowerCase() === 'm' ? v * 60000 : v * 1000); }
  return 20000;
}
async function aiChatJSON(prompt, maxTokens, models, opts) {
  opts = opts || {};
  const base = (models && models.length) ? models : AI_MODELS;
  const seq = [base[0], base[1] || AI_MODELS.find(m => m !== base[0]) || base[0], base[0]];
  const inizio = Date.now();
  let lastStatus = 0, lastErr = '';
  for (let tentativo = 0; tentativo < seq.length; tentativo++) {
    const model = seq[tentativo];
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    try {
      const body = { model, temperature: (opts.temperature != null ? opts.temperature : 0.7), max_tokens: maxTokens, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: opts.system || 'Rispondi solo con JSON valido, senza markdown.' }, { role: 'user', content: prompt }] };
      // reasoning 'low': con prompt scheda ~5900 token + max_tokens 1500 si e' gia' vicini
      // al limite Groq free di 8000 TPM; 'medium' rischierebbe JSON troncato/413.
      // La fedelta' alle istruzioni la garantiscono prompt vincolante + validazione server.
      if (GROQ_KEY) body.reasoning_effort = 'low';
      const r = await fetch(AI_BASE + '/chat/completions', {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + AI_KEY },
        body: JSON.stringify(body)
      });
      lastStatus = r.status;
      if (!r.ok) {
        try { const e = await r.json(); lastErr = (e.error && e.error.message) || ''; } catch (e) {}
        if (r.status === 413) break;
        if (r.status === 429 && tentativo < seq.length - 1) {
          const attesa = Math.min(aiRetryMs(lastErr, r.headers) + 1500, 70000);
          if (Date.now() - inizio + attesa > 100000) break;
          await new Promise(res => setTimeout(res, attesa));
          continue;
        }
        continue;
      }
      const data = await r.json();
      const txt = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!txt) { lastErr = 'risposta vuota'; continue; }
      return JSON.parse(txt);
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Servizio AI: tempo scaduto');
      if (e instanceof SyntaxError) throw new Error('Servizio AI: risposta non valida');
      lastErr = e.message || '';
    } finally { clearTimeout(timer); }
  }
  if (lastStatus === 429) { const err = new Error('L\u2019AI \u00e8 momentaneamente al limite gratuito: riprova tra un minuto.'); err.status = 429; throw err; }
  const err = new Error('Servizio AI: risposta ' + (lastStatus || 'non riuscita') + (lastErr ? ' \u2014 ' + lastErr : ''));
  err.status = lastStatus;
  throw err;
}
/* ---------- Ordini del trainer: estrazione vincoli + validazione server ----------
   Le istruzioni scritte dal trainer comandano davvero: vengono messe in testa e in
   coda al prompt, i vincoli duri (giorni, esercizi vietati/richiesti, tecniche,
   muscolo 2 volte) vengono estratti dal testo e la scheda generata viene
   controllata e riparata lato server se l'AI li ha ignorati. */
function normTxt(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['\u2019]/g, ' '); }
const TERMINI_ESERCIZIO = [
  ['hip thrust', /hip\s*thrust/], ['leg press', /leg\s*press/], ['leg extension', /leg\s*extension/],
  ['leg curl', /leg\s*curl/], ['lat machine', /lat\s*machine/], ['hack squat', /hack\s*squat/],
  ['squat', /\bsquat\b/], ['stacchi', /\bstacc\w*/], ['panca', /\bpanca\b/], ['trazioni', /\btrazion\w*/],
  ['rematore', /\bremator\w*/], ['affondi', /\baffond\w*/], ['military press', /military|lento avanti/],
  ['alzate laterali', /alzate laterali/], ['french press', /french press/], ['push up', /push\s*-?\s*up|piegamenti/],
  ['curl', /\bcurl\b/], ['plank', /\bplank\b/], ['crunch', /\bcrunch\b/], ['dip', /\bdips?\b/],
  ['calf', /\bcalf\b|polpacci allo step/], ['croci', /\bcroci\b/], ['pullover', /pullover/],
  ['shrug', /shrug|scrollate/], ['good morning', /good morning/], ['glutei machine', /glutei machine/],
  ['chest press', /chest press/], ['shoulder press', /shoulder press/], ['pulley', /pulley/],
  ['crossover', /crossover|croci ai cavi/], ['step up', /step\s*-?\s*up/], ['nordic', /nordic/]
];
const MUSCOLI_FREQ = [
  ['petto', /pett\w*|pettoral\w*/, 'pettorali'], ['schiena', /schiena|dorsal\w*/, 'dorsali'],
  ['gambe', /gambe/, 'quadricipiti|femorali|glutei'], ['spalle', /spalle|deltoid\w*/, 'deltoidi'],
  ['bicipiti', /bicipit\w*/, 'bicipiti'], ['tricipiti', /tricipit\w*/, 'tricipiti'],
  ['glutei', /glutei/, 'glutei'], ['polpacci', /polpacc\w*/, 'polpacci'],
  ['addome', /addom\w*/, 'addome'], ['femorali', /femoral\w*/, 'femorali'],
  ['quadricipiti', /quadricipit\w*/, 'quadricipiti']
];
const NUM_PAROLE = { uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6 };
function estraiVincoli(istruzioni) {
  const v = { giorni: 0, vietati: [], richiesti: [], tecniche: [], muscoliFreq: [] };
  const testo = normTxt(istruzioni);
  if (!testo.trim()) return v;
  // Giorni richiesti: "4 giorni", "tre sedute", "3 volte a settimana" (ma non "petto 2 volte")
  let m = testo.match(/\b([1-6]|uno|una|due|tre|quattro|cinque|sei)\s+(giorni|sedute|allenamenti)\b/);
  if (!m) {
    const re = /\b([1-6]|due|tre|quattro|cinque|sei)\s+volte\s+(a|alla|per)\s+settimana\b/g; let mm;
    while ((mm = re.exec(testo))) {
      const prima = testo.slice(Math.max(0, mm.index - 25), mm.index);
      if (!MUSCOLI_FREQ.some(x => x[1].test(prima))) { m = mm; break; }
    }
  }
  if (m) v.giorni = Math.min(6, Math.max(1, parseInt(m[1], 10) || NUM_PAROLE[m[1]] || 0));
  // Muscolo da allenare N volte
  MUSCOLI_FREQ.forEach(([nome, re, chiave]) => {
    const mm = testo.match(new RegExp('(?:' + re.source + ')[^.]{0,20}?\\b([2-4]|due|tre|quattro)\\s+volte\\b'));
    if (mm) v.muscoliFreq.push({ nome, chiave, volte: parseInt(mm[1], 10) || NUM_PAROLE[mm[1]] });
  });
  // Tecniche richieste (con eventuale esercizio nominato nella stessa frase)
  const frasi = testo.split(/[.;\n]/);
  // Esercizio bersaglio di una tecnica: quello nominato subito dopo la parola
  // chiave (o subito prima, es. "leg extension con stripping"), non il primo della frase.
  const esercizioVicino = (fr, kwIdx) => {
    // Solo il segmento della tecnica: da dopo la parola chiave alla virgola o alla
    // tecnica successiva; se vuoto, il segmento prima (es. "leg extension con stripping").
    const resto = fr.slice(kwIdx);
    const fineRel = resto.slice(12).search(/,|;|superserie|stripping|piramidal/); const fine = fineRel >= 0 ? fineRel + 12 : -1;
    const segmentoDopo = resto.slice(0, fine > 0 ? fine : 90);
    for (const [term, re] of TERMINI_ESERCIZIO) if (re.test(segmentoDopo)) return term;
    const prima = fr.slice(Math.max(0, fr.lastIndexOf(',', kwIdx) + 1), kwIdx);
    let best = null, bestIdx = -1;
    TERMINI_ESERCIZIO.forEach(([term, re]) => { const i = prima.search(re); if (i > bestIdx) { bestIdx = i; best = term; } });
    return best;
  };
  frasi.forEach(fr => {
    let kw = fr.search(/superserie|super serie|superset/);
    if (kw >= 0) {
      const g = fr.slice(kw).match(/giorno\s+([1-6])/) || fr.match(/giorno\s+([1-6])/);
      v.tecniche.push({ tipo: 'superset', esercizio: esercizioVicino(fr, kw), giorno: g ? parseInt(g[1], 10) : 0 });
    }
    kw = fr.search(/stripping|drop\s*set/);
    if (kw >= 0) {
      const dopo = fr.slice(kw, kw + 80);
      const carico = dopo.match(/(\d+(?:[.,]\d+)?)\s*kg/) || fr.match(/(\d+(?:[.,]\d+)?)\s*kg/);
      const scalate = fr.match(/(\d)\s+scalate/);
      const calo = fr.match(/(\d{1,2})\s*%/);
      const seqM = fr.match(/\b(\d{1,3}(?:\s*[-/]\s*\d{1,3}){1,4})\b/);
      const sequenza = seqM ? parsePiramidale(seqM[1]) : null;
      const giriM = fr.match(/\b([1-6]|uno|una|due|tre|quattro|cinque|sei)\s+giri\b/) || fr.match(/ripet\w*\s+(?:lo stripping\s+)?([1-6]|due|tre|quattro|cinque|sei)\s+volte\b/);
      const pausaM = fr.match(/(?:pausa|recupero)\s*(?:di\s*)?(\d+(?:[.,]\d+)?)\s*(min|sec|secondi|minuti)/) || fr.match(/(\d+(?:[.,]\d+)?)\s*(min|sec|secondi|minuti)\s*(?:di\s*)?(?:pausa|recupero)/);
      const pausa = pausaM ? (pausaM[1].replace(',', '.') + ' ' + (pausaM[2].startsWith('min') ? 'min' : 'sec')) : '';
      v.tecniche.push({ tipo: 'stripping', esercizio: esercizioVicino(fr, kw), carico: carico ? carico[1].replace(',', '.') : '', scalate: sequenza ? sequenza.length - 1 : (scalate ? parseInt(scalate[1], 10) : 2), calo: calo ? parseInt(calo[1], 10) : 25, sequenza, giri: giriM ? (parseInt(giriM[1], 10) || NUM_PAROLE[giriM[1]] || 0) : 0, pausa });
    }
    kw = fr.search(/piramidal/);
    if (kw >= 0) {
      const dopo = fr.slice(kw, kw + 90);
      const seq = dopo.match(/\b\d{1,3}(?:\s*[-/]\s*\d{1,3}){1,5}\b/) || fr.match(/\b\d{1,3}(?:\s*[-/]\s*\d{1,3}){1,5}\b/);
      const rec = dopo.match(/recupero\s*(?:di\s*)?(\d+(?:[.,]\d+)?)\s*(min|sec)/) || dopo.match(/(\d+(?:[.,]\d+)?)\s*(min|sec)\s*(?:di\s*)?recupero/);
      v.tecniche.push({ tipo: 'piramidale', esercizio: esercizioVicino(fr, kw), sequenza: seq ? parsePiramidale(seq[0]) : [10, 8, 6], recupero: rec ? (rec[1].replace(',', '.') + ' ' + rec[2]) : '2 min' });
    }
  });
  // Esercizi vietati / richiesti: polarita' dalle parole prima della menzione
  const NEG = /\b(niente|no|evita|evitare|senza|non|vietat\w*|escludi|escludere|togli|toglier\w*|elimina|eliminare|bandit\w*)\b[^,;]{0,25}$/;
  const POS = /\b(metti|mettere|includi|includere|inserisci|inserire|aggiungi|aggiungere|voglio|usa|usare|fai|deve esserci|obbligatori\w*|sempre|con)\b[^,;]{0,25}$/;
  TERMINI_ESERCIZIO.forEach(([term, re]) => {
    const gre = new RegExp(re.source, 'g'); let mm;
    while ((mm = gre.exec(testo))) {
      const prima = testo.slice(Math.max(0, mm.index - 45), mm.index);
      if (NEG.test(prima)) { if (!v.vietati.includes(term)) v.vietati.push(term); }
      else if (POS.test(prima) || v.tecniche.some(t => t.esercizio === term)) { if (!v.richiesti.includes(term)) v.richiesti.push(term); }
    }
  });
  // Nomi esatti di libreria nominati (es. "delts machine"): richiesti/vietati uguale
  EX.forEach(e => {
    const n = normTxt(e.n);
    if (n.length < 8) return;
    const idx = testo.indexOf(n);
    if (idx < 0) return;
    const prima = testo.slice(Math.max(0, idx - 45), idx);
    if (NEG.test(prima)) { if (!v.vietati.includes(e.n)) v.vietati.push(e.n); }
    else if (POS.test(prima)) { if (!v.richiesti.includes(e.n)) v.richiesti.push(e.n); }
  });
  v.richiesti = v.richiesti.filter(r => !v.vietati.includes(r));
  return v;
}
function termineRegex(term) {
  const t = TERMINI_ESERCIZIO.find(x => x[0] === term);
  return t ? t[1] : new RegExp(normTxt(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}
function esercizioVietato(nome, vincoli) { return vincoli.vietati.some(t => termineRegex(t).test(normTxt(nome))); }
function trovaInLibreria(term) {
  const re = termineRegex(term);
  const esatti = EX.filter(e => normTxt(e.n) === normTxt(term));
  if (esatti.length) return esatti[0];
  const cand = EX.filter(e => re.test(normTxt(e.n)));
  cand.sort((a, b) => (b.orig || 0) - (a.orig || 0) || a.n.length - b.n.length);
  return cand[0] || null;
}
function mkExDaLib(lib, sch) {
  return { nome: lib.n, muscolo: lib.m, serie: sch.sets, ripetizioni: sch.reps, recupero: sch.rest, note: (lib.cues && lib.cues[0]) || '', errore: lib.err, indicazioni: lib.cues, foto: lib.f || null, tipo: lib.tipo || 'multi' };
}
function muscoloPrimario(nomeMuscolo) { return normTxt(nomeMuscolo).split(/,|\se\s/)[0].trim(); }
/* Controlla la scheda generata contro i vincoli e ripara deterministicamente.
   Restituisce l'elenco delle violazioni rimaste (vuoto = tutto rispettato). */
function validaERipara(giorni, vincoli, c, sch) {
  const violazioni = [];
  const expLv = expLevel(c);
  const libDi = nome => EX.find(e => e.n === nome) || null;
  const alternativa = (ex, giorno) => {
    const lib = libDi(ex.nome);
    const prim = muscoloPrimario(ex.muscolo);
    const pool = EX.filter(e => !esercizioVietato(e.n, vincoli) && eqOk(e, c.attrezzatura) && e.lv <= expLv + 1 && genOk(e)
      && !giorno.esercizi.some(y => y.nome === e.n));
    return pool.find(e => muscoloPrimario(e.m) === prim && lib && e.g === lib.g)
      || pool.find(e => muscoloPrimario(e.m) === prim)
      || (lib && pool.find(e => e.g === lib.g)) || pool[0] || null;
  };
  // 1) Esercizi vietati: sostituisci con alternativa stesso muscolo (o rimuovi)
  giorni.forEach(g => {
    g.esercizi = g.esercizi.map(ex => {
      if (!esercizioVietato(ex.nome, vincoli)) return ex;
      const alt = alternativa(ex, g);
      if (!alt) return null;
      const nuovo = mkExDaLib(alt, sch);
      nuovo.serie = ex.serie; nuovo.ripetizioni = ex.ripetizioni; nuovo.recupero = ex.recupero;
      if (ex.conSopra) nuovo.conSopra = true;
      return nuovo;
    }).filter(Boolean);
    if (g.esercizi.length) delete g.esercizi[0].conSopra;
  });
  // 2) Esercizi richiesti mancanti: inserisci nel giorno giusto
  vincoli.richiesti.forEach(term => {
    const re = termineRegex(term);
    if (giorni.some(g => g.esercizi.some(ex => re.test(normTxt(ex.nome))))) return;
    const lib = trovaInLibreria(term);
    if (!lib) { violazioni.push('esercizio richiesto non trovato in libreria: ' + term); return; }
    let giorno = giorni.find(g => g.esercizi.some(ex => { const l = libDi(ex.nome); return l && l.g === lib.g; }))
      || giorni.slice().sort((a, b) => a.esercizi.length - b.esercizi.length)[0];
    if (!giorno) { violazioni.push('nessun giorno dove inserire: ' + term); return; }
    const nuovo = mkExDaLib(lib, sch);
    if (giorno.esercizi.length >= 8) {
      // sostituisci l'ultimo complementare senza tecniche speciali
      let idx = -1;
      for (let i = giorno.esercizi.length - 1; i > 0; i--) { const e = giorno.esercizi[i]; if (!e.conSopra && !e.stripping && !e.piramidale) { idx = i; break; } }
      if (idx < 0) idx = giorno.esercizi.length - 1;
      giorno.esercizi.splice(idx, 1, nuovo);
    } else if (lib.tipo === 'mono') {
      const coreIdx = giorno.esercizi.findIndex(ex => { const l = libDi(ex.nome); return l && l.g === 'core'; });
      giorno.esercizi.splice(coreIdx >= 0 ? coreIdx : giorno.esercizi.length, 0, nuovo);
    } else {
      giorno.esercizi.splice(Math.min(1, giorno.esercizi.length), 0, nuovo);
    }
  });
  // 3) Muscolo da allenare N volte a settimana
  vincoli.muscoliFreq.forEach(mf => {
    const reChiave = new RegExp(mf.chiave);
    const haMuscolo = g => g.esercizi.some(ex => reChiave.test(muscoloPrimario(ex.muscolo)));
    let conta = giorni.filter(haMuscolo).length;
    for (const g of giorni) {
      if (conta >= mf.volte) break;
      if (haMuscolo(g)) continue;
      const lib = EX.filter(e => reChiave.test(muscoloPrimario(e.m)) && !esercizioVietato(e.n, vincoli)
        && eqOk(e, c.attrezzatura) && e.lv <= expLv + 1 && genOk(e) && !g.esercizi.some(y => y.nome === e.n))
        .sort((a, b) => (giorni.some(x => x.esercizi.some(y => y.nome === a.n)) ? 1 : 0) - (giorni.some(x => x.esercizi.some(y => y.nome === b.n)) ? 1 : 0) || (b.orig || 0) - (a.orig || 0) || (a.tipo === 'mono') - (b.tipo === 'mono'))[0];
      if (!lib) continue;
      if (g.esercizi.length >= 8) {
        let idx = -1;
        for (let i = g.esercizi.length - 1; i > 0; i--) { const e = g.esercizi[i]; if (!e.conSopra && !e.stripping && !e.piramidale && !reChiave.test(muscoloPrimario(e.muscolo))) { idx = i; break; } }
        if (idx < 0) continue;
        g.esercizi.splice(idx, 1, mkExDaLib(lib, sch));
      } else g.esercizi.push(mkExDaLib(lib, sch));
      conta++;
    }
    if (giorni.filter(haMuscolo).length < mf.volte) violazioni.push(mf.nome + ' presente ' + giorni.filter(haMuscolo).length + ' volte invece di ' + mf.volte);
  });
  // 4) Tecniche richieste ignorate dall'AI: applicale deterministicamente
  const trovaEx = term => {
    if (!term) return null;
    const re = termineRegex(term);
    for (const g of giorni) { const ex = g.esercizi.find(e => re.test(normTxt(e.nome))); if (ex) return { g, ex }; }
    return null;
  };
  vincoli.tecniche.forEach(t => {
    if (t.tipo === 'superset') {
      const gia = giorni.some(g => g.esercizi.some(e => e.conSopra));
      if (gia) return;
      let g = (t.giorno && giorni[t.giorno - 1]) || giorni.find(x => x.esercizi.length >= 2);
      const trovato = trovaEx(t.esercizio);
      if (trovato && trovato.g.esercizi.indexOf(trovato.ex) > 0) { trovato.ex.conSopra = true; return; }
      if (g && g.esercizi.length >= 2) g.esercizi[1].conSopra = true;
      else violazioni.push('superserie richiesta non applicabile');
    }
    if (t.tipo === 'stripping') {
      const trovato = trovaEx(t.esercizio);
      const target = trovato ? trovato.ex : (giorni[0] && giorni[0].esercizi[giorni[0].esercizi.length - 1]);
      if (!target) { violazioni.push('stripping richiesto non applicabile'); return; }
      const seqT = (t.sequenza && t.sequenza.length >= 2) ? t.sequenza : null;
      if (!target.stripping) {
        const nSc = seqT ? seqT.length - 1 : ((t.scalate >= 1 && t.scalate <= 4) ? t.scalate : 2);
        target.stripping = true; target.scalate = nSc;
        target.stripCarico = t.carico || target.stripCarico || '';
        target.stripCalo = (t.calo >= 5 && t.calo <= 60) ? t.calo : 25;
        target.stripPassi = seqT ? seqT.slice(1).map(r => ({ reps: String(r) })) : Array.from({ length: nSc }, () => ({ reps: '7' }));
        if (target.stripPrevRip == null) target.stripPrevRip = target.ripetizioni;
        target.ripetizioni = String(seqT ? seqT[0] : 7); delete target.piramidale;
      } else {
        if (t.carico && !target.stripCarico) target.stripCarico = t.carico;
        if (seqT) { target.scalate = seqT.length - 1; target.stripPassi = seqT.slice(1).map(r => ({ reps: String(r) })); target.ripetizioni = String(seqT[0]); }
      }
      if (t.giri) { target.stripGiri = stripGiriVal(t.giri, target.serie); target.serie = target.stripGiri; }
      if (t.pausa) { target.stripPausa = stripPausaVal(t.pausa, target.recupero); target.recupero = target.stripPausa; }
    }
    if (t.tipo === 'piramidale') {
      const trovato = trovaEx(t.esercizio);
      const target = trovato ? trovato.ex : (giorni[0] && giorni[0].esercizi[0]);
      if (!target) { violazioni.push('piramidale richiesto non applicabile'); return; }
      if (!target.piramidale && t.sequenza) {
        target.piramidale = t.sequenza; target.serie = t.sequenza.length;
        target.ripetizioni = t.sequenza.join('-'); target.recupero = t.recupero || target.recupero;
      }
    }
  });
  // 5) Verifica finale vietati/richiesti
  giorni.forEach(g => g.esercizi.forEach(ex => { if (esercizioVietato(ex.nome, vincoli)) violazioni.push('esercizio vietato presente: ' + ex.nome); }));
  vincoli.richiesti.forEach(term => {
    if (!giorni.some(g => g.esercizi.some(ex => termineRegex(term).test(normTxt(ex.nome))))) violazioni.push('esercizio richiesto mancante: ' + term);
  });
  return violazioni;
}
function bloccoOrdini(istruzioni, vincoli, numOf) {
  if (!istruzioni || !istruzioni.trim()) return { testa: '', coda: '' };
  const righe = [];
  if (vincoli.giorni) righe.push('- La scheda deve avere ESATTAMENTE ' + vincoli.giorni + ' giorni di allenamento.');
  vincoli.vietati.forEach(t => righe.push('- VIETATO inserire esercizi tipo "' + t + '": non devono comparire in nessun giorno.'));
  vincoli.richiesti.forEach(t => {
    const lib = trovaInLibreria(t);
    const n = lib && numOf ? numOf.get(lib) : null;
    righe.push('- DEVE contenere "' + (lib ? lib.n : t) + '"' + (n ? ' (numero ' + n + ' nella lista)' : '') + '.');
  });
  vincoli.muscoliFreq.forEach(mf => righe.push('- Il muscolo ' + mf.nome + ' va allenato in ' + mf.volte + ' giorni diversi della settimana.'));
  vincoli.tecniche.forEach(t => {
    if (t.tipo === 'superset') righe.push('- Deve esserci almeno una SUPER SERIE ("superset":true sull\'esercizio eseguito subito dopo il precedente, senza pausa)' + (t.giorno ? ' nel Giorno ' + t.giorno : '') + (t.esercizio ? ' con ' + t.esercizio : '') + '.');
    if (t.tipo === 'stripping') righe.push('- Deve esserci lo STRIPPING' + (t.sequenza ? ' ' + t.sequenza.join('-') : '') + ' ("stripping":true, "scalate":' + t.scalate + (t.carico ? ', "carico":' + t.carico : '') + (t.giri ? ', "giri":' + t.giri : '') + (t.pausa ? ', "pausa":"' + t.pausa + '"' : '') + ')' + (t.esercizio ? ' su ' + t.esercizio : '') + (t.giri ? ', da ripetere per ' + t.giri + ' giri' : '') + (t.pausa ? ' con pausa di ' + t.pausa + ' tra un giro e l\'altro' : '') + '.');
    if (t.tipo === 'piramidale') righe.push('- Deve esserci la serie PIRAMIDALE ' + (t.sequenza ? t.sequenza.join('-') : '') + ' ("piramidale":[' + (t.sequenza || []).join(',') + '], "recupero":"' + t.recupero + '")' + (t.esercizio ? ' su ' + t.esercizio : '') + '.');
  });
  const testa = 'ORDINI DEL TRAINER \u2014 PRIORIT\u00c0 MASSIMA. Questi ordini vincono sul profilo del cliente e su ogni regola generale qui sotto. Se un ordine contraddice giorni, obiettivo o durata del profilo, segui l\'ordine:\n\u00ab' + istruzioni.trim() + '\u00bb'
    + (righe.length ? '\nVincoli obbligatori ricavati dagli ordini:\n' + righe.join('\n') : '');
  const coda = '\n\nPRIMA DI RISPONDERE ricontrolla uno per uno gli ORDINI DEL TRAINER in testa: giorni esatti, esercizi vietati assenti, esercizi richiesti presenti, tecniche richieste marcate nel JSON, muscoli allenati il numero di volte chiesto. Se qualcosa non torna, correggi la scheda prima di rispondere. Rispondi solo con il JSON.';
  return { testa, coda };
}
async function generatePlanAIPerGiorno(c, days, sch, cand, numOf, profilo, ordini) {
  const splits = days <= 2 ? [['gambe', 'spinta', 'core'], ['trazione', 'gambe', 'core']]
    : days === 3 ? [['spinta', 'core'], ['gambe'], ['trazione', 'core']]
    : days === 4 ? [['spinta'], ['gambe'], ['trazione'], ['gambe', 'core']]
    : [['spinta'], ['gambe'], ['trazione'], ['gambe'], ['spinta', 'trazione', 'core'], ['gambe', 'cardio']];
  const giorni = [];
  for (let d = 0; d < days; d++) {
    const groups = splits[d % splits.length];
    const sub = cand.filter(e => groups.includes(e.g));
    const lista = sub.map(e => numOf.get(e) + '. ' + e.n).join(', ');
    const prompt = (ordini && ordini.testa ? ordini.testa + '\n\n' : '')
      + 'Sei un personal trainer esperto. Crea UNA sessione di allenamento per questo cliente:\n\n' + profilo
      + '\n\nSessione: Giorno ' + (d + 1) + ' di ' + days + ' \u2014 gruppi muscolari: ' + groups.join(' + ')
      + '\nUsa SOLO esercizi di questa lista, indicandoli con il loro NUMERO (5-8 esercizi, in ordine: fondamentali, complementari, isolamento, core per ultimo):\n' + lista
      + '\n\nRegole: serie, ripetizioni e recuperi coerenti con lo schema ' + sch.label + ' (riferimento ' + sch.sets + ' serie, ' + sch.reps + ' ripetizioni, recupero ' + sch.rest + ', adattabili per esercizio); se il gruppo \u00e8 spinta includi almeno un esercizio per i tricipiti, se \u00e8 trazione almeno uno per i bicipiti; rispetta focus e limitazioni del cliente.'
      + '\n\nRispondi SOLO con JSON: {"focus":"...","esercizi":[{"n":12,"serie":4,"ripetizioni":"8-12","recupero":"60-90 sec"}]}. Un esercizio pu\u00f2 avere "superset":true (superserie con il precedente), "stripping":true con "scalate"/"carico"/"calo"/"giri" (quante volte ripetere la sequenza)/"pausa" (pausa tra un giro e l\'altro, es. "90 sec"), oppure "piramidale":[10,8,6] con "recupero":"2 min" per le serie piramidali, solo se le istruzioni del trainer lo chiedono.'
      + (ordini && ordini.coda ? ordini.coda : '');
    const one = await aiChatJSON(prompt, 900, [AI_MODELS[d % AI_MODELS.length]], ordini && ordini.testa ? { temperature: 0.3 } : null);
    giorni.push({ giorno: 'Giorno ' + (d + 1), focus: String(one.focus || groups.join(' + ')), esercizi: one.esercizi || [] });
    if (d < days - 1) await new Promise(r => setTimeout(r, 12000));
  }
  return { riepilogo: 'Scheda personalizzata preparata dal tuo trainer, sessione per sessione.', schema: sch.label, giorni };
}
function parseAiGiorni(ai, cand, sch, targetDays) {
  const byName = {};
  EX.forEach(e => { byName[e.n.toLowerCase()] = e; });
  let tot = 0;
  const giorni = (ai.giorni || []).slice(0, targetDays).map((g, gi) => {
    const es = [];
    (g.esercizi || []).forEach(x => {
      const lib = (x.n != null && cand[x.n - 1]) ? cand[x.n - 1] : byName[String(x.nome || '').trim().toLowerCase()];
      if (!lib) return;
      if (es.find(y => y.nome === lib.n)) return;
      tot++;
      const exAI = { nome: lib.n, muscolo: lib.m, serie: parseInt(x.serie, 10) || sch.sets, ripetizioni: String(x.ripetizioni || sch.reps), recupero: String(x.recupero || sch.rest), note: String(x.note || (lib.cues && lib.cues[0]) || ''), errore: lib.err, indicazioni: lib.cues, foto: lib.f || null, tipo: lib.tipo || 'multi' };
      if (x.superset && es.length) exAI.conSopra = true;
      if (x.stripping) { const seqAI = parsePiramidale(x.sequenza); const sc = parseInt(x.scalate, 10); const nSc = seqAI ? seqAI.length - 1 : ((sc >= 1 && sc <= 4) ? sc : 2); const calo = parseInt(x.calo, 10); exAI.stripping = true; exAI.scalate = nSc; exAI.stripCarico = (x.carico != null && String(x.carico).trim()) ? String(x.carico).trim().slice(0, 30) : ''; exAI.stripCalo = (calo >= 5 && calo <= 60) ? calo : 25; exAI.stripPassi = seqAI ? seqAI.slice(1).map(r => ({ reps: String(r) })) : Array.from({ length: nSc }, () => ({ reps: '7' })); exAI.stripPrevRip = exAI.ripetizioni; exAI.ripetizioni = String(seqAI ? seqAI[0] : 7); exAI.stripGiri = stripGiriVal(x.giri != null ? x.giri : x.stripGiri, exAI.serie); exAI.stripPausa = stripPausaVal(x.pausa || x.stripPausa, exAI.recupero); exAI.serie = exAI.stripGiri; exAI.recupero = exAI.stripPausa; delete exAI.piramidale; }
      const pir = parsePiramidale(x.piramidale); if (pir) { exAI.piramidale = pir; exAI.serie = pir.length; exAI.ripetizioni = pir.join('-'); if (x.recupero) exAI.recupero = String(x.recupero).slice(0, 30); }
      es.push(exAI);
    });
    return { giorno: String(g.giorno || ('Giorno ' + (gi + 1))), focus: String(g.focus || ''), esercizi: es };
  }).filter(g => g.esercizi.length);
  return { giorni, tot };
}
/* Se l'AI ha prodotto meno giorni di quelli ordinati, aggiungi giornate coerenti
   dalla libreria (gruppo meno rappresentato, niente esercizi vietati). */
function completaGiorni(giorni, targetDays, vincoli, c, sch) {
  const expLv = expLevel(c);
  const splits = [['spinta', 'core'], ['gambe'], ['trazione', 'core'], ['gambe'], ['spinta'], ['trazione']];
  while (giorni.length < targetDays) {
    const groups = splits[giorni.length % splits.length];
    const es = [];
    groups.forEach(gr => {
      const pool = EX.filter(e => e.g === gr && !esercizioVietato(e.n, vincoli) && eqOk(e, c.attrezzatura)
        && e.lv <= expLv + 1 && genOk(e) && !es.some(y => y.nome === e.n))
        .sort((a, b) => (b.orig || 0) - (a.orig || 0) || (a.tipo === 'mono') - (b.tipo === 'mono'));
      const quanti = gr === 'core' ? 1 : 4;
      for (let i = 0; i < quanti && pool[i]; i++) es.push(mkExDaLib(pool[i], sch));
    });
    if (!es.length) break;
    giorni.push({ giorno: 'Giorno ' + (giorni.length + 1), focus: groups.join(' + '), esercizi: es });
  }
  giorni.forEach((g, i) => { g.giorno = 'Giorno ' + (i + 1); });
  return giorni;
}
async function generatePlanAI(c, istruzioni) {
  if (!AI_KEY) return null;
  const inizio = Date.now();
  const vincoli = estraiVincoli(istruzioni);
  const daysProfilo = Math.min(6, Math.max(1, parseInt(c.giorni, 10) || 3));
  const days = vincoli.giorni || daysProfilo; // gli ordini vincono sul profilo
  const expLv = expLevel(c);
  const mix = { forza: num(c.forza, 0), ipertrofia: num(c.ipertrofia, 50), definizione: num(c.definizione, 0) };
  const sch = schemeFor(mix);
  let cand = EX.filter(e => eqOk(e, c.attrezzatura) && e.lv <= expLv + 1 && genOk(e) && !esercizioVietato(e.n, vincoli));
  // Gli esercizi richiesti devono essere nella lista anche se i filtri li escludevano
  vincoli.richiesti.forEach(term => {
    const lib = trovaInLibreria(term);
    if (lib && !cand.includes(lib) && !esercizioVietato(lib.n, vincoli)) cand.push(lib);
  });
  const numOf = new Map(cand.map((e, i) => [e, i + 1]));
  const perGruppo = {};
  cand.forEach(e => { (perGruppo[e.g] = perGruppo[e.g] || []).push(numOf.get(e) + '. ' + e.n); });
  const lista = Object.keys(perGruppo).map(g => g.toUpperCase() + ': ' + perGruppo[g].join(', ')).join('\n');
  const profilo = [
    'Nome: ' + c.nome + ' ' + c.cognome + ', et\u00e0 ' + (c.eta || 'n.d.') + ', sesso ' + c.sesso,
    'Esperienza: ' + esperienzaTesto(c),
    'Obiettivo (mix): forza ' + mix.forza + '%, ipertrofia/massa ' + mix.ipertrofia + '%, definizione ' + mix.definizione + '% \u2014 schema dominante: ' + sch.label,
    'Giorni a settimana: ' + days + (vincoli.giorni && vincoli.giorni !== daysProfilo ? ' (ordinati dal trainer, il profilo diceva ' + daysProfilo + ')' : '') + ', durata sessione: ' + (c.durata || 60) + ' minuti',
    'Attrezzatura: ' + c.attrezzatura,
    'Focus richiesto: ' + (c.focus || 'nessuno'),
    'Limitazioni da rispettare: ' + (c.limitazioni || 'nessuna')
  ].join('\n');
  const ordini = bloccoOrdini(istruzioni, vincoli, numOf);
  const haOrdini = !!(istruzioni && istruzioni.trim());
  const prompt = (ordini.testa ? ordini.testa + '\n\n' : '')
    + 'Sei un personal trainer esperto. Crea una scheda di allenamento settimanale personalizzata per questo cliente:\n\n' + profilo
    + '\n\nUsa SOLO esercizi scelti da questa lista, indicandoli con il loro NUMERO (non scrivere il nome):\n' + lista
    + '\n\nRegole generali (valgono solo dove gli ordini del trainer non dicono diversamente): esattamente ' + days + ' giorni; circa 5-8 esercizi al giorno in base a durata ed esperienza; nei giorni di spinta includi sempre almeno un esercizio per i tricipiti e nei giorni di trazione almeno uno per i bicipiti; tieni conto di focus e limitazioni (evita esercizi che possono aggravare le limitazioni dichiarate); serie, ripetizioni e recuperi coerenti con l\u2019obiettivo dominante (' + sch.label + ': riferimento ' + sch.sets + ' serie, ' + sch.reps + ' ripetizioni, recupero ' + sch.rest + ', adattabili per esercizio); nomi dei giorni "Giorno 1", "Giorno 2", ecc.; focus del giorno in poche parole (es. "Spinta + core").'
    + '\n\nRispondi SOLO con un oggetto JSON in questa forma, senza testo fuori dal JSON:\n{"riepilogo":"testo breve in italiano che riassume la scheda e le scelte fatte, scritto in prima persona come il trainer, senza mai menzionare AI o intelligenza artificiale","schema":"etichetta breve, es. Forza + Massa","giorni":[{"giorno":"Giorno 1","focus":"...","esercizi":[{"n":12,"serie":4,"ripetizioni":"8-12","recupero":"60-90 sec"}]}]}'
    + '\nUn esercizio pu\u00f2 avere anche "superset":true se va eseguito in superserie con l\u2019esercizio precedente, senza pausa tra i due, oppure "stripping":true con "scalate" (1-4), "carico" (kg della prima serie, solo se il trainer lo indica), "calo" (percentuale di riduzione a ogni scalata, di solito 25), "giri" (1-6, quante volte ripetere tutta la sequenza) e "pausa" (pausa tra un giro e l\'altro, es. "90 sec" o "2 min"), solo quando le istruzioni del trainer lo chiedono (es. stripping 7-7-7 per 3 giri pausa 90 sec). Se chiedono serie piramidali (es. piramidale 10-8-6 alla panca, recupero 2 min), aggiungi "piramidale":[10,8,6] (da 2 a 6 numeri) e "recupero":"2 min".'
    + ordini.coda;
  const optsAI = haOrdini ? { temperature: 0.3, system: 'Rispondi solo con JSON valido, senza markdown. Gli ORDINI DEL TRAINER nel messaggio hanno priorita\u2019 massima e vanno rispettati tutti, anche se contraddicono il profilo del cliente.' } : null;
  let ai;
  try { ai = await aiChatJSON(prompt, 1500, null, optsAI); }
  catch (e) {
    if (e.status === 413) ai = await generatePlanAIPerGiorno(c, days, sch, cand, numOf, profilo, ordini);
    else throw e;
  }
  if (!ai.giorni || !ai.giorni.length) throw new Error('Servizio AI: scheda non valida');
  let { giorni, tot } = parseAiGiorni(ai, cand, sch, days);
  if (!tot) throw new Error('Servizio AI: nessun esercizio riconosciuto nella libreria');
  completaGiorni(giorni, days, vincoli, c, sch);
  let violazioni = validaERipara(giorni, vincoli, c, sch);
  if (giorni.length !== days) violazioni.push('giorni ' + giorni.length + ' invece di ' + days);
  // Una sola chiamata di correzione se restano violazioni gravi e c'e' tempo/margine.
  // Se fallisce (es. limite 429) si tiene la scheda gia' riparata: niente errori all'utente.
  if (violazioni.length && haOrdini && Date.now() - inizio < 40000) {
    try {
      const promptFix = prompt + '\n\nATTENZIONE: la tua risposta precedente ha violato gli ordini del trainer: ' + violazioni.join('; ') + '. Rigenera l\'intera scheda rispettando TUTTI gli ordini in testa, senza eccezioni.';
      const ai2 = await aiChatJSON(promptFix, 1500, null, { temperature: 0.2, system: optsAI.system });
      const p2 = parseAiGiorni(ai2, cand, sch, days);
      if (p2.tot) {
        completaGiorni(p2.giorni, days, vincoli, c, sch);
        const v2 = validaERipara(p2.giorni, vincoli, c, sch);
        if (p2.giorni.length !== days) v2.push('giorni');
        if (v2.length < violazioni.length) { giorni = p2.giorni; violazioni = v2; ai = ai2; }
      }
    } catch (e) { /* si tiene la scheda riparata deterministicamente */ }
  }
  return { generataIl: today(), schema: (String(ai.schema || sch.label).includes('(AI)') ? String(ai.schema || sch.label) : String(ai.schema || sch.label) + ' (AI)'), riepilogo: String(ai.riepilogo || ''), giorni, conAI: true };
}

/* ---------- Layout e dimostrazione ---------- */
const CSS = `*{box-sizing:border-box}body{font-family:system-ui,Arial,sans-serif;margin:0;background:#eaf4ea;color:#152219}
a{color:#0e7a3d}header{background:linear-gradient(90deg,#0b3d2a,#14663f);color:#fff;padding:14px 18px;display:flex;justify-content:space-between;align-items:center}header a{color:#bff0cd}
main{max-width:960px;margin:0 auto;padding:18px} .card{background:#ffffff;border:1px solid #cfe0cf;border-radius:12px;padding:16px;margin:12px 0;box-shadow:0 2px 10px rgba(11,61,42,.08)}
input,select,textarea{width:100%;padding:10px;margin:4px 0 12px;border-radius:8px;border:1px solid #a9c6a9;background:#fff;color:#152219}
label{font-size:.9em;color:#3c5546}button,.btn{background:#16a34a;color:#fff;border:0;padding:10px 16px;border-radius:8px;font-weight:700;cursor:pointer;text-decoration:none;display:inline-block}
button.sec,.btn.sec{background:#dcefe0;color:#0b3d2a} .row{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:640px){.row{grid-template-columns:1fr}}
.err{color:#c62828}.ok{color:#0e7a3d}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #d8e6d8;text-align:left}
dialog{background:#ffffff;color:#152219;border:1px solid #a9c6a9;border-radius:12px;max-width:560px;width:92%}.badge{background:#e5482e;color:#fff;padding:2px 8px;border-radius:99px;font-size:.8em}
.sexcard{display:block;border:2px solid #cfe0cf;border-radius:12px;padding:8px;text-align:center;cursor:pointer;background:#f4faf4;font-weight:700;color:#0b3d2a}.sexcard img{width:100%;height:150px;object-fit:cover;object-position:top;border-radius:8px;display:block}.sexcard input{width:auto;margin:8px 4px 0}.pickitem{display:block;padding:8px 6px;border-bottom:1px solid #eef4ee;cursor:pointer;font-size:.95em;color:#152219}.pickitem:has(input:checked){background:#e6f6ea;font-weight:700}.pickitem input{width:auto;margin-right:6px}.sexcard:has(input:checked){border-color:#16a34a;background:#e6f6ea}
.goalcard{display:block;border:2px solid #cfe0cf;border-radius:12px;padding:14px 10px;text-align:center;cursor:pointer;background:#f4faf4;font-weight:700;color:#0b3d2a;font-size:1.02em}.goalcard input{width:auto;margin:0 6px 0 0}.goalcard:has(input:checked){border-color:#16a34a;background:#16a34a;color:#fff}
.hero{display:grid;grid-template-columns:1fr 1fr;gap:12px}.hero figure{margin:0}.hero img{width:100%;height:320px;object-fit:cover;object-position:top;border-radius:12px;display:block}.hero figcaption{text-align:center;font-weight:700;color:#0b3d2a;margin-top:6px}@media(max-width:640px){.hero img{height:220px}}
dialog#demo .num{background:#e5482e;color:#fff;border-radius:50%;width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;font-weight:700;flex:none}dialog#demo label{color:#444}
button,.btn{min-height:44px}summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:700;color:#0b3d2a}
.shortcuts{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 2px}.shortcuts a{background:#dcefe0;color:#0b3d2a;font-weight:700;text-decoration:none;padding:10px 14px;border-radius:99px;min-height:44px;display:inline-flex;align-items:center}
.clientrow{display:flex;align-items:center;gap:10px;padding:12px 4px;border-bottom:1px solid #d8e6d8}.clientrow .info{flex:1;min-width:0}
.chip{display:inline-block;background:#dcefe0;color:#0b3d2a;padding:2px 9px;border-radius:99px;font-size:.82em;font-weight:700;margin:2px 4px 2px 0}
details.card>summary{font-size:1.08em}input,select,textarea{font-size:16px}
.campanella{position:relative;display:inline-flex;align-items:center;justify-content:center;width:48px;height:48px;min-width:48px;border-radius:50%;background:rgba(255,255,255,.16);font-size:26px;line-height:1;text-decoration:none;vertical-align:middle;margin-left:8px}
.campanella .campnum{position:absolute;top:-4px;right:-4px;background:#e5482e;color:#fff;border:2px solid #0b3d2a;border-radius:99px;min-width:24px;height:24px;padding:0 5px;display:inline-flex;align-items:center;justify-content:center;font-size:13px;font-weight:800}
#messaggi{scroll-margin-top:16px}
#messaggi.evidenzia{outline:3px solid #f5b301;outline-offset:2px;transition:outline-color .3s}
.msgnuovo{display:inline-block;background:#e5482e;color:#fff;padding:2px 9px;border-radius:99px;font-size:.8em;font-weight:800;text-decoration:none;margin:2px 4px 2px 0}
`;
const FOTO_UOMO = 'https://raw.githubusercontent.com/ergo9244/schede-palestra/main/uomo.jpg';
const FOTO_DONNA = 'https://raw.githubusercontent.com/ergo9244/schede-palestra/main/donna.jpg';
const FOTO_HERO_UOMO = 'https://raw.githubusercontent.com/ergo9244/schede-palestra/main/hero-ergys.jpg';
const FOTO_HERO_DONNA = 'https://raw.githubusercontent.com/ergo9244/schede-palestra/main/hero-donna.jpg';
const FOTO_ALIMENTAZIONE = 'https://raw.githubusercontent.com/ergo9244/schede-palestra/main/hero-alimentazione.jpg';
const FOTO_ALIMENTAZIONE_2 = 'https://raw.githubusercontent.com/ergo9244/schede-palestra/main/hero-alimentazione-2.jpg';
/* ---------- PWA: sito installabile come app sul telefono ---------- */
const PWA_MANIFEST = JSON.stringify({
  name: 'Ergys Mjeda Trainer&Clienti',
  short_name: 'Ergys Trainer',
  description: 'Schede di allenamento e piani alimentari personalizzati, seguiti dal tuo personal trainer.',
  lang: 'it',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  orientation: 'portrait',
  background_color: '#0b3d2a',
  theme_color: '#0b3d2a',
  categories: ['fitness', 'health'],
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ]
});
const PWA_ICONS = {
  '/icon-192.png': 'icon-192.png',
  '/icon-512.png': 'icon-512.png',
  '/icon-maskable-512.png': 'icon-maskable-512.png',
  '/apple-touch-icon.png': 'apple-touch-icon.png',
  '/favicon.ico': 'icon-192.png'
};
/* Service worker minimale: in cache solo asset statici (icone, manifest,
   immagini hero pubbliche). Pagine e dati cliente/schede MAI in cache:
   sempre dalla rete, cosi' sono freschi e privati. Offline: pagina semplice. */
const PWA_SW = [
  "const CACHE = 'ergys-trainer-v1';",
  "const STATICI = ['/offline', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png'];",
  "self.addEventListener('install', function (e) {",
  "  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(STATICI); }).then(function () { return self.skipWaiting(); }));",
  "});",
  "self.addEventListener('activate', function (e) {",
  "  e.waitUntil(caches.keys().then(function (keys) {",
  "    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));",
  "  }).then(function () { return self.clients.claim(); }));",
  "});",
  "self.addEventListener('fetch', function (e) {",
  "  var req = e.request;",
  "  if (req.method !== 'GET') return;",
  "  var url = new URL(req.url);",
  "  if (req.mode === 'navigate') {",
  "    e.respondWith(fetch(req).catch(function () { return caches.match('/offline'); }));",
  "    return;",
  "  }",
  "  var statico = STATICI.indexOf(url.pathname) !== -1;",
  "  var hero = url.hostname === 'raw.githubusercontent.com' && url.pathname.indexOf('/ergo9244/schede-palestra/') === 0;",
  "  if (statico || hero) {",
  "    e.respondWith(caches.match(req).then(function (hit) {",
  "      var rete = fetch(req).then(function (res) {",
  "        if (res && (res.ok || res.type === 'opaque')) {",
  "          var copia = res.clone();",
  "          caches.open(CACHE).then(function (c) { c.put(req, copia); });",
  "        }",
  "        return res;",
  "      }).catch(function () { return hit; });",
  "      return hit || rete;",
  "    }));",
  "  }",
  "  /* tutto il resto (pagine, dati, foto esercizi): solo rete, niente cache */",
  "});"
].join('\n');
const PWA_HEAD = '<link rel="manifest" href="/manifest.webmanifest">'
  + '<meta name="theme-color" content="#0b3d2a">'
  + '<link rel="icon" type="image/png" href="/icon-192.png">'
  + '<link rel="apple-touch-icon" href="/apple-touch-icon.png">'
  + '<meta name="mobile-web-app-capable" content="yes">'
  + '<meta name="apple-mobile-web-app-capable" content="yes">'
  + '<meta name="apple-mobile-web-app-status-bar-style" content="default">'
  + '<meta name="apple-mobile-web-app-title" content="Ergys Trainer">';
const PWA_REGISTER_JS = "if ('serviceWorker' in navigator) { window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); }); }";
const INSTALL_HTML = '<div id="installApp" class="card" style="display:none;border:2px solid #16a34a">'
  + '<div style="display:flex;gap:12px;align-items:center">'
  + '<img src="/icon-192.png" alt="" style="width:54px;height:54px;border-radius:12px;flex:none">'
  + '<div style="flex:1;min-width:0"><strong>📲 Installa l\'app sul telefono</strong>'
  + '<p id="installTesto" style="margin:4px 0 0;font-size:.92em;color:#3c5546">Icona sulla schermata Home, scheda e piano alimentare sempre a portata di mano.</p></div>'
  + '<button type="button" id="installChiudi" class="sec" aria-label="Chiudi" style="flex:none;padding:8px 12px">✕</button></div>'
  + '<p id="installAzione" style="margin:12px 0 0"><button type="button" id="installBtn" style="display:block;width:100%;text-align:center;padding:14px;font-size:1.05em">📲 Installa l\'app</button></p></div>';
const INSTALL_JS = [
  "(function () {",
  "  var box = document.getElementById('installApp');",
  "  if (!box) return;",
  "  var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;",
  "  if (standalone) return;",
  "  var KEY = 'installAppChiusoIl';",
  "  try {",
  "    var chiuso = parseInt(localStorage.getItem(KEY) || '0', 10);",
  "    if (chiuso && Date.now() - chiuso < 30 * 24 * 60 * 60 * 1000) return;",
  "  } catch (e) {}",
  "  function chiudi() {",
  "    box.style.display = 'none';",
  "    try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {}",
  "  }",
  "  document.getElementById('installChiudi').addEventListener('click', chiudi);",
  "  var isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent);",
  "  if (isIOS) {",
  "    document.getElementById('installTesto').textContent = 'Su iPhone: tocca Condividi (il quadrato con la freccia in su), poi «Aggiungi alla schermata Home» e conferma con Aggiungi.';",
  "    document.getElementById('installAzione').style.display = 'none';",
  "    box.style.display = 'block';",
  "    return;",
  "  }",
  "  var promptEvento = null;",
  "  window.addEventListener('beforeinstallprompt', function (e) {",
  "    e.preventDefault();",
  "    promptEvento = e;",
  "    box.style.display = 'block';",
  "  });",
  "  document.getElementById('installBtn').addEventListener('click', function () {",
  "    if (!promptEvento) return;",
  "    promptEvento.prompt();",
  "    promptEvento.userChoice.then(function () { promptEvento = null; box.style.display = 'none'; });",
  "  });",
  "  window.addEventListener('appinstalled', function () { box.style.display = 'none'; });",
  "})();"
].join('\n');
function offlinePage() {
  return layout('Offline', '<div class="card" style="text-align:center"><img src="/icon-192.png" alt="" style="width:84px;height:84px;border-radius:18px">'
    + '<h2>Sei offline</h2><p>Controlla la connessione internet e riprova: scheda e piano alimentare si caricano appena torna la rete.</p>'
    + '<p><a class="btn" href="/">Riprova</a></p></div>', '');
}

/* ---------- Campanella messaggi: avviso nuovi messaggi, click dritto all'area messaggi ---------- */
function campanellaHtml(nonLetti, href) {
  const n = nonLetti > 0 ? nonLetti : 0;
  const label = n ? 'Messaggi non letti: ' + n + '. Tocca per leggerli' : 'Messaggi. Nessun nuovo messaggio';
  return '<a class="campanella" href="' + esc(href) + '" aria-label="' + label + '" title="' + label + '">\u{1F514}'
    + (n ? '<span class="campnum">' + (n > 99 ? '99+' : n) + '</span>' : '') + '</a>';
}
function nonLettiDa(clientId, da) { return db.messages.filter(m => m.clientId === clientId && m.da === da && !m.letto).length; }
const MSG_SCROLL_JS = "function vaiMessaggi(){if(location.hash!=='#messaggi')return;var el=document.getElementById('messaggi');if(!el)return;el.scrollIntoView({behavior:'smooth',block:'start'});el.classList.add('evidenzia');setTimeout(function(){el.classList.remove('evidenzia');},2600);var ta=el.querySelector('textarea');if(ta)setTimeout(function(){try{ta.focus({preventScroll:true});}catch(e){}},450);}window.addEventListener('hashchange',vaiMessaggi);";

function layout(title, body, who, bell) {
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${PWA_HEAD}<title>${esc(title)} — Ergys Mjeda Trainer&amp;Clienti</title><style>${CSS}</style></head><body><header><strong>🏋️ Ergys Mjeda — Trainer&amp;Clienti</strong><span>${who ? esc(who) + (bell || '') + ' · <a href="/logout">Esci</a>' : '<a href="/privacy">Privacy</a>'}</span></header><main>${body}</main><script>${DEMO_JS}</script><script>${PWA_REGISTER_JS}</script><script>document.addEventListener('submit',function(){try{sessionStorage.setItem('scrollPos:'+location.pathname, String(window.scrollY));}catch(e){}});window.addEventListener('load',function(){try{var k='scrollPos:'+location.pathname;var y=sessionStorage.getItem(k);if(y!==null)sessionStorage.removeItem(k);if(location.hash){vaiMessaggi();return;}if(y!==null)window.scrollTo(0,parseInt(y,10));}catch(e){}});${MSG_SCROLL_JS}</script></body></html>`;
}
const DEMO_JS = `
function mk(a){return {H:a[0],N:a[1],S:a[2],E:a[3],W:a[4],P:a[5],K:a[6],A:a[7],E2:a[8],W2:a[9],K2:a[10],A2:a[11]};}
var POSE={
squat:{eq:'barshoulder',hl:['P','K'],f1:'Fase 1 — In piedi, bilanciere sulle spalle',f2:'Fase 2 — Discesa: cosce parallele al suolo, poi risali',
a:mk([[168,44],[166,64],[169,72],[148,92],[134,74],[164,118],[170,156],[172,198],[152,90],[140,72],[154,156],[152,198]]),
b:mk([[178,72],[176,90],[179,98],[156,114],[142,96],[156,156],[198,166],[174,198],[150,112],[138,94],[184,172],[154,198]])},
stacco:{eq:'barhands',hl:['P','K'],f1:'Fase 1 — Partenza: bilanciere a terra, schiena neutra',f2:'Fase 2 — Spingi il pavimento e distenditi in piedi',
a:mk([[208,80],[200,94],[203,100],[197,130],[190,164],[148,106],[166,148],[170,198],[188,126],[182,158],[152,150],[154,198]]),
b:mk([[170,48],[168,68],[171,76],[180,104],[182,140],[164,122],[170,160],[172,198],[156,102],[158,136],[154,160],[152,198]])},
affondi:{eq:'dumbbells',hl:['P','K'],f1:'Fase 1 — Passo lungo in avanti, busto dritto',f2:'Fase 2 — Scendi col ginocchio posteriore verso terra, poi spingi dal tallone',
a:mk([[164,42],[162,62],[165,70],[179,98],[181,128],[160,116],[198,148],[202,198],[149,96],[151,126],[126,166],[102,196]]),
b:mk([[162,60],[160,80],[163,88],[177,116],[179,146],[156,136],[206,168],[204,198],[147,114],[149,144],[130,184],[102,196]])},
legpress:{eq:'legpress',hl:['P','K'],f1:'Fase 1 — Gambe distese, piedi centrati sulla pedana',f2:'Fase 2 — Scendi controllato, poi spingi la pedana via',
a:mk([[82,92],[92,108],[98,114],[114,138],[126,158],[122,138],[172,106],[200,80],[106,132],[118,152],[164,118],[192,94]]),
b:mk([[82,92],[92,108],[98,114],[114,138],[126,158],[122,138],[148,126],[178,98],[106,132],[118,152],[142,136],[170,110]])},
hipthrust:{eq:'benchback+barhip',hl:['P'],f1:'Fase 1 — Glutei a terra, spalle appoggiate alla panca',f2:'Fase 2 — Spingi dai talloni e solleva il bacino, pausa in alto',
a:mk([[82,100],[92,114],[98,118],[112,140],[150,148],[168,152],[198,150],[200,198],[104,134],[142,142],[188,158],[188,198]]),
b:mk([[82,100],[92,114],[98,118],[112,132],[150,116],[168,118],[196,140],[200,198],[104,128],[142,110],[186,148],[188,198]])},
legcurl:{eq:'benchflat',hl:['K','A'],f1:'Fase 1 — Gambe distese sulla panca, bacino aderente',f2:'Fase 2 — Fletti le ginocchia e porta il rullo verso i glutei',
a:mk([[84,108],[94,120],[100,122],[102,140],[118,148],[168,124],[220,126],[262,124],[96,136],[110,144],[214,132],[254,132]]),
b:mk([[84,108],[94,120],[100,122],[102,140],[118,148],[168,124],[220,126],[240,88],[96,136],[110,144],[214,132],[232,96]])},
calf:{eq:'none',hl:['K','A'],f1:'Fase 1 — Piedi a terra, escursione completa',f2:'Fase 2 — Sali sulle punte, pausa in alto',
a:mk([[168,50],[166,70],[169,78],[185,106],[183,134],[164,126],[171,164],[173,198],[151,104],[155,132],[155,164],[153,198]]),
b:mk([[168,40],[166,60],[169,68],[185,96],[183,124],[164,116],[171,154],[175,188],[151,94],[155,122],[155,154],[155,188]])},
panca:{eq:'benchflat+barhands',hl:['S'],f1:'Fase 1 — Braccia distese, bilanciere sopra il petto',f2:'Fase 2 — Scendi verso il petto, poi spingi in alto',
a:mk([[82,112],[94,122],[102,124],[120,94],[122,62],[194,126],[250,138],[252,198],[112,100],[114,72],[240,146],[240,198]]),
b:mk([[82,112],[94,122],[102,124],[110,120],[118,100],[194,126],[250,138],[252,198],[104,124],[110,108],[240,146],[240,198]])},
distensioni:{eq:'benchflat+dumbbells',hl:['S'],f1:'Fase 1 — Manubri in alto, in linea col petto',f2:'Fase 2 — Scendi controllato con gomiti a 45 gradi, poi spingi',
a:mk([[82,112],[94,122],[102,124],[128,90],[144,56],[194,126],[250,138],[252,198],[118,98],[130,66],[240,146],[240,198]]),
b:mk([[82,112],[94,122],[102,124],[106,118],[114,96],[194,126],[250,138],[252,198],[100,122],[106,104],[240,146],[240,198]])},
military:{eq:'barhands',hl:['S','E'],f1:'Fase 1 — Bilanciere all’altezza del mento',f2:'Fase 2 — Spingi sopra la testa, glutei e addome contratti',
a:mk([[168,50],[166,70],[169,78],[184,110],[190,86],[164,126],[171,164],[173,200],[152,106],[148,84],[155,164],[153,200]]),
b:mk([[166,54],[164,74],[167,82],[178,56],[180,28],[162,128],[169,166],[171,200],[150,60],[148,34],[153,166],[151,200]])},
alzate:{eq:'front',hl:['S','E'],f1:'Fase 1 — Manubri lungo i fianchi',f2:'Fase 2 — Solleva lateralmente fino all’altezza delle spalle',
a:mk([[160,48],[160,70],[140,78],[132,108],[130,138],[160,128],[150,166],[148,200],[188,108],[190,138],[170,166],[172,200]]),
b:mk([[160,48],[160,70],[140,78],[106,80],[78,76],[160,128],[150,166],[148,200],[214,80],[242,76],[170,166],[172,200]])},
french:{eq:'benchflat+barhands',hl:['S','E'],f1:'Fase 1 — Braccia distese verso l’alto, gomiti fermi',f2:'Fase 2 — Scendi verso la fronte piegando solo i gomiti, poi distendi',
a:mk([[82,112],[94,122],[102,124],[108,86],[110,54],[194,126],[250,138],[252,198],[102,92],[104,64],[240,146],[240,198]]),
b:mk([[82,112],[94,122],[102,124],[108,86],[84,80],[194,126],[250,138],[252,198],[102,92],[80,88],[240,146],[240,198]])},
pushup:{eq:'none',hl:['S'],f1:'Fase 1 — Corpo in linea, braccia distese',f2:'Fase 2 — Scendi col petto verso terra, poi spingi',
a:mk([[82,80],[92,92],[98,96],[94,138],[96,198],[190,118],[234,152],[272,196],[104,132],[104,192],[226,146],[262,192]]),
b:mk([[86,100],[96,110],[102,114],[126,124],[96,198],[192,134],[236,164],[272,196],[130,120],[104,192],[228,158],[262,192]])},
trazioni:{eq:'pullupbar',hl:['N','P'],f1:'Fase 1 — Appeso a braccia distese',f2:'Fase 2 — Tira e porta il petto verso la sbarra',
a:mk([[160,66],[160,84],[162,90],[138,58],[136,30],[160,142],[165,176],[167,202],[182,58],[184,30],[152,176],[150,202]]),
b:mk([[160,38],[160,56],[162,62],[134,86],[136,30],[160,114],[165,148],[167,176],[186,86],[184,30],[152,148],[150,176]])},
lat:{eq:'lat',hl:['N','P'],f1:'Fase 1 — Braccia distese in alto, petto in fuori',f2:'Fase 2 — Tira la barra verso la parte alta del petto',
a:mk([[148,58],[148,80],[151,86],[126,62],[138,36],[146,136],[184,138],[186,184],[136,70],[146,44],[176,146],[176,184]]),
b:mk([[146,64],[146,86],[149,92],[118,100],[144,88],[146,136],[184,138],[186,184],[128,106],[150,96],[176,146],[176,184]])},
rembil:{eq:'barhands',hl:['N','P'],f1:'Fase 1 — Busto a 45 gradi, bilanciere sotto le spalle',f2:'Fase 2 — Tira verso l’ombelico e stringi le scapole',
a:mk([[208,72],[200,86],[203,92],[198,122],[194,156],[146,116],[158,156],[160,198],[188,118],[184,150],[146,158],[144,198]]),
b:mk([[208,72],[200,86],[203,92],[174,104],[176,128],[146,116],[158,156],[160,198],[166,100],[168,124],[146,158],[144,198]])},
remman:{eq:'benchmid',hl:['N','P'],f1:'Fase 1 — Ginocchio sulla panca, manubrio sotto la spalla',f2:'Fase 2 — Tira il manubrio verso il fianco, busto fermo',
a:mk([[198,80],[190,94],[193,98],[208,126],[210,160],[148,106],[138,136],[150,140],[178,120],[176,138],[120,150],[100,198]]),
b:mk([[198,80],[190,94],[193,98],[196,102],[198,132],[148,106],[138,136],[150,140],[178,120],[176,138],[120,150],[100,198]])},
curlbil:{eq:'barhands',hl:['S','E'],f1:'Fase 1 — Braccia distese, gomiti fermi ai fianchi',f2:'Fase 2 — Solleva il bilanciere senza slanci del busto',
a:mk([[168,50],[166,70],[169,78],[184,108],[188,144],[164,126],[171,164],[173,200],[152,106],[154,140],[155,164],[153,200]]),
b:mk([[168,50],[166,70],[169,78],[184,108],[198,90],[164,126],[171,164],[173,200],[152,106],[154,140],[155,164],[153,200]])},
curlman:{eq:'dumbbell1',hl:['S','E'],f1:'Fase 1 — Manubrio in basso, gomito aderente al corpo',f2:'Fase 2 — Solleva ruotando il polso, poi scendi controllato',
a:mk([[168,50],[166,70],[169,78],[184,108],[188,144],[164,126],[171,164],[173,200],[152,106],[154,140],[155,164],[153,200]]),
b:mk([[168,50],[166,70],[169,78],[184,108],[198,90],[164,126],[171,164],[173,200],[152,106],[154,140],[155,164],[153,200]])},
plank:{eq:'none',hl:['S','P'],f1:'Posizione tenuta — corpo in linea, addome e glutei contratti',f2:'Posizione tenuta — respira regolare, non far cadere il bacino',
a:mk([[86,104],[96,114],[102,118],[116,192],[148,196],[194,124],[238,154],[278,194],[108,186],[138,192],[230,148],[268,190]]),
b:mk([[86,108],[96,118],[102,122],[116,192],[148,196],[194,128],[238,158],[278,194],[108,190],[138,192],[230,152],[268,190]])},
crunch:{eq:'none',hl:['S','P'],f1:'Fase 1 — Sdraiato, piedi a terra, mani dietro la testa',f2:'Fase 2 — Solleva le scapole espirando, mento lontano dal petto',
a:mk([[90,164],[102,174],[108,178],[82,148],[94,158],[168,184],[204,148],[236,196],[90,156],[100,164],[196,156],[226,196]]),
b:mk([[106,134],[116,150],[122,158],[94,120],[106,132],[168,184],[204,148],[236,196],[102,128],[112,140],[196,156],[226,196]])},
bike:{eq:'bike',hl:['P','K'],f1:'Pedalata — cadenza regolare',f2:'Pedalata — spinta continua, respirazione controllata',
a:mk([[148,42],[146,62],[150,70],[166,90],[184,84],[130,114],[170,126],[156,156],[158,96],[178,90],[138,142],[178,164]]),
b:mk([[148,42],[146,62],[150,70],[166,90],[184,84],[130,114],[140,138],[180,162],[158,96],[178,90],[166,120],[152,150]])},
treadmill:{eq:'treadmill',hl:['P','K'],f1:'Camminata — postura dritta, passo regolare',f2:'Camminata — non appoggiarti ai corrimano',
a:mk([[166,48],[164,68],[167,76],[182,100],[176,126],[162,124],[182,160],[198,196],[148,102],[156,128],[146,164],[128,196]]),
b:mk([[166,48],[164,68],[167,76],[150,102],[158,128],[162,124],[148,162],[130,196],[180,100],[174,126],[180,158],[196,196]])},
circuito:{eq:'none',hl:['P','K'],f1:'Fase 1 — In piedi, pronto',f2:'Fase 2 — Squat a corpo libero: scendi e risali con tecnica pulita',
a:mk([[168,46],[166,66],[169,74],[196,88],[214,84],[164,120],[170,158],[172,198],[152,92],[140,74],[154,158],[152,198]]),
b:mk([[178,74],[176,92],[179,100],[200,110],[226,108],[156,158],[198,168],[174,198],[150,114],[138,96],[184,174],[154,198]])}
};
function getPose(name){
  var n=(name||'').toLowerCase();
  if(n.indexOf('squat')>=0&&n.indexOf('circuito')<0) return POSE.squat;
  if(n.indexOf('stacco')>=0) return POSE.stacco;
  if(n.indexOf('affondi')>=0) return POSE.affondi;
  if(n.indexOf('leg press')>=0) return POSE.legpress;
  if(n.indexOf('hip thrust')>=0) return POSE.hipthrust;
  if(n.indexOf('leg curl')>=0) return POSE.legcurl;
  if(n.indexOf('calf')>=0) return POSE.calf;
  if(n.indexOf('panca piana')>=0) return POSE.panca;
  if(n.indexOf('distensioni')>=0) return POSE.distensioni;
  if(n.indexOf('military')>=0) return POSE.military;
  if(n.indexOf('alzate')>=0) return POSE.alzate;
  if(n.indexOf('french')>=0) return POSE.french;
  if(n.indexOf('push')>=0) return POSE.pushup;
  if(n.indexOf('trazioni')>=0) return POSE.trazioni;
  if(n.indexOf('lat machine')>=0) return POSE.lat;
  if(n.indexOf('rematore con bilanciere')>=0) return POSE.rembil;
  if(n.indexOf('rematore')>=0) return POSE.remman;
  if(n.indexOf('curl con bilanciere')>=0) return POSE.curlbil;
  if(n.indexOf('curl')>=0) return POSE.curlman;
  if(n.indexOf('plank')>=0) return POSE.plank;
  if(n.indexOf('crunch')>=0) return POSE.crunch;
  if(n.indexOf('cyclette')>=0||n.indexOf('bike')>=0) return POSE.bike;
  if(n.indexOf('treadmill')>=0||n.indexOf('camminata')>=0) return POSE.treadmill;
  if(n.indexOf('circuito')>=0) return POSE.circuito;
  return POSE.curlbil;
}
function L(p,q){return (p[0]+q[0])/2+','+(p[1]+q[1])/2;}
function line(p,q,w,c){return '<line x1="'+p[0]+'" y1="'+p[1]+'" x2="'+q[0]+'" y2="'+q[1]+'" stroke="'+c+'" stroke-width="'+w+'" stroke-linecap="round"/>';}
function interp(a,b,k){var o={};for(var key in a){o[key]=[a[key][0]+(b[key][0]-a[key][0])*k, a[key][1]+(b[key][1]-a[key][1])*k];}return o;}
function equipmentBack(eq,p){
  var s='';
  if(eq.indexOf('benchflat')>=0) s+='<rect x="58" y="130" width="196" height="9" rx="4" fill="#3a424c"/><line x1="76" y1="139" x2="76" y2="168" stroke="#3a424c" stroke-width="6"/><line x1="232" y1="139" x2="232" y2="168" stroke="#3a424c" stroke-width="6"/>';
  if(eq.indexOf('benchback')>=0) s+='<rect x="52" y="112" width="72" height="10" rx="4" fill="#3a424c"/><line x1="64" y1="122" x2="64" y2="168" stroke="#3a424c" stroke-width="6"/><line x1="112" y1="122" x2="112" y2="168" stroke="#3a424c" stroke-width="6"/>';
  if(eq.indexOf('benchmid')>=0) s+='<rect x="86" y="138" width="150" height="9" rx="4" fill="#3a424c"/><line x1="100" y1="147" x2="100" y2="176" stroke="#3a424c" stroke-width="6"/><line x1="220" y1="147" x2="220" y2="176" stroke="#3a424c" stroke-width="6"/>';
  if(eq.indexOf('pullupbar')>=0) s+='<line x1="86" y1="30" x2="234" y2="30" stroke="#59636d" stroke-width="7" stroke-linecap="round"/><line x1="92" y1="30" x2="92" y2="8" stroke="#59636d" stroke-width="5"/><line x1="228" y1="30" x2="228" y2="8" stroke="#59636d" stroke-width="5"/>';
  if(eq.indexOf('lat')>=0) s+='<line x1="218" y1="12" x2="218" y2="202" stroke="#59636d" stroke-width="7"/><line x1="218" y1="14" x2="'+p.W[0]+'" y2="'+p.W[1]+'" stroke="#8b95a0" stroke-width="2.5"/><rect x="112" y="144" width="66" height="8" rx="4" fill="#3a424c"/>';
  if(eq.indexOf('legpress')>=0) s+='<line x1="146" y1="156" x2="212" y2="52" stroke="#59636d" stroke-width="6"/>';
  if(eq.indexOf('bike')>=0) s+='<circle cx="106" cy="180" r="24" fill="none" stroke="#59636d" stroke-width="5"/><circle cx="220" cy="180" r="24" fill="none" stroke="#59636d" stroke-width="5"/><line x1="106" y1="180" x2="150" y2="140" stroke="#59636d" stroke-width="5"/><line x1="150" y1="140" x2="220" y2="180" stroke="#59636d" stroke-width="5"/><line x1="150" y1="140" x2="186" y2="82" stroke="#59636d" stroke-width="5"/><line x1="118" y1="112" x2="144" y2="112" stroke="#23272c" stroke-width="7" stroke-linecap="round"/>';
  if(eq.indexOf('treadmill')>=0) s+='<rect x="54" y="196" width="234" height="10" rx="5" fill="#3a424c"/><line x1="272" y1="196" x2="272" y2="118" stroke="#59636d" stroke-width="6"/><rect x="248" y="104" width="52" height="16" rx="4" fill="#59636d"/>';
  return s;
}
function equipmentFront(eq,p){
  var s='';
  function barAt(cy,cx){return '<line x1="'+(cx-56)+'" y1="'+cy+'" x2="'+(cx+56)+'" y2="'+cy+'" stroke="#d7dde3" stroke-width="5" stroke-linecap="round"/><circle cx="'+(cx-50)+'" cy="'+cy+'" r="15" fill="#22262b" stroke="#59636d" stroke-width="3"/><circle cx="'+(cx+50)+'" cy="'+cy+'" r="15" fill="#22262b" stroke="#59636d" stroke-width="3"/>';}
  function dumb(w){return '<g><rect x="'+(w[0]-4)+'" y="'+(w[1]-13)+'" width="8" height="26" rx="3" fill="#22262b" stroke="#59636d" stroke-width="2"/><rect x="'+(w[0]-4)+'" y="'+(w[1]+7)+'" width="8" height="10" rx="3" fill="#22262b" stroke="#59636d" stroke-width="2"/></g>';}
  if(eq.indexOf('barshoulder')>=0) s+=barAt(p.N[1]-2,p.N[0]);
  if(eq.indexOf('barhands')>=0) s+=barAt(p.W[1],p.W[0]);
  if(eq.indexOf('barhip')>=0) s+=barAt(p.P[1],p.P[0]);
  if(eq.indexOf('dumbbells')>=0){s+=dumb(p.W);s+=dumb(p.W2);}
  if(eq.indexOf('dumbbell1')>=0) s+=dumb(p.W);
  if(eq.indexOf('front')>=0){s+=dumb(p.W);s+=dumb(p.W2);}
  if(eq.indexOf('legpress')>=0){s+='<line x1="'+(p.A[0]-8)+'" y1="'+(p.A[1]-28)+'" x2="'+(p.A[0]+8)+'" y2="'+(p.A[1]+28)+'" stroke="#78838d" stroke-width="10" stroke-linecap="round"/>';}
  return s;
}
function renderFig(fig,pose,k,sex){
  var p=interp(pose.a,pose.b,k);
  var skin='#c9d2da', skin2='#8d99a3', cloth='#22262b';
  var s='<rect x="0" y="0" width="320" height="240" fill="#171b20"/>';
  s+='<line x1="16" y1="204" x2="304" y2="204" stroke="#3a424c" stroke-width="3"/>';
  s+=equipmentBack(pose.eq,p);
  var front=(pose.eq.indexOf('front')>=0);
  var S2=front?[2*p.N[0]-p.S[0],p.S[1]]:p.S;
  s+=line(S2,p.E2,11,skin2)+line(p.E2,p.W2,10,skin2);
  s+=line(p.P,p.K2,12,skin2)+line(p.K2,p.A2,11,skin2);
  s+=line(p.N,p.P,21,'#aeb9c2');
  if(sex==='femminile') s+=line(p.N,[(p.N[0]+p.P[0])/2,(p.N[1]+p.P[1])/2],22,'#5a3d4d');
  s+=line(p.P,[(p.P[0]+p.K[0])/2,(p.P[1]+p.K[1])/2],15,cloth)+line(p.P,[(p.P[0]+p.K2[0])/2,(p.P[1]+p.K2[1])/2],14,cloth);
  s+=line(p.P,p.K,13,skin)+line(p.K,p.A,12,skin);
  s+=line(p.A,[p.A[0]+13,Math.min(204,p.A[1]+4)],6,skin)+line(p.A2,[p.A2[0]+13,Math.min(204,p.A2[1]+4)],6,skin2);
  s+=line(p.S,p.E,12,skin)+line(p.E,p.W,11,skin);
  if(sex==='femminile') s+='<path d="M '+(p.H[0]-12)+' '+(p.H[1]-2)+' q 2 26 10 34 l 8 -2 q -6 -16 -4 -30 z" fill="#4a3428"/>';
  s+='<circle cx="'+p.H[0]+'" cy="'+p.H[1]+'" r="12.5" fill="'+skin+'"/>';
  s+='<path d="M '+(p.H[0]-12)+' '+(p.H[1]-3)+' a 12.5 12.5 0 0 1 25 0 z" fill="#3a3f45"/>';
  var hp=pose.hl.length===1?p[pose.hl[0]]:[(p[pose.hl[0]][0]+p[pose.hl[1]][0])/2,(p[pose.hl[0]][1]+p[pose.hl[1]][1])/2];
  var pulse=13+3*Math.sin(k*6.28);
  s+='<circle cx="'+hp[0]+'" cy="'+hp[1]+'" r="'+(pulse+9)+'" fill="#e5482e" opacity="0.22"/><ellipse cx="'+hp[0]+'" cy="'+hp[1]+'" rx="'+pulse+'" ry="'+(pulse*0.72)+'" fill="#e5482e" opacity="0.8"/>';
  s+=equipmentFront(pose.eq,p);
  var mx=(pose.a.W[0]+pose.b.W[0])/2, my=(pose.a.W[1]+pose.b.W[1])/2-16, dir=(pose.b.W[1]>pose.a.W[1])?1:-1;
  if(Math.abs(pose.b.W[1]-pose.a.W[1])>14||Math.abs(pose.b.W[0]-pose.a.W[0])>14){
    s+='<path d="M '+(mx+34)+' '+(my-12*dir)+' q 10 '+(12*dir)+' 0 '+(26*dir)+'" fill="none" stroke="#ffb37e" stroke-width="3.5"/><path d="M '+(mx+28)+' '+(my+8*dir)+' l 6 '+(7*dir)+' l 6 '+(-7*dir)+' z" fill="#ffb37e"/>';
  }
  fig.innerHTML=s;
}
var animId=null, curPose=null, curSex='maschile', startT=0;
function startAnim(fig){
  if(animId) cancelAnimationFrame(animId);
  if(!curPose) return;
  var dur=parseInt((document.getElementById('demo-speed')||{}).value||'2600',10);
  startT=performance.now();
  var lab=document.getElementById('demo-phase');
  function frame(now){
    var cyc=((now-startT)% (dur*2))/(dur);
    var ph=cyc<1?cyc:2-cyc;
    var k=ph*ph*(3-2*ph);
    renderFig(fig,curPose,k,curSex);
    if(lab) lab.textContent= cyc<1? curPose.f2 : curPose.f1;
    animId=requestAnimationFrame(frame);
  }
  animId=requestAnimationFrame(frame);
  var b=document.getElementById('demo-pause'); if(b) b.textContent='Pausa';
}
function togglePause(){ var fig=document.getElementById('demo-fig'); if(animId){cancelAnimationFrame(animId);animId=null;document.getElementById('demo-pause').textContent='Riprendi';} else startAnim(fig); }
function openDemo(btn){
  var d=document.getElementById('demo'); if(!d) return;
  var ex=JSON.parse(btn.getAttribute('data-ex'));
  document.getElementById('demo-title').textContent=ex.nome;
  document.getElementById('demo-muscle').textContent='Muscolo in lavoro: '+ex.muscolo;
  document.getElementById('demo-cues').innerHTML=(ex.indicazioni||[]).map(function(c){return '<li>'+c+'</li>'}).join('');
  document.getElementById('demo-err').textContent=ex.errore||'';
  var dd=document.getElementById('demo-desc'); if(dd) dd.textContent=ex.note||(ex.indicazioni&&ex.indicazioni[0])||'';
  curSex=btn.getAttribute('data-sex')||'maschile';
  curPose=getPose(ex.nome);
  startAnim(document.getElementById('demo-fig'));
  if(d.showModal) d.showModal();
}
var PHOTO_BASE='https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';
var PHOTO={'Squat':'Barbell_Squat','Stacchi da terra':'Barbell_Deadlift','Affondi camminati':'Barbell_Walking_Lunge','Leg press':'Leg_Press','Hip thrust':'Barbell_Hip_Thrust','Leg curl':'Lying_Leg_Curls','Calf allo step':'Standing_Calf_Raises','Distensioni su panca piana':'Barbell_Bench_Press_-_Medium_Grip','Distensioni con manubri su panca piana':'Dumbbell_Bench_Press','Military press bilanciere':'Barbell_Shoulder_Press','Alzate laterali con manubri':'Side_Lateral_Raise','French press con bilanciere':'EZ-Bar_Skullcrusher','Push up':'Pushups','Trazioni alla sbarra':'Pullups','Lat machine avanti':'Wide-Grip_Lat_Pulldown','Rematore con bilanciere':'Bent_Over_Barbell_Row','Rematore con manubrio':'One-Arm_Dumbbell_Row','Curl in piedi con bilanciere':'Barbell_Curl','Curl con manubri alternato':'Dumbbell_Bicep_Curl','Plank':'Plank','Crunch':'Crunches','Cyclette':'Bicycling_Stationary','Camminata in salita su treadmill':'Walking_Treadmill','Circuito a corpo libero':'Bodyweight_Squat'};
function photoSlug(name, foto){
  if(foto) return foto;
  if(PHOTO[name]) return PHOTO[name];
  for(var k in PHOTO){ if(name.indexOf(k)===0) return PHOTO[k]; }
  return null;
}
var photoTimer=null, photoPhase=0, photoMode=false;
function applyPhoto(){
  var img1=document.getElementById('demo-img1');
  if(img1) img1.style.opacity=photoPhase?'1':'0';
  var lab=document.getElementById('demo-phase');
  if(lab&&curPose) lab.textContent= photoPhase? curPose.f2 : curPose.f1;
}
function stopPhoto(){ if(photoTimer){clearInterval(photoTimer);photoTimer=null;} }
function startPhoto(){
  stopPhoto();
  var sp=parseInt((document.getElementById('demo-speed')||{}).value||'2600',10);
  photoPhase=0; applyPhoto();
  photoTimer=setInterval(function(){ photoPhase=1-photoPhase; applyPhoto(); }, sp);
  var b=document.getElementById('demo-pause'); if(b) b.textContent='Pausa';
}
function startAnim(fig){
  if(photoMode){ startPhoto(); return; }
  if(animId) cancelAnimationFrame(animId);
  if(!curPose) return;
  var dur=parseInt((document.getElementById('demo-speed')||{}).value||'2600',10);
  startT=performance.now();
  var lab=document.getElementById('demo-phase');
  function frame(now){
    var cyc=((now-startT)% (dur*2))/(dur);
    var ph=cyc<1?cyc:2-cyc;
    var k=ph*ph*(3-2*ph);
    renderFig(fig,curPose,k,curSex);
    if(lab) lab.textContent= cyc<1? curPose.f2 : curPose.f1;
    animId=requestAnimationFrame(frame);
  }
  animId=requestAnimationFrame(frame);
  var b=document.getElementById('demo-pause'); if(b) b.textContent='Pausa';
}
function togglePause(){
  var fig=document.getElementById('demo-fig');
  if(photoMode){
    if(photoTimer){ stopPhoto(); document.getElementById('demo-pause').textContent='Riprendi'; }
    else startPhoto();
    return;
  }
  if(animId){ cancelAnimationFrame(animId); animId=null; document.getElementById('demo-pause').textContent='Riprendi'; }
  else startAnim(fig);
}
var demoView='plate', curSlug=null;
function phaseCaption(s, fb){
  if(!s) return fb;
  var parts=s.split('—');
  return parts.length>1? parts.slice(1).join('—').trim() : fb;
}
function setDemoView(v){
  demoView=v;
  var plate=document.getElementById('demo-plate'), anim=document.getElementById('demo-photos'), fig=document.getElementById('demo-fig');
  var lab=document.getElementById('demo-phase');
  if(!photoMode){
    if(plate) plate.style.display='none';
    if(anim) anim.style.display='none';
    if(fig) fig.style.display='block';
    return;
  }
  if(v==='plate'){
    stopPhoto();
    if(plate) plate.style.display='flex';
    if(anim) anim.style.display='none';
    if(fig) fig.style.display='none';
    if(lab) lab.textContent='';
  } else {
    if(plate) plate.style.display='none';
    if(anim) anim.style.display='block';
    if(fig) fig.style.display='none';
    startPhoto();
  }
}
function openDemo(btn){
  var d=document.getElementById('demo'); if(!d) return;
  var ex=JSON.parse(btn.getAttribute('data-ex'));
  document.getElementById('demo-title').textContent=ex.nome;
  document.getElementById('demo-muscle').textContent='Muscolo in lavoro: '+ex.muscolo;
  document.getElementById('demo-cues').innerHTML=(ex.indicazioni||[]).map(function(c){return '<li>'+c+'</li>'}).join('');
  document.getElementById('demo-err').textContent=ex.errore||'';
  var dd=document.getElementById('demo-desc'); if(dd) dd.textContent=ex.note||(ex.indicazioni&&ex.indicazioni[0])||'';
  curSex=btn.getAttribute('data-sex')||'maschile';
  curPose=getPose(ex.nome);
  stopPhoto(); if(animId){cancelAnimationFrame(animId);animId=null;}
  var fig=document.getElementById('demo-fig');
  curSlug=photoSlug(ex.nome, ex.foto);
  photoMode=!!curSlug;
  document.getElementById('demo-cap0').textContent=phaseCaption(curPose.f1,'Partenza');
  document.getElementById('demo-cap1').textContent=phaseCaption(curPose.f2,'Arrivo');
  if(curSlug){
    var u0=PHOTO_BASE+curSlug+'/0.jpg', u1=PHOTO_BASE+curSlug+'/1.jpg';
    var p0=document.getElementById('demo-img0p'), p1=document.getElementById('demo-img1p');
    var a0=document.getElementById('demo-img0'), a1=document.getElementById('demo-img1');
    p0.onerror=function(){ if(photoMode){ photoMode=false; setDemoView('plate'); startAnim(fig); } };
    p0.src=u0; p1.src=u1; a0.src=u0; a1.src=u1; a1.style.opacity='0';
    setDemoView('plate');
  } else {
    setDemoView('plate');
    startAnim(fig);
  }
  if(d.showModal) d.showModal();
}
`;
function demoDialog() {
  return `<dialog id="demo"><h3 id="demo-title"></h3><p><span class="badge" id="demo-muscle"></span></p><p id="demo-desc" style="margin:6px 0 0"></p>
  <div id="demo-plate" style="display:none;gap:10px">
    <figure style="margin:0;flex:1"><img id="demo-img0p" alt="Fase 1" style="width:100%;border-radius:10px;display:block;border:1px solid #ddd"><figcaption style="margin-top:6px;font-size:.92em;display:flex;gap:8px;align-items:flex-start"><span class="num">1</span><span id="demo-cap0"></span></figcaption></figure>
    <figure style="margin:0;flex:1"><img id="demo-img1p" alt="Fase 2" style="width:100%;border-radius:10px;display:block;border:1px solid #ddd"><figcaption style="margin-top:6px;font-size:.92em;display:flex;gap:8px;align-items:flex-start"><span class="num">2</span><span id="demo-cap1"></span></figcaption></figure>
  </div>
  <div id="demo-photos" style="position:relative;max-width:430px;margin:0 auto;display:none"><img id="demo-img0" alt="Posizione di partenza" style="width:100%;border-radius:10px;display:block"><img id="demo-img1" alt="Posizione di arrivo" style="width:100%;border-radius:10px;display:block;position:absolute;inset:0;opacity:0;transition:opacity .7s ease"></div>
  <svg id="demo-fig" viewBox="0 0 320 240" width="100%" style="max-width:430px;display:block;margin:0 auto" aria-label="Dimostrazione animata dell’esercizio"></svg>
  <p id="demo-phase" style="text-align:center;color:#c23a1d;font-weight:600"></p>
  <p>Dimostrazione in stile tavola: le due fasi dell’esecuzione affiancate e numerate, con il muscolo che lavora indicato in rosso. Con il pulsante Animazione vedi le due posizioni alternate in automatico, come un’esecuzione continua.</p>
  <p><strong>Tecnica passo passo:</strong></p><ol id="demo-cues"></ol><p><strong>Errore da evitare:</strong> <span id="demo-err"></span></p>
  <p><button class="sec" onclick="setDemoView('plate')">Fasi affiancate</button> <button class="sec" onclick="setDemoView('anim')">Animazione</button></p>
  <label>Velocità <select id="demo-speed" onchange="startAnim(document.getElementById('demo-fig'))"><option value="3800">Lenta</option><option value="2600" selected>Normale</option><option value="1600">Veloce</option></select></label>
  <p><button class="sec" id="demo-pause" onclick="togglePause()">Pausa</button> <button onclick="document.getElementById('demo').close()">Chiudi</button></p></dialog>`;
}
function stripSteps(e) {
  const n = e.scalate || 2;
  const passi = e.stripPassi || [];
  const calo = ((e.stripCalo != null ? e.stripCalo : 25) / 100);
  const m = String(e.stripCarico || '').replace(',', '.').match(/(\d+(?:\.\d+)?)/);
  const base = m ? parseFloat(m[1]) : null;
  const out = [];
  for (let i = 0; i < n; i++) {
    let peso = '';
    if (base != null) { const w = Math.round(base * Math.pow(1 - calo, i + 1) * 2) / 2; peso = String(w).replace('.', ',') + ' kg'; }
    else if (passi[i] && passi[i].peso) { peso = passi[i].peso; }
    out.push({ peso, reps: (passi[i] && passi[i].reps) || '' });
  }
  return out;
}
/* Stripping: prescrizione unica per il cliente (es. 7-7-7 o 8-8-8).
   Le vecchie schede possono avere ancora serie/ripetizioni normali (3 x 12-15):
   in visualizzazione comanda solo la sequenza stripping, senza contraddizioni.
   Se le ripetizioni delle scalate non sono state scritte, default 7-7-7. */
function stripGiriVal(v, fallback) { const n = parseInt(v, 10); if (n >= 1 && n <= 6) return n; const f = parseInt(fallback, 10); return (f >= 1 && f <= 6) ? f : 1; }
function stripPausaVal(v, fallback) { const t = String(v == null ? '' : v).trim().slice(0, 30); if (t && t !== '-') return t; const f = String(fallback == null ? '' : fallback).trim().slice(0, 30); return (f && f !== '-') ? f : '90 sec'; }
function pausaSuperserie(run) { const st = (run || []).map(e => stripInfo(e)).find(Boolean); return st ? st.pausa : ((run && run[0] && run[0].recupero) || '90 sec'); }
function stripInfo(e) {
  if (!e || !e.stripping) return null;
  let n = parseInt(e.scalate, 10); if (!(n >= 1 && n <= 4)) n = 2;
  const passi = Array.isArray(e.stripPassi) ? e.stripPassi : [];
  const repsPasso = passi.map(x => { const v = parseInt(x && x.reps, 10); return (v >= 1 && v <= 100) ? v : null; });
  const main = /^\s*(\d+)\s*$/.exec(String(e.ripetizioni || ''));
  const mainRep = main ? parseInt(main[1], 10) : null;
  const base = repsPasso.find(v => v != null) || ((mainRep >= 1 && mainRep <= 20) ? mainRep : 7);
  const seq = [base];
  for (let i = 0; i < n; i++) seq.push(repsPasso[i] != null ? repsPasso[i] : base);
  const calo = (e.stripCalo != null && e.stripCalo >= 5 && e.stripCalo <= 60) ? e.stripCalo : 25;
  const m = String(e.stripCarico || '').replace(',', '.').match(/(\d+(?:\.\d+)?)/);
  const carico = m ? parseFloat(m[1]) : null;
  const fmtKg = v => String(Math.round(v * 2) / 2).replace('.', ',') + ' kg';
  const pesi = seq.map((_, i) => carico != null ? fmtKg(carico * Math.pow(1 - calo / 100, i)) : ((passi[i - 1] && passi[i - 1].peso) || ''));
  const giri = stripGiriVal(e.stripGiri, e.serie);
  const pausa = stripPausaVal(e.stripPausa, e.recupero);
  return { seq, pesi, calo, carico, giri, pausa, recupero: pausa };
}
function stripPassiTesto(e, inSup) {
  const info = stripInfo(e); if (!info) return '';
  const parti = info.seq.map((r, i) => {
    if (i === 0) return 'fai ' + r + ' ripetizioni' + (info.pesi[0] ? ' con ' + info.pesi[0] : ' con il carico iniziale');
    const ultimo = i === info.seq.length - 1;
    return 'senza pausa scala subito ' + (info.pesi[i] ? 'a ' + info.pesi[i] : 'il peso di circa il ' + info.calo + '%') + ' e fai ' + (ultimo ? 'le ultime ' : 'altre ') + r + ' ripetizioni';
  });
  let t = 'Stripping ' + info.seq.join('-') + ': ' + parti.join('; ') + '.';
  if (inSup) t += ' In superserie: senza pausa tra gli esercizi; la pausa tra un giro e l\u2019altro \u00e8 quella a fine superserie indicata sotto.';
  else if (info.giri > 1) t += ' Pausa di ' + info.pausa + ', poi ripeti tutta la sequenza: ' + info.giri + ' giri in totale.';
  else t += ' Pausa di ' + info.pausa + ' solo alla fine della sequenza (1 giro in totale).';
  if (inSup && info.giri > 1) t += ' Ripeti tutta la sequenza per ' + info.giri + ' giri in totale (un giro per ogni giro di superserie).';
  return t;
}
function demoEx(e) { const c = Object.assign({}, e); const info = stripInfo(e); if (info) { c.ripetizioni = String(info.seq[0]); c.stripPassi = info.seq.slice(1).map(r => ({ reps: String(r) })); delete c.piramidale; delete c.stripPrevRip; c.serie = info.giri; c.recupero = info.pausa; c.stripGiri = info.giri; c.stripPausa = info.pausa; } return c; }
const OBIETTIVI_SCHEDA = ['Allenamento cardio PHA', 'Allenamento monofrequenza', 'Allenamento multifrequenza', 'Aumento della massa muscolare', 'Allenamento PHA', 'Aumento della resistenza', 'Aumento della forza', 'Tonificazione muscolare', 'Allenamento a circuito', 'Dimagrimento'];
const LIVELLI_SCHEDA = ['Principiante (atleta da meno di 6 mesi)', 'Intermedio (atleta da 6 a 18 mesi)', 'Intermedio-avanzato (atleta da 2 a 4 anni)', 'Avanzato (atleta da 5 anni o pi\u00f9)'];
function ensureProps(p, c) {
  if (!p) return;
  if (!p.titolo) p.titolo = 'Programma di allenamento';
  if (!p.livello) p.livello = c.esperienza === 'avanzato' ? LIVELLI_SCHEDA[3] : c.esperienza === '2-4anni' ? LIVELLI_SCHEDA[2] : c.esperienza === 'intermedio' ? LIVELLI_SCHEDA[1] : LIVELLI_SCHEDA[0];
  if (!p.obiettivoScheda) { const map = { 'forza': 'Aumento della forza', 'massa': 'Aumento della massa muscolare', 'definizione': 'Dimagrimento', 'forza-massa': 'Aumento della massa muscolare', 'forza-definizione': 'Aumento della forza', 'massa-definizione': 'Tonificazione muscolare', 'misto': 'Tonificazione muscolare' }; p.obiettivoScheda = map[c.obiettivo] || 'Tonificazione muscolare'; }
  if (p.commenti == null) p.commenti = '';
}

/* ---------- Storico schede precedenti ----------
   Quando una nuova scheda sostituisce quella corrente (AI, dal profilo, da zero),
   la precedente viene archiviata qui con la data: mai persa. Le modifiche manuali
   alla scheda corrente non creano copie. Schede vuote (senza esercizi) non si archiviano. */
function schedaHaEsercizi(p) {
  return !!(p && (((p.giorni || []).some(d => d && Array.isArray(d.esercizi) && d.esercizi.length)) || (p.testoLibero && String(p.testoLibero).trim())));
}
function storicoSchede(clientId) {
  if (!db.planHistory || typeof db.planHistory !== 'object') db.planHistory = {};
  if (!Array.isArray(db.planHistory[clientId])) db.planHistory[clientId] = [];
  return db.planHistory[clientId];
}
function archiviaSchedaCorrente(c) {
  const cur = db.plans[c.id];
  if (!schedaHaEsercizi(cur)) return false;
  ensureProps(cur, c);
  storicoSchede(c.id).unshift({ id: id(), archiviataIl: today(), scheda: JSON.parse(JSON.stringify(cur)) });
  return true;
}
function sostituisciScheda(c, nuova) { archiviaSchedaCorrente(c); db.plans[c.id] = nuova; }
function dataIt(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso || '');
}
function etichettaStorico(v, perCliente) {
  const p = (v && v.scheda) || {};
  const titolo = perCliente ? titoloCliente(p.titolo, 'Programma di allenamento') : (p.titolo || 'Programma di allenamento');
  const obiettivo = perCliente ? testoCliente(p.obiettivoScheda) : (p.obiettivoScheda || '');
  return dataIt(v.archiviataIl) + ' \u2014 ' + titolo + (obiettivo ? ' \u00b7 ' + obiettivo : '');
}
function storicoTrainerHtml(c, includiDialog) {
  const st = storicoSchede(c.id);
  if (!st.length) return '';
  let h = '<details class="card" id="schede-precedenti"><summary>🗂️ Schede precedenti (' + st.length + ')</summary>'
    + '<p style="color:#3c5546;font-size:.92em">Le vecchie schede di questo cliente, salvate in automatico quando ne crei una nuova. Puoi aprirle, stamparle o ripristinarle come scheda attuale: quella in uso finisce a sua volta qui, niente va perso.</p>';
  st.forEach(v => {
    const p = v.scheda || {};
    ensureProps(p, c);
    h += '<details style="border:1px solid #d8e6d8;border-radius:10px;padding:8px 12px;margin:8px 0"><summary style="cursor:pointer;font-weight:700;color:#0b3d2a;padding:6px 0">' + esc(etichettaStorico(v, false)) + (p.schema ? ' \u00b7 schema ' + esc(p.schema) : '') + '</summary>'
      + planHtml(p, c.sesso, false, true)
      + '<div class="row" style="margin-top:8px">'
      + '<form method="post" action="/trainer/clienti/' + c.id + '/scheda-storico-ripristina" onsubmit="return confirm(\'Ripristinare questa scheda come scheda attuale? Quella in uso viene salvata nelle schede precedenti.\')"><input type="hidden" name="storicoId" value="' + esc(v.id) + '"><button class="sec" style="width:100%;padding:12px">\u21A9\uFE0F Ripristina come scheda attuale</button></form>'
      + '<a class="btn sec" href="/trainer/clienti/' + c.id + '/stampa?storico=' + esc(v.id) + '" target="_blank" style="text-align:center;padding:12px">🖨 Stampa</a>'
      + '<form method="post" action="/trainer/clienti/' + c.id + '/scheda-storico-elimina" onsubmit="return confirm(\'Eliminare definitivamente questa vecchia scheda?\')"><input type="hidden" name="storicoId" value="' + esc(v.id) + '"><button class="sec" style="width:100%;padding:12px;background:#fde8e8;color:#8b1a1a">Elimina</button></form>'
      + '</div></details>';
  });
  return h + '</details>' + (includiDialog ? demoDialog() : '');
}
function storicoClienteHtml(c, includiDialog) {
  const st = storicoSchede(c.id);
  if (!st.length) return '';
  let h = '<details class="card"><summary>🗂️ Le tue schede precedenti (' + st.length + ')</summary>'
    + '<p style="color:#3c5546;font-size:.92em">Le schede che hai seguito in passato, da rivedere quando vuoi. La scheda da seguire adesso \u00e8 quella qui sopra.</p>';
  st.forEach(v => {
    const p = v.scheda || {};
    ensureProps(p, c);
    h += '<details style="border:1px solid #d8e6d8;border-radius:10px;padding:8px 12px;margin:8px 0"><summary style="cursor:pointer;font-weight:700;color:#0b3d2a;padding:6px 0">' + esc(etichettaStorico(v, true)) + '</summary>'
      + planHtmlCliente(p, c.sesso, c.nome + ' ' + c.cognome, true)
      + '</details>';
  });
  return h + '</details>' + (includiDialog ? demoDialog() : '');
}

/* ---------- Storico piani alimentari precedenti ----------
   Quando un nuovo piano sostituisce quello corrente (AI o da zero), il precedente
   viene archiviato qui con data e kcal obiettivo: mai perso. Le modifiche manuali
   (grammi, alimenti, proprietà) non creano copie. Piani vuoti non si archiviano. */
function pianoHaAlimenti(mp) {
  return !!(mp && (mp.giorni || []).some(g => g && (g.pasti || []).some(p => p && Array.isArray(p.alimenti) && p.alimenti.length)));
}
function storicoPiani(clientId) {
  if (!db.mealHistory || typeof db.mealHistory !== 'object') db.mealHistory = {};
  if (!Array.isArray(db.mealHistory[clientId])) db.mealHistory[clientId] = [];
  return db.mealHistory[clientId];
}
function archiviaPianoCorrente(c) {
  const cur = db.mealPlans[c.id];
  if (!pianoHaAlimenti(cur)) return false;
  storicoPiani(c.id).unshift({ id: id(), archiviataIl: today(), piano: JSON.parse(JSON.stringify(cur)) });
  return true;
}
function sostituisciPiano(c, nuovo) { archiviaPianoCorrente(c); db.mealPlans[c.id] = nuovo; }
function etichettaStoricoPiano(v, perCliente) {
  const mp = (v && v.piano) || {};
  const titolo = perCliente ? titoloCliente(mp.titolo, 'Piano alimentare') : (mp.titolo || 'Piano alimentare');
  return dataIt(v.archiviataIl) + ' \u2014 ' + titolo + (mp.kcalTarget ? ' \u00b7 circa ' + mp.kcalTarget + ' kcal al giorno' : '');
}
function storicoPianiTrainerHtml(c) {
  const st = storicoPiani(c.id);
  if (!st.length) return '';
  let h = '<details class="card" id="piani-precedenti"><summary>🍽️ Piani alimentari precedenti (' + st.length + ')</summary>'
    + '<p style="color:#3c5546;font-size:.92em">I vecchi piani alimentari di questo cliente, salvati in automatico quando ne crei uno nuovo. Puoi aprirli in sola lettura o ripristinarli come piano attuale: quello in uso finisce a sua volta qui, niente va perso.</p>';
  st.forEach(v => {
    const mp = v.piano || {};
    h += '<details style="border:1px solid #d8e6d8;border-radius:10px;padding:8px 12px;margin:8px 0"><summary style="cursor:pointer;font-weight:700;color:#0b3d2a;padding:6px 0">' + esc(etichettaStoricoPiano(v, false)) + (mp.conAI ? ' \u00b7 🤖 Generato con AI' : '') + '</summary>'
      + mealPlanHtml(mp)
      + '<div class="row" style="margin-top:8px">'
      + '<form method="post" action="/trainer/clienti/' + c.id + '/piano-storico-ripristina" onsubmit="return confirm(\'Ripristinare questo piano come piano alimentare attuale? Quello in uso viene salvato nei piani precedenti.\')"><input type="hidden" name="storicoId" value="' + esc(v.id) + '"><button class="sec" style="width:100%;padding:12px">\u21A9\uFE0F Ripristina come piano attuale</button></form>'
      + '<form method="post" action="/trainer/clienti/' + c.id + '/piano-storico-elimina" onsubmit="return confirm(\'Eliminare definitivamente questo vecchio piano alimentare?\')"><input type="hidden" name="storicoId" value="' + esc(v.id) + '"><button class="sec" style="width:100%;padding:12px;background:#fde8e8;color:#8b1a1a">Elimina</button></form>'
      + '</div></details>';
  });
  return h + '</details>';
}
function storicoPianiClienteHtml(c) {
  const st = storicoPiani(c.id);
  if (!st.length) return '';
  let h = '<details class="card"><summary>🍽️ I tuoi piani alimentari precedenti (' + st.length + ')</summary>'
    + '<p style="color:#3c5546;font-size:.92em">I piani alimentari che hai seguito in passato, da rivedere quando vuoi. Il piano da seguire adesso \u00e8 quello qui sopra.</p>';
  st.forEach(v => {
    h += '<details style="border:1px solid #d8e6d8;border-radius:10px;padding:8px 12px;margin:8px 0"><summary style="cursor:pointer;font-weight:700;color:#0b3d2a;padding:6px 0">' + esc(etichettaStoricoPiano(v, true)) + '</summary>'
      + mealPlanHtml(v.piano || {})
      + '</details>';
  });
  return h + '</details>';
}
function printPlan(c, p) {
  const repFrase = (e, inSup2) => { const pir = pirSeq(e); if (pir) return 'Serie piramidali: ' + pir.join(', ') + ' ripetizioni' + (inSup2 ? ', senza pausa tra gli esercizi della superserie' : ', pausa di ' + esc(e.recupero || '2 min') + ' tra le serie') + '. A ogni serie aumenta il carico.';
    const s = parseInt(e.serie, 10) || 0;
    const r = String(e.ripetizioni || '');
    const mm = r.match(/(\d+)\s*[-\u2013]\s*(\d+)/);
    const one = r.match(/\d+/);
    if (!s) return 'Esegui l\u2019esercizio per almeno ' + esc(e.recupero || 'il tempo indicato') + '.';
    let f = 'Completa ' + s + ' serie da ';
    if (mm) f += 'almeno ' + mm[1] + ' e massimo ' + mm[2] + ' ripetizioni';
    else if (one) f += 'almeno ' + one[0] + ' ripetizioni';
    else f += esc(r) + ' ripetizioni';
    f += '.';
    if (e.recupero) f += ' Fai una pausa di ' + esc(e.recupero) + ' al termine dell\u2019esercizio.';
    return f;
  };
  const stripFrase = (e, inSup2) => {
    const info = stripInfo(e); if (!info) return '';
    return '<p><strong>🔥 Stripping ' + info.seq.join(' \u2192 ') + ':</strong> ' + esc(stripPassiTesto(e, inSup2).replace(/^Stripping [0-9-]+: /, '')) + '</p>';
  };
  const art = (e0, inSup2) => { const e = exCliente(e0); return '<article><h3>' + esc(e.muscolo || '') + ': ' + esc(e.nome) + '</h3>' + (e.note ? '<p class="desc">' + esc(e.note) + '</p>' : '') + (e.stripping ? stripFrase(e, inSup2) : '<p>' + repFrase(e, inSup2) + '</p>') + '</article>'; };
  const inSup = (e, prev) => e.conSopra || (e.superset && prev && prev.superset === e.superset);
  let sessions = '';
  (p.giorni || []).forEach((d, gi) => {
    sessions += '<section><h2>' + (gi + 1) + '\u00b0 sessione \u00b7 ' + esc(testoCliente(d.focus)) + '</h2>';
    let i = 0;
    while (i < d.esercizi.length) {
      const e = d.esercizi[i];
      if (i + 1 < d.esercizi.length && inSup(d.esercizi[i + 1], e)) {
        const run = [e]; i++;
        while (i < d.esercizi.length && inSup(d.esercizi[i], run[run.length - 1])) { run.push(d.esercizi[i]); i++; }
        sessions += '<div class="sup"><p><strong>SUPERSERIE</strong> \u2014 esercizi uno dopo l\u2019altro, senza pausa tra un esercizio e l\u2019altro.</p>' + run.map(x => art(x, true)).join('') + '<p><strong>Pausa: ' + esc(pausaSuperserie(run)) + '</strong> \u2014 solo dopo aver completato tutti gli esercizi della superserie, poi ripeti il giro.</p></div>';
      } else { sessions += art(e, false); i++; }
    }
    sessions += '</section>';
  });
  const data = p.generataIl || new Date().toLocaleDateString('it-IT');
  return '<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stampa scheda \u2014 ' + esc(titoloCliente(p.titolo, 'Scheda')) + '</title><style>body{font-family:Georgia,serif;color:#123126;max-width:820px;margin:0 auto;padding:20px}header{border-bottom:3px solid #0b3d2a;padding-bottom:10px}h1{text-transform:uppercase;color:#0b3d2a;margin:4px 0}article{border-bottom:1px solid #ddd;padding:8px 0}article h3{margin:4px 0}.warn{border:2px solid #0b3d2a;border-radius:8px;padding:10px;margin:14px 0;background:#f2fbf5}.sup{border:2px solid #16a34a;border-radius:8px;padding:8px;margin:10px 0}footer{margin-top:20px;color:#555;font-size:.85em}.noprint{margin:12px 0}@media print{.noprint{display:none}}</style></head><body>'
    + '<div class="noprint"><label><input type="checkbox" id="ckdesc" checked onchange="document.querySelectorAll(\'.desc\').forEach(function(x){x.style.display=this.checked?\'\':\'none\';},this)"> Visualizza le descrizioni degli esercizi</label> <button onclick="window.print()">Stampa</button></div>'
    + '<header><p style="margin:0;color:#0b3d2a"><strong>Ergys Mjeda Trainer&amp;Clienti</strong></p><h1>' + esc(titoloCliente(p.titolo, 'Programma di allenamento')) + '</h1><p>' + esc(testoCliente(p.obiettivoScheda)) + (p.livello ? ' \u00b7 ' + esc(testoCliente(p.livello)) : '') + '<br><strong>' + esc(c.nome) + ' ' + esc(c.cognome) + '</strong> \u2014 ' + esc(data) + '</p></header>'
    + '<div class="warn"><strong>ISTRUZIONI E AVVERTENZE</strong>' + (testoCliente(p.commenti) ? '<p>' + esc(testoCliente(p.commenti)) + '</p>' : (testoCliente(p.riepilogo) ? '<p>' + esc(testoCliente(p.riepilogo)) + '</p>' : '')) + '<p>Prima di intraprendere qualsiasi allenamento \u00e8 consigliabile effettuare una visita medica per l\u2019idoneit\u00e0 sportiva. Ogni allenamento deve avvenire sotto il controllo di personale professionalmente preparato e qualificato. Interrompere immediatamente l\u2019allenamento in caso di malessere o affaticamento anomalo.</p></div>'
    + sessions
    + '<footer>\u00a9 Ergys Mjeda Trainer&amp;Clienti</footer></body></html>';
}
function fraseEsercizio(e, noPausa) { if (e.stripping) return esc(stripPassiTesto(e, noPausa)); const pir = pirSeq(e); if (pir) return 'Serie piramidali: ' + pir.join(', ') + ' ripetizioni' + (noPausa ? ', senza pausa tra gli esercizi della superserie' : ', pausa di ' + esc(e.recupero || '2 min') + ' tra le serie') + '. A ogni serie aumenta il carico.';
  const s = parseInt(e.serie, 10) || 0;
  const r = String(e.ripetizioni || '');
  const mm = r.match(/(\d+)\s*[-\u2013]\s*(\d+)/);
  const one = r.match(/\d+/);
  if (!s) return 'Esegui l\u2019esercizio per almeno ' + esc(e.recupero || 'il tempo indicato') + '.';
  if (/sec|min/i.test(r)) return 'Completa ' + s + ' serie da ' + esc(r) + ' ciascuna.' + (!noPausa && e.recupero ? ' Fai una pausa di ' + esc(e.recupero) + ' al termine dell\u2019esercizio.' : '');
  let f = 'Completa ' + s + ' serie da ';
  if (mm) f += 'almeno ' + mm[1] + ' e massimo ' + mm[2] + ' ripetizioni';
  else if (one) f += 'almeno ' + one[0] + ' ripetizioni';
  else f += esc(r) + ' ripetizioni';
  f += '.';
  if (!noPausa && e.recupero) f += ' Fai una pausa di ' + esc(e.recupero) + ' al termine dell\u2019esercizio.';
  return f;
}
function pirFraseHtml(e, inSup2) {
  const s = pirSeq(e);
  if (!s) return '';
  return '<div style="border:2px solid #6d28d9;border-radius:10px;padding:10px;margin:8px 0;background:#f5f0ff"><p style="margin:0"><strong>🔺 PIRAMIDALE</strong></p><p style="margin:4px 0;font-size:1.5em;font-weight:800;color:#4c1d95">' + s.join(' \u2192 ') + '</p><p style="margin:0">' + s.length + ' serie: ' + s.map((n, i) => 'serie ' + (i + 1) + ' da ' + n).join(', ') + ' ripetizioni. ' + (inSup2 ? 'In superserie: <strong>senza pausa tra gli esercizi</strong>, la pausa vale solo a fine giro.' : '<strong>Recupero ' + esc(e.recupero || '2 min') + ' tra una serie e l\u2019altra.</strong>') + ' A ogni serie aumenta il carico.</p></div>';
}
function pirBoxHtml(e) {
  const s = pirSeq(e);
  return '<div style="border:1px dashed #6d28d9;border-radius:8px;padding:8px;margin-top:6px"><strong>🔺 Piramidale</strong><br>'
    + '<label style="margin:6px 4px 0 0">Sequenza ripetizioni <input name="pirSeq" value="' + (s ? s.join('-') : '') + '" placeholder="es. 10-8-6" oninput="pirCalc(this)" style="width:130px;display:inline-block"></label>'
    + '<label style="margin:6px 4px 0 0">Recupero <input name="pirRecupero" value="' + esc(s ? (e.recupero || '2 min') : '2 min') + '" placeholder="es. 2 min" oninput="pirCalc(this)" style="width:90px;display:inline-block"></label>'
    + '<p class="pirprev" style="margin:4px 0;font-weight:700;color:#4c1d95">' + (s ? s.length + ' serie: ' + s.join(' \u2192 ') + ' \u00b7 recupero ' + esc(e.recupero || '2 min') + ' tra le serie' : 'Scrivi da 2 a 6 numeri da 1 a 100, es. 10-8-6') + '</p>'
    + '<div style="margin-top:6px">' + (s ? '<button class="sec" name="azione" value="piramidale">Salva piramidale</button> <button class="sec" name="azione" value="piramidale-off">Togli piramidale</button> <span style="background:#6d28d9;color:#fff;padding:1px 7px;border-radius:99px;font-size:.75em">PIRAMIDALE attivo</span>' : '<button class="sec" name="azione" value="piramidale">Attiva piramidale</button>') + '</div>'
    + '<small style="color:#3c5546">Esempio: 10-8-6 con recupero 2 min. Serie e ripetizioni si impostano da sole.</small></div>';
}
function stripFraseHtml(e, inSup2) {
  const info = stripInfo(e); if (!info) return '';
  const passi = info.seq.map((r, i) => {
    let t;
    if (i === 0) t = 'Fai <strong>' + r + ' ripetizioni</strong>' + (info.pesi[0] ? ' con <strong>' + esc(info.pesi[0]) + '</strong>' : ' con il carico iniziale');
    else t = '<strong>Senza pausa</strong>, scala subito ' + (info.pesi[i] ? 'a <strong>' + esc(info.pesi[i]) + '</strong>' : 'il peso di circa il <strong>' + info.calo + '%</strong>') + ' e fai ' + (i === info.seq.length - 1 ? 'le ultime ' : 'altre ') + '<strong>' + r + ' ripetizioni</strong>';
    return '<li>' + t + '</li>';
  }).join('');
  let fine;
  if (inSup2) fine = 'In superserie: <strong>senza pausa tra gli esercizi</strong>; la pausa tra un giro e l\u2019altro \u00e8 quella a <strong>fine superserie</strong> indicata sotto.' + (info.giri > 1 ? ' Ripeti tutta la sequenza per <strong>' + info.giri + ' giri in totale</strong> (un giro per ogni giro di superserie).' : '');
  else if (info.giri > 1) fine = '⏸ <strong>Pausa di ' + esc(info.pausa) + '</strong>, poi ripeti tutta la sequenza: <strong>' + info.giri + ' giri in totale</strong>.';
  else fine = '⏸ <strong>Pausa di ' + esc(info.pausa) + ' solo alla fine</strong> di tutta la sequenza (1 giro in totale).';
  return '<div style="border:2px solid #d97706;border-radius:10px;padding:10px;margin:8px 0;background:#fdf6ec"><p style="margin:0"><strong>🔥 STRIPPING</strong></p><p style="margin:4px 0;font-size:1.5em;font-weight:800;color:#92400e">' + info.seq.join(' \u2192 ') + '</p><ol style="margin:4px 0 4px 20px;padding:0">' + passi + '</ol><p style="margin:4px 0 0">' + fine + '</p></div>';
}
const PHOTO_ORIG = {'Squat':'Barbell_Squat','Stacchi da terra':'Barbell_Deadlift','Affondi camminati':'Barbell_Walking_Lunge','Leg press':'Leg_Press','Hip thrust':'Barbell_Hip_Thrust','Leg curl':'Lying_Leg_Curls','Calf allo step':'Standing_Calf_Raises','Distensioni su panca piana':'Barbell_Bench_Press_-_Medium_Grip','Distensioni con manubri su panca piana':'Dumbbell_Bench_Press','Military press bilanciere':'Barbell_Shoulder_Press','Alzate laterali con manubri':'Side_Lateral_Raise','French press con bilanciere':'EZ-Bar_Skullcrusher','Push up':'Pushups','Trazioni alla sbarra':'Pullups','Lat machine avanti':'Wide-Grip_Lat_Pulldown','Rematore con bilanciere':'Bent_Over_Barbell_Row','Rematore con manubrio':'One-Arm_Dumbbell_Row','Curl in piedi con bilanciere':'Barbell_Curl','Curl con manubri alternato':'Dumbbell_Bicep_Curl','Plank':'Plank','Crunch':'Crunches','Cyclette':'Bicycling_Stationary','Camminata in salita su treadmill':'Walking_Treadmill','Circuito a corpo libero':'Bodyweight_Squat'};
function slugFoto(e) { if (e.foto) return e.foto; if (PHOTO_ORIG[e.nome]) return PHOTO_ORIG[e.nome]; for (const k in PHOTO_ORIG) { if (e.nome && e.nome.indexOf(k) === 0) return PHOTO_ORIG[k]; } return null; }
function anteprimaFoto(e, sex) {
  const slug = slugFoto(e);
  if (!slug) return '';
  const base = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/' + slug + '/';
  return '<div style="display:flex;gap:6px;margin:6px 0;cursor:pointer" data-sex="' + esc(sex || 'maschile') + '" data-ex=\'' + esc(JSON.stringify(demoEx(e))) + '\' onclick="openDemo(this)" title="Tocca per la dimostrazione completa">' + [0, 1].map(i => '<span style="position:relative;flex:1;max-width:200px"><img src="' + base + i + '.jpg" alt="' + esc(e.nome) + ' fase ' + (i + 1) + '" loading="lazy" style="width:100%;height:124px;object-fit:cover;border-radius:8px;border:1px solid #d8e6d8;display:block;background:#f4faf4" onerror="this.parentNode.style.display=\'none\'"><span style="position:absolute;top:4px;left:4px;background:#c0392b;color:#fff;font-weight:800;font-size:.72em;padding:1px 6px;border-radius:99px">' + (i + 1) + '</span></span>').join('') + '</div>';
}
function planHtmlCliente(p, sex, nomeCliente, senzaDialog) {
  if (!p) return '<div class="card">Nessuna scheda assegnata al momento.</div>';
  let h = '<div class="card"><p style="margin:0;color:#0b3d2a"><strong>Ergys Mjeda Trainer&amp;Clienti</strong></p><h2 style="text-transform:uppercase;color:#0b3d2a;margin:6px 0">' + esc(titoloCliente(p.titolo, 'Programma di allenamento')) + '</h2><p style="margin:0">' + esc(testoCliente(p.obiettivoScheda)) + (p.livello ? ' \u00b7 ' + esc(testoCliente(p.livello)) : '') + '<br><strong>' + esc(nomeCliente || '') + '</strong>' + (p.generataIl ? ' \u2014 ' + esc(p.generataIl) : '') + '</p></div>';
  h += '<div class="card" style="border:2px solid #0b3d2a;background:#f2fbf5"><strong>ISTRUZIONI E AVVERTENZE</strong>' + (testoCliente(p.commenti) ? '<p>' + esc(testoCliente(p.commenti)) + '</p>' : (testoCliente(p.riepilogo) ? '<p>' + esc(testoCliente(p.riepilogo)) + '</p>' : '')) + '<p>Prima di intraprendere qualsiasi allenamento \u00e8 consigliabile effettuare una visita medica per l\u2019idoneit\u00e0 sportiva. Ogni allenamento deve avvenire sotto il controllo di personale professionalmente preparato e qualificato. Interrompere immediatamente l\u2019allenamento in caso di malessere o affaticamento anomalo.</p></div>';
  const inSup = (e, prev) => e.conSopra || (e.superset && prev && prev.superset === e.superset);
  const chip = (lab, val) => '<span style="flex:1;background:#f2fbf5;border:2px solid #0b3d2a;border-radius:10px;padding:6px 4px;text-align:center"><span style="display:block;font-size:.68em;letter-spacing:.08em;color:#3c5546;font-weight:700">' + lab + '</span><span style="display:block;font-size:1.3em;font-weight:800;color:#0b3d2a">' + esc(String(val)) + '</span></span>';
  const chips = (e, inSup2) => { const s = parseInt(e.serie, 10) || 0; const r = String(e.ripetizioni || '');
    let h = '<div style="display:flex;gap:8px;margin:8px 0">';
    const strip = stripInfo(e);
    if (strip) { h += chip('STRIPPING', strip.seq.join('-')); h += chip('GIRI', strip.giri); if (!inSup2) h += chip('PAUSA', strip.pausa); return h + '</div>'; }
    if (!s) h += chip('DURATA', r);
    else if (/sec|min/i.test(r)) { h += chip('SERIE', s); h += chip(s <= 1 ? 'DURATA' : 'TEMPO', r); if (!inSup2 && e.recupero && e.recupero !== '-') h += chip('RECUPERO', e.recupero); }
    else { h += chip('SERIE', s); h += chip('RIPETIZIONI', r); if (!inSup2 && e.recupero && e.recupero !== '-') h += chip('RECUPERO', e.recupero); }
    return h + '</div>'; };
  const art = (e0, inSup2) => { const e = exCliente(e0); return '<div style="border-bottom:1px solid #d8e6d8;padding:10px 0"><p style="margin:0 0 4px"><strong>' + esc(e.muscolo || '') + ': ' + esc(e.nome) + '</strong>' + (e.tipo ? ' <span style="background:#dcefe0;color:#0b3d2a;padding:1px 7px;border-radius:99px;font-size:.75em">' + (e.tipo === 'mono' ? 'Monoarticolare' : 'Multiarticolare') + '</span>' : '') + '</p>' + anteprimaFoto(e, sex) + chips(e, inSup2) + (e.stripping ? stripFraseHtml(e, inSup2) : pirFraseHtml(e, inSup2)) + '<p style="margin:6px 0 0"><button class="sec" data-sex="' + esc(sex || 'maschile') + '" data-ex=\'' + esc(JSON.stringify(demoEx(e))) + '\' onclick="openDemo(this)">Dimostrazione</button></p></div>'; };
  (p.giorni || []).forEach((d, gi) => {
    h += '<div class="card"><h3>' + (gi + 1) + '\u00b0 sessione \u00b7 ' + esc(testoCliente(d.focus)) + '</h3>';
    let i = 0;
    while (i < d.esercizi.length) {
      const e = d.esercizi[i];
      if (i + 1 < d.esercizi.length && inSup(d.esercizi[i + 1], e)) {
        const run = [e]; i++;
        while (i < d.esercizi.length && inSup(d.esercizi[i], run[run.length - 1])) { run.push(d.esercizi[i]); i++; }
        h += '<div style="border:2px solid #16a34a;border-radius:10px;padding:10px;margin:10px 0;background:#f2faf3"><p style="margin:0 0 6px"><strong>SUPERSERIE</strong> \u2014 esegui questi esercizi uno dopo l\u2019altro, <strong>senza pausa tra un esercizio e l\u2019altro</strong> e senza tempi di recupero in mezzo:</p>' + run.map(x => art(x, true)).join('') + '<p style="margin:6px 0 0"><strong>\u23f8 Pausa: ' + esc(pausaSuperserie(run)) + '</strong> \u2014 solo dopo aver completato tutti gli esercizi della superserie, poi ripeti il giro.</p></div>';
      } else { h += art(e, false); i++; }
    }
    h += '</div>';
  });
  return h + (senzaDialog ? '' : demoDialog());
}
function planHtml(p, sex, isClient, senzaDialog) {
  if (!p) return '<div class="card">Nessuna scheda assegnata al momento.</div>';
  let h = `<div class="card"><h3>${esc(p.titolo || 'Scheda')} — schema ${esc(p.schema || '')}</h3>${p.obiettivoScheda ? '<p><strong>Obiettivo:</strong> ' + esc(p.obiettivoScheda) + (p.livello ? ' · <strong>Livello:</strong> ' + esc(p.livello) : '') + '</p>' : ''}<p>${esc(p.riepilogo || '')}</p>${p.commenti ? '<p><strong>Istruzioni del trainer:</strong> ' + esc(p.commenti) + '</p>' : ''}</div>`;
  (p.giorni || []).forEach(d => {
    h += `<div class="card"><h4>${esc(d.giorno)} · ${esc(d.focus)}</h4>`;
    const rowHtml = e => { const strip = stripInfo(e); const presc = strip ? '🔥 STRIPPING ' + strip.seq.join('-') + ', ' + strip.giri + (strip.giri === 1 ? ' giro' : ' giri') + ', pausa ' + esc(strip.pausa) + ' tra i giri' : esc(e.serie) + ' x ' + esc(e.ripetizioni) + ', recupero ' + esc(e.recupero); const base = `<p><strong>${esc(e.nome)}</strong> ${e.tipo ? '<span style="background:#dcefe0;color:#0b3d2a;padding:1px 7px;border-radius:99px;font-size:.75em">' + (e.tipo === 'mono' ? 'Monoarticolare' : 'Multiarticolare') + '</span>' : ''} — ${presc}<br><small>${esc(e.note || '')}</small> <button class="sec" data-sex="${esc(sex || 'maschile')}" data-ex='${esc(JSON.stringify(demoEx(e)))}' onclick="openDemo(this)">Dimostrazione</button></p>`; return strip ? base + stripFraseHtml(e, false) : base + pirFraseHtml(e, false); };
    let i2 = 0;
    const inSup = (e, prev) => e.conSopra || (e.superset && prev && prev.superset === e.superset);
    while (i2 < d.esercizi.length) {
      const e2 = d.esercizi[i2];
      if (i2 + 1 < d.esercizi.length && inSup(d.esercizi[i2 + 1], e2)) {
        const run = [e2];
        i2++;
        while (i2 < d.esercizi.length && inSup(d.esercizi[i2], run[run.length - 1])) { run.push(d.esercizi[i2]); i2++; }
        const rowSup = e => { const strip = stripInfo(e); return `<p><strong>${esc(e.nome)}</strong>${strip ? ' <span style="background:#d97706;color:#fff;padding:1px 7px;border-radius:99px;font-size:.75em">🔥 STRIPPING ' + strip.seq.join('-') + '</span>' : (pirSeq(e) ? ' <span style="background:#6d28d9;color:#fff;padding:1px 7px;border-radius:99px;font-size:.75em">🔺 PIRAMIDALE ' + pirSeq(e).join('-') + '</span>' : '')} ${e.tipo ? '<span style="background:#dcefe0;color:#0b3d2a;padding:1px 7px;border-radius:99px;font-size:.75em">' + (e.tipo === 'mono' ? 'Monoarticolare' : 'Multiarticolare') + '</span>' : ''} — ${strip ? 'sequenza ' + strip.seq.join(' \u2192 ') + ', ' + strip.giri + (strip.giri === 1 ? ' giro' : ' giri') : esc(e.serie) + ' x ' + esc(e.ripetizioni)}<br><small>${esc(e.note || '')}</small> <button class="sec" data-sex="${esc(sex || 'maschile')}" data-ex='${esc(JSON.stringify(demoEx(e)))}' onclick="openDemo(this)">Dimostrazione</button></p>`; };
        const stripDet = g3 => g3.stripping ? stripFraseHtml(g3, true) : (pirSeq(g3) ? '<p style="margin:2px 0 6px 12px"><small><strong>🔺 Piramidale su ' + esc(g3.nome) + ':</strong> ' + pirSeq(g3).join(' \u2192 ') + ' ripetizioni, a ogni serie aumenta il carico; pausa solo a fine giro.</small></p>' : '');
        h += '<div style="border:2px solid #16a34a;border-radius:10px;padding:10px;margin:10px 0;background:#f2faf3"><p style="margin:0 0 6px"><strong>SUPERSERIE</strong> — esegui questi esercizi uno dopo l’altro, <strong>senza pausa tra un esercizio e l’altro</strong> e senza tempi di recupero in mezzo.</p>' + run.map(g3 => rowSup(g3) + stripDet(g3)).join('') + '<p style="margin:6px 0 0;padding-top:8px;border-top:1px dashed #16a34a"><strong>⏸ Pausa: ' + esc(pausaSuperserie(run)) + '</strong> — solo dopo aver completato tutti gli esercizi della superserie, poi ripeti il giro.</p></div>';
      } else { h += rowHtml(e2); i2++; }
    }
    h += '</div>';
  });
  return h + (senzaDialog ? '' : demoDialog());
}


/* ---------- Codice cliente facile da condividere ----------
   Link personale: SITE_URL + '/?codice=XXXX-XXXX' precompila il codice invito.
   Sicurezza: il link contiene lo stesso codice segreto che il trainer darebbe a
   voce; chi ha il link puo' entrare come quel cliente finche' il codice non
   viene rigenerato (rigenerarlo invalida vecchi link, messaggi e QR).
   Va quindi condiviso in privato col cliente, come il codice stesso. */
const SITE_URL = 'https://schede-palestra-trainer-clienti.onrender.com';
function linkCliente(c) { return SITE_URL + '/?codice=' + encodeURIComponent(c.codice); }
function messaggioCliente(c) {
  const nome = String(c.nome || '').trim();
  return 'Ciao' + (nome ? ' ' + nome : '') + '! 💪\n'
    + 'Questa è la tua area personale con scheda di allenamento e piano alimentare sempre aggiornati:\n'
    + linkCliente(c) + '\n'
    + 'Il tuo codice invito è: ' + c.codice + '\n'
    + 'Tocca il link: trovi il codice già inserito, premi «Entra» e sei dentro.\n'
    + 'Vuoi l\'app sul telefono? Android: apri il link con Chrome e tocca «Installa l\'app». iPhone: Safari → Condividi → Aggiungi alla schermata Home.\n'
    + 'Se hai problemi a entrare, scrivimi pure!\n'
    + '— Ergys';
}
function linkWhatsApp(c) { return 'https://wa.me/?text=' + encodeURIComponent(messaggioCliente(c)).replace(/'/g, '%27'); }
function codiceDaUrl(v) { return String(v == null ? '' : v).trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20); }

/* QR code generato in locale (nessuna libreria esterna, nessun servizio
   terzo: il codice cliente non esce dal server). Modo byte, correzione
   errori M, versioni 1-6 (fino a 106 byte: il link personale e' ~66). */
const QR_M = [null,
  { totale: 26, ec: 10, blocchi: 1, allinea: [], resto: 0 },
  { totale: 44, ec: 16, blocchi: 1, allinea: [6, 18], resto: 7 },
  { totale: 70, ec: 26, blocchi: 1, allinea: [6, 22], resto: 7 },
  { totale: 100, ec: 18, blocchi: 2, allinea: [6, 26], resto: 7 },
  { totale: 134, ec: 24, blocchi: 2, allinea: [6, 30], resto: 7 },
  { totale: 172, ec: 16, blocchi: 4, allinea: [6, 34], resto: 7 }];
const QR_EXP = [], QR_LOG = new Array(256).fill(0);
(function () { let x = 1; for (let i = 0; i < 255; i++) { QR_EXP[i] = x; QR_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) QR_EXP[i] = QR_EXP[i - 255]; })();
function qrMul(a, b) { return (a && b) ? QR_EXP[QR_LOG[a] + QR_LOG[b]] : 0; }
function qrEcDati(dati, ecLen) {
  let gen = [1];
  for (let i = 0; i < ecLen; i++) { const ng = new Array(gen.length + 1).fill(0); for (let j = 0; j < gen.length; j++) { ng[j] ^= qrMul(gen[j], QR_EXP[i]); ng[j + 1] ^= gen[j]; } gen = ng; }
  const resto = new Array(ecLen).fill(0);
  dati.forEach(b => { const fattore = b ^ resto.shift(); resto.push(0); for (let i = 0; i < ecLen; i++) resto[i] ^= qrMul(gen[ecLen - 1 - i], fattore); });
  return resto;
}
function qrCodewords(testo) {
  const bytes = Array.from(Buffer.from(String(testo), 'utf8'));
  for (let v = 1; v <= 6; v++) {
    const spec = QR_M[v];
    const datiLen = spec.totale - spec.ec * spec.blocchi;
    if (bytes.length + 2 > datiLen) continue;
    const bits = [];
    const push = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    push(0x4, 4); push(bytes.length, 8); bytes.forEach(b => push(b, 8));
    push(0, Math.min(4, datiLen * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const dati = [];
    for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; dati.push(b); }
    for (let pad = 0xec; dati.length < datiLen; pad ^= 0xec ^ 0x11) dati.push(pad);
    const perBlocco = datiLen / spec.blocchi;
    const blocchiDati = [], blocchiEc = [];
    for (let i = 0; i < spec.blocchi; i++) { const blocco = dati.slice(i * perBlocco, (i + 1) * perBlocco); blocchiDati.push(blocco); blocchiEc.push(qrEcDati(blocco, spec.ec)); }
    const out = [];
    for (let i = 0; i < perBlocco; i++) blocchiDati.forEach(b => out.push(b[i]));
    for (let i = 0; i < spec.ec; i++) blocchiEc.forEach(b => out.push(b[i]));
    return { versione: v, codewords: out, resto: spec.resto };
  }
  return null;
}
function qrMatrice(testo) {
  const q = qrCodewords(testo);
  if (!q) return null;
  const spec = QR_M[q.versione];
  const size = q.versione * 4 + 17;
  const bitDati = [];
  q.codewords.forEach(b => { for (let i = 7; i >= 0; i--) bitDati.push((b >>> i) & 1); });
  for (let i = 0; i < q.resto; i++) bitDati.push(0);
  const maschera = (m, x, y) => {
    switch (m) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5: return (x * y) % 2 + (x * y) % 3 === 0;
      case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
      default: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
    }
  };
  function costruisci(m) {
    const mod = Array.from({ length: size }, () => new Array(size).fill(false));
    const funz = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, scuro) => { if (x >= 0 && x < size && y >= 0 && y < size) { mod[y][x] = !!scuro; funz[y][x] = true; } };
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(([cx, cy]) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    });
    const pos = spec.allinea;
    pos.forEach((cy, iy) => pos.forEach((cx, ix) => {
      if ((ix === 0 && iy === 0) || (ix === 0 && iy === pos.length - 1) || (ix === pos.length - 1 && iy === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    const formatBits = () => {
      const datiFmt = m; // livello M = 00, quindi dati = 00 + maschera
      let rem = datiFmt;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      return ((datiFmt << 10) | rem) ^ 0x5412;
    };
    const disegnaFormato = () => {
      const bits = formatBits();
      const bit = i => ((bits >>> i) & 1) !== 0;
      for (let i = 0; i <= 5; i++) set(8, i, bit(i));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
      set(8, size - 8, true);
    };
    disegnaFormato(); // riserva le celle formato prima dei dati
    let bi = 0;
    for (let destra = size - 1; destra >= 1; destra -= 2) {
      if (destra === 6) destra = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = destra - j;
          const su = ((destra + 1) & 2) === 0;
          const y = su ? size - 1 - vert : vert;
          if (!funz[y][x]) {
            let scuro = bi < bitDati.length ? bitDati[bi++] === 1 : false;
            if (maschera(m, x, y)) scuro = !scuro;
            mod[y][x] = scuro;
          }
        }
      }
    }
    disegnaFormato();
    return mod;
  }
  let migliore = null, migliorPunteggio = Infinity;
  for (let m = 0; m < 8; m++) {
    const mod = costruisci(m);
    let scuri = 0, adiacenti = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (mod[y][x]) scuri++;
      if (x + 1 < size && mod[y][x] === mod[y][x + 1]) adiacenti++;
      if (y + 1 < size && mod[y][x] === mod[y + 1][x]) adiacenti++;
    }
    const punteggio = adiacenti + Math.abs(scuri * 20 - size * size * 10);
    if (punteggio < migliorPunteggio) { migliorPunteggio = punteggio; migliore = mod; }
  }
  return migliore;
}
function qrSvg(testo, px) {
  const mod = qrMatrice(testo);
  if (!mod) return '';
  const size = mod.length, bordo = 4, tot = size + bordo * 2;
  let d = '';
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!mod[y][x]) { x++; continue; }
      let fine = x;
      while (fine < size && mod[y][fine]) fine++;
      d += 'M' + (x + bordo) + ' ' + (y + bordo) + 'h' + (fine - x) + 'v1h-' + (fine - x) + 'z';
      x = fine;
    }
  }
  const dim = px || 190;
  return '<svg width="' + dim + '" height="' + dim + '" viewBox="0 0 ' + tot + ' ' + tot + '" role="img" aria-label="QR code per entrare nella tua area cliente" style="background:#fff;border:1px solid #cfe0cf;border-radius:10px;max-width:100%;height:auto"><rect width="' + tot + '" height="' + tot + '" fill="#fff"/><path d="' + d + '" fill="#0b3d2a"/></svg>';
}
const CONDIVIDI_JS = [
  "(function () {",
  "  var feedback = document.getElementById('codiceFeedback');",
  "  var timer = null;",
  "  function mostra(testo) {",
  "    if (!feedback) return;",
  "    feedback.textContent = testo;",
  "    if (timer) clearTimeout(timer);",
  "    timer = setTimeout(function () { feedback.textContent = ''; }, 3000);",
  "  }",
  "  function copia(testo, ok) {",
  "    function fatto() { mostra(ok); }",
  "    function fallback() {",
  "      var ta = document.createElement('textarea');",
  "      ta.value = testo; ta.setAttribute('readonly', '');",
  "      ta.style.position = 'fixed'; ta.style.opacity = '0';",
  "      document.body.appendChild(ta); ta.select();",
  "      try { document.execCommand('copy'); fatto(); } catch (e) { mostra('Copia non riuscita: seleziona il testo a mano.'); }",
  "      document.body.removeChild(ta);",
  "    }",
  "    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(testo).then(fatto, fallback);",
  "    else fallback();",
  "  }",
  "  var btnCodice = document.getElementById('copiaCodice');",
  "  if (btnCodice) btnCodice.addEventListener('click', function () { copia(btnCodice.getAttribute('data-codice') || '', '✅ Copiato!'); });",
  "  var btnMsg = document.getElementById('copiaMessaggio');",
  "  var areaMsg = document.getElementById('messaggioCliente');",
  "  if (btnMsg && areaMsg) btnMsg.addEventListener('click', function () { copia(areaMsg.value, '✅ Messaggio copiato!'); });",
  "  var btnShare = document.getElementById('condividiCodice');",
  "  if (btnShare && areaMsg) {",
  "    if (navigator.share) btnShare.style.display = '';",
  "    btnShare.addEventListener('click', function () {",
  "      if (navigator.share) navigator.share({ title: 'La tua area cliente', text: areaMsg.value }).catch(function () {});",
  "      else copia(areaMsg.value, '✅ Messaggio copiato!');",
  "    });",
  "  }",
  "})();"
].join('\n');
function codiceCondivisioneHtml(c) {
  const msg = messaggioCliente(c);
  const btn = 'display:flex;align-items:center;justify-content:center;text-align:center;padding:15px 10px;font-size:1.05em;min-height:56px;margin:0';
  return '<div style="margin-top:12px;border:2px solid #16a34a;border-radius:12px;padding:14px;background:#f2fbf5">'
    + '<p style="margin:0;color:#3c5546;font-size:.92em">🔑 Codice invito da dare al cliente</p>'
    + '<p style="margin:4px 0 12px"><code style="font-size:1.9em;font-weight:800;letter-spacing:2px;color:#0b3d2a">' + esc(c.codice) + '</code></p>'
    + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px">'
    + '<a class="btn" href="' + esc(linkWhatsApp(c)) + '" target="_blank" rel="noopener" style="' + btn + ';background:#128c4b">💬 Invia su WhatsApp</a>'
    + '<button type="button" id="copiaCodice" data-codice="' + esc(c.codice) + '" style="' + btn + '">📋 Copia codice</button>'
    + '<button type="button" class="sec" id="copiaMessaggio" style="' + btn + '">💬 Copia messaggio per il cliente</button>'
    + '<button type="button" class="sec" id="condividiCodice" style="' + btn + ';display:none">📲 Condividi…</button>'
    + '</div>'
    + '<p id="codiceFeedback" aria-live="polite" style="margin:10px 0 0;min-height:1.3em;font-weight:800;color:#0e7a3d"></p>'
    + '<p style="margin:2px 0 0;font-size:.9em;color:#3c5546">WhatsApp e messaggio contengono già il link col codice inserito: il cliente tocca il link e preme «Entra». Condividi il link solo col cliente: chi lo ha può entrare nella sua area (rigenerando il codice, i vecchi link smettono di funzionare).</p>'
    + '<details style="margin-top:8px"><summary>📱 QR code da far scansionare</summary>'
    + '<div style="text-align:center;padding:10px 0">' + qrSvg(linkCliente(c), 200)
    + '<p style="margin:8px 0 0;color:#3c5546;font-size:.92em">Il cliente inquadra il QR con la fotocamera: si apre la sua area col codice già inserito.</p>'
    + '<p style="margin:10px 0 0"><a class="btn sec" href="/trainer/clienti/' + c.id + '/qr-codice" target="_blank">🖨 QR stampabile</a></p></div></details>'
    + '<details style="margin-top:4px"><summary>💬 Anteprima messaggio per il cliente</summary>'
    + '<textarea id="messaggioCliente" readonly rows="9" style="margin-top:8px">' + esc(msg) + '</textarea></details>'
    + '</div><script>' + CONDIVIDI_JS + '</script>';
}
function qrCodicePage(c) {
  return layout('QR codice cliente', '<div class="card" style="text-align:center">'
    + '<h2 style="margin:0 0 4px">🏋️ Ergys Mjeda Trainer&amp;Clienti</h2>'
    + '<p style="margin:0 0 12px;color:#3c5546">Area personale di <strong>' + esc(c.nome) + ' ' + esc(c.cognome) + '</strong></p>'
    + qrSvg(linkCliente(c), 300)
    + '<p style="margin:14px 0 4px;font-size:1.05em">Inquadra il QR con la fotocamera del telefono:<br>si apre la tua area col codice già inserito, premi «Entra».</p>'
    + '<p style="margin:10px 0 0">Codice invito: <code style="font-size:1.5em;font-weight:800;letter-spacing:2px;color:#0b3d2a">' + esc(c.codice) + '</code></p>'
    + '<p style="margin:6px 0 0;color:#3c5546;font-size:.92em">' + esc(linkCliente(c)) + '</p>'
    + '<p class="no-print" style="margin:16px 0 0"><button onclick="window.print()" style="padding:14px 22px;font-size:1.05em">🖨 Stampa</button></p>'
    + '<style>@media print{.no-print,header{display:none}}</style></div>', 'Trainer');
}

/* ---------- Pagine ---------- */
function homePage(codiceInvito) {
  return layout('Benvenuto', `<div style="position:relative;border-radius:14px;overflow:hidden;margin-bottom:14px;background:#04150c">
    <img src="${FOTO_HERO_UOMO}" alt="Atleta che si allena duramente con il bilanciere" style="width:100%;height:340px;object-fit:cover;object-position:right center;display:block;opacity:.92">
    <div style="position:absolute;inset:0;background:linear-gradient(90deg,rgba(3,20,12,.9) 25%,rgba(3,20,12,.35) 65%,rgba(3,20,12,0) 100%)"></div>
    <div style="position:absolute;left:0;bottom:0;padding:20px;color:#fff;max-width:85%">
      <p style="margin:0 0 4px;color:#4ade80;font-weight:800;letter-spacing:2px;font-size:.8em">PERSONAL TRAINER</p>
      <h1 style="margin:0 0 6px;font-size:1.9em;line-height:1.1;text-transform:uppercase">Ergys Mjeda<br>Trainer&amp;Clienti</h1>
      <p style="margin:0 0 4px;font-weight:800;font-size:1.1em;color:#bbf7d0">Allenati duro. Schede su misura, risultati veri.</p>
      <p style="margin:0;font-size:.92em;color:#e7f5ec">Forza \u00b7 Massa \u00b7 Definizione \u2014 per lui e per lei</p>
    </div></div>
  <div class="card"><h2 style="margin-top:0">Entra nella tua area</h2>
  ${codiceInvito ? `<p style="margin:0 0 10px;color:#0b3d2a"><strong>🔑 Il tuo codice invito è già inserito:</strong> premi «Entra» per aprire la tua area con scheda e piano alimentare.</p>
  <form method="post" action="/cliente"><label>Il tuo codice invito<input name="codice" required value="${esc(codiceInvito)}" autocomplete="off" style="font-size:1.25em;font-weight:800;letter-spacing:2px;text-transform:uppercase;text-align:center"></label><button id="entraCliente" autofocus style="display:block;width:100%;text-align:center;padding:16px;font-size:1.15em">Entra</button></form>
  <p style="margin:14px 0 0"><a class="btn sec" href="/login" style="display:block;text-align:center;padding:13px;margin:0">🏋️ Entra come trainer</a></p>` : `<p style="margin:0"><a class="btn" href="/login" style="display:block;text-align:center;padding:15px;font-size:1.08em;margin:0 0 10px">🏋️ Entra come trainer</a></p>
  <p style="margin:0"><a class="btn sec" href="/cliente" style="display:block;text-align:center;padding:15px;font-size:1.08em;margin:0">🔑 Entra con il tuo codice invito</a></p>
  <p style="margin:10px 0 0;font-size:.88em;color:#3c5546">Sei un cliente seguito dal trainer? Usa il codice invito personale che ti ha dato Ergys.</p>`}</div>
  ${INSTALL_HTML}
  <div style="position:relative;border-radius:14px;overflow:hidden;margin-bottom:14px;background:#04150c">
    <img src="${FOTO_HERO_DONNA}" alt="Atleta che si allena duramente con le battle rope" style="width:100%;height:260px;object-fit:cover;object-position:left center;display:block;opacity:.92">
    <div style="position:absolute;inset:0;background:linear-gradient(270deg,rgba(3,20,12,.88) 20%,rgba(3,20,12,.3) 60%,rgba(3,20,12,0) 100%)"></div>
    <div style="position:absolute;right:0;bottom:0;padding:18px;color:#fff;text-align:right;max-width:80%">
      <p style="margin:0;font-weight:800;font-size:1.25em;text-transform:uppercase">Niente scuse.<br>Solo risultati.</p>
      <p style="margin:4px 0 0;font-size:.92em;color:#bbf7d0">Per lei \u2014 forza, tono, definizione</p>
    </div></div>
  <div style="position:relative;border-radius:14px;overflow:hidden;margin-bottom:14px;background:#04150c">
    <img src="${FOTO_ALIMENTAZIONE}" alt="Piatto fitness con pollo grigliato, riso, verdure e avocado" style="width:100%;height:280px;object-fit:cover;object-position:right center;display:block;opacity:.95">
    <div style="position:absolute;inset:0;background:linear-gradient(90deg,rgba(3,20,12,.92) 25%,rgba(3,20,12,.4) 65%,rgba(3,20,12,0) 100%)"></div>
    <div style="position:absolute;left:0;bottom:0;padding:18px;color:#fff;max-width:85%">
      <p style="margin:0 0 4px;color:#4ade80;font-weight:800;letter-spacing:2px;font-size:.8em">ALIMENTAZIONE</p>
      <p style="margin:0;font-weight:800;font-size:1.35em;line-height:1.15;text-transform:uppercase">🍽️ Anche l'alimentazione,<br>su misura per te</p>
    </div></div>
  <div class="card"><h2 style="margin-top:0">Scheda alimentare personalizzata</h2>
  <p style="margin:6px 0">Allenamento e tavola insieme: il tuo trainer ti prepara un <strong>piano alimentare personalizzato</strong> in base al tuo obiettivo e al tuo fabbisogno, con <strong>calorie e proteine calcolate</strong> e pasti semplici da seguire ogni giorno.</p>
  <p style="margin:6px 0">\u2705 <strong>Pasti chiari giorno per giorno</strong>: colazione, pranzo, cena e spuntino, con quantità in grammi</p>
  <p style="margin:6px 0">\u2705 <strong>Su misura per te</strong>: massa, definizione o mantenimento, secondo il tuo obiettivo</p>
  <p style="margin:6px 0">\u2705 <strong>Tutto in un'unica area cliente</strong>: scheda di allenamento e piano alimentare insieme, sempre sul telefono</p>
  <img src="${FOTO_ALIMENTAZIONE_2}" alt="Preparazione settimanale di pasti sani e bilanciati" style="width:100%;height:220px;object-fit:cover;border-radius:10px;display:block;margin-top:12px"></div>
  <div class="card"><h2 style="margin-top:0">Il tuo allenamento, seguito passo passo</h2>
  <p style="margin:6px 0">\u2705 <strong>Schede personalizzate</strong> sul tuo obiettivo: forza, massa, definizione o mix</p>
  <p style="margin:6px 0">\u2705 <strong>930 esercizi</strong> con dimostrazione fotografica dell\u2019esecuzione corretta</p>
  <p style="margin:6px 0">\u2705 <strong>Superserie e stripping</strong> guidati, con carichi calcolati per te</p>
  <p style="margin:6px 0">\u2705 <strong>Piano alimentare personalizzato</strong> con calorie e proteine su misura</p>
  <p style="margin:6px 0">\u2705 <strong>Contatto diretto</strong> con il tuo trainer, misure e progressi sempre sotto controllo</p>
  <p style="margin:12px 0 0"><a href="/privacy">Informativa privacy (bozza)</a></p></div><script>${INSTALL_JS}</script>`, '');
}
function trainerLogin(msg) {
  return layout('Login trainer', `<div class="card"><h2>Accesso trainer</h2>${msg ? `<p class="err">${esc(msg)}</p>` : ''}
  <form method="post" action="/login"><label>Password trainer<input type="password" name="password" required></label><button>Entra</button></form></div>`, '');
}
function clientLogin(msg, codiceInvito) {
  return layout('Accesso cliente', `<div class="card"><h2>Accesso cliente</h2>${msg ? `<p class="err">${esc(msg)}</p>` : ''}
  ${codiceInvito && !msg ? '<p style="color:#0b3d2a"><strong>🔑 Codice già inserito:</strong> premi «Entra».</p>' : ''}
  <form method="post" action="/cliente"><label>Il tuo codice invito<input name="codice" required placeholder="Es. ABCD-2345" value="${esc(codiceInvito || '')}" autocomplete="off" style="font-size:1.25em;font-weight:800;letter-spacing:2px;text-transform:uppercase;text-align:center"></label><button id="entraCliente" ${codiceInvito ? 'autofocus' : ''} style="display:block;width:100%;text-align:center;padding:16px;font-size:1.15em">Entra</button></form></div>`, '');
}
const PRIVACY = `<div class="card"><h2>Informativa privacy — BOZZA da far verificare</h2>
<p><em>Testo di bozza: prima dell'uso con clienti veri va fatto verificare da un professionista/consulente privacy.</em></p>
<h3>Dati trattati</h3><p>Nome, cognome, età, sesso, esperienza di allenamento, obiettivi, attrezzatura, eventuali limitazioni dichiarate, schede assegnate, registro degli allenamenti (carichi e note), misure (peso, massa grassa) e messaggi scambiati con il trainer.</p>
<h3>Finalità</h3><p>Creazione e assegnazione di schede di allenamento personalizzate e monitoraggio dei progressi da parte del trainer che segue il cliente.</p>
<h3>Conservazione</h3><p>I dati sono conservati sul server del servizio per il tempo necessario al rapporto di allenamento e cancellati su richiesta del cliente o alla chiusura del suo profilo.</p>
<h3>Diritti</h3><p>Il cliente può chiedere in qualsiasi momento accesso, rettifica, cancellazione e limitazione dei propri dati, scrivendo al trainer titolare del trattamento.</p>
<h3>Base e titolare</h3><p>Titolare del trattamento è il trainer che fornisce il servizio. I dati non sono ceduti a terzi né usati per profilazione pubblicitaria o tracciamento.</p></div>`;

function clientForm(c, action) {
  c = c || {};
  const v = (k, d) => esc(c[k] != null ? c[k] : (d != null ? d : ''));
  let ob = c.obiettivo || '';
  if (!ob) { const f=+c.forza>0, m=+c.ipertrofia>0, d=+c.definizione>0; ob = f&&m&&d ? 'tutti' : f&&m ? 'forza-massa' : f&&d ? 'forza-definizione' : m&&d ? 'massa-definizione' : f ? 'forza' : d ? 'definizione' : 'massa'; }
  const chk = k => ob === k ? 'checked' : '';
  return `<form method="post" action="${action}">
  <div class="row"><div><label>Nome<input name="nome" required value="${v('nome')}"></label></div><div><label>Cognome<input name="cognome" required value="${v('cognome')}"></label></div></div>
  <div class="row"><div><label>Età<input name="eta" type="number" min="10" max="100" value="${v('eta')}"></label></div>
  <div><span style="font-size:.9em;color:#3c5546">Sesso — la scheda e le dimostrazioni si adattano</span><div class="row"><label class="sexcard"><img src="${FOTO_UOMO}" alt="Uomo"><input type="radio" name="sesso" value="maschile" ${c.sesso !== 'femminile' ? 'checked' : ''}>Maschile</label><label class="sexcard"><img src="${FOTO_DONNA}" alt="Donna"><input type="radio" name="sesso" value="femminile" ${c.sesso === 'femminile' ? 'checked' : ''}>Femminile</label></div></div></div>
  <label>Esperienza<select name="esperienza"><option value="neofita" ${c.esperienza === 'neofita' ? 'selected' : ''}>Neofita (ha appena iniziato)</option><option value="intermedio" ${c.esperienza === 'intermedio' ? 'selected' : ''}>Si allena da circa 1 anno</option><option value="2-4anni" ${c.esperienza === '2-4anni' ? 'selected' : ''}>Si allena da 2-4 anni</option><option value="avanzato" ${c.esperienza === 'avanzato' ? 'selected' : ''}>Si allena da 5 anni o più</option></select></label>
  <p style="font-size:.9em;color:#3c5546;margin:2px 0 6px">Obiettivo — tocca una casella: la scheda si genera su questa scelta</p>
  <div class="row">
  <label class="goalcard"><input type="radio" name="obiettivo" value="forza" ${chk('forza')}>Forza</label>
  <label class="goalcard"><input type="radio" name="obiettivo" value="massa" ${chk('massa')}>Massa</label>
  <label class="goalcard"><input type="radio" name="obiettivo" value="definizione" ${chk('definizione')}>Definizione</label>
  <label class="goalcard"><input type="radio" name="obiettivo" value="forza-massa" ${chk('forza-massa')}>Forza + Massa</label>
  <label class="goalcard"><input type="radio" name="obiettivo" value="forza-definizione" ${chk('forza-definizione')}>Forza + Definizione</label>
  <label class="goalcard"><input type="radio" name="obiettivo" value="massa-definizione" ${chk('massa-definizione')}>Massa + Definizione</label>
  <label class="goalcard"><input type="radio" name="obiettivo" value="tutti" ${chk('tutti')}>Misto completo — Forza + Massa + Definizione</label>
  </div>
  <div class="row"><div><label>Giorni a settimana<input name="giorni" type="number" min="1" max="6" value="${v('giorni', 3)}"></label></div>
  <div><label>Durata sessione (min)<input name="durata" type="number" min="20" max="180" value="${v('durata', 60)}"></label></div>
  <div><label>Attrezzatura<select name="attrezzatura"><option value="completa" ${c.attrezzatura === 'completa' ? 'selected' : ''}>Palestra completa</option><option value="bilanciere-manubri" ${c.attrezzatura === 'bilanciere-manubri' ? 'selected' : ''}>Bilanciere e manubri</option><option value="casa" ${c.attrezzatura === 'casa' ? 'selected' : ''}>Casa / corpo libero</option></select></label></div></div>
  <label>Focus (es. glutei, petto, schiena)<input name="focus" value="${v('focus')}"></label>
  <label>Limitazioni (es. ginocchio, schiena)<input name="limitazioni" value="${v('limitazioni')}"></label>
  <button>Salva cliente</button></form>`;
}
const OBIETTIVI = { forza: [100,0,0], massa: [0,100,0], definizione: [0,0,100], 'forza-massa': [50,50,0], 'forza-definizione': [50,0,50], 'massa-definizione': [0,50,50], tutti: [34,33,33] };
function readClientForm(b) {
  return { nome: b.nome || '', cognome: b.cognome || '', eta: b.eta || '', sesso: b.sesso === 'femminile' ? 'femminile' : 'maschile',
    massaAttuale: b.massaAttuale || '', massaObiettivo: b.massaObiettivo || '', esperienza: b.esperienza || 'neofita',
    obiettivo: OBIETTIVI[b.obiettivo] ? b.obiettivo : 'massa',
    forza: String((OBIETTIVI[b.obiettivo] || OBIETTIVI.massa)[0]), ipertrofia: String((OBIETTIVI[b.obiettivo] || OBIETTIVI.massa)[1]), definizione: String((OBIETTIVI[b.obiettivo] || OBIETTIVI.massa)[2]),
    giorni: b.giorni || '3', durata: b.durata || '60', attrezzatura: b.attrezzatura || 'completa', focus: b.focus || '', limitazioni: b.limitazioni || '' };
}
function trainerHome() {
  const unread = db.messages.filter(m => m.da === 'cliente' && !m.letto).length;
  const primoNonLetto = db.clients.find(c => nonLettiDa(c.id, 'cliente') > 0);
  const bellHref = primoNonLetto ? '/trainer/clienti/' + primoNonLetto.id + '#messaggi' : '#clienti';
  const obLabel = { forza: 'Forza', massa: 'Massa', definizione: 'Definizione', 'forza-massa': 'Forza + Massa', 'forza-definizione': 'Forza + Definizione', 'massa-definizione': 'Massa + Definizione', tutti: 'Misto completo' };
  const rows = db.clients.map(c => `<div class="clientrow"><div class="info"><strong>${esc(c.nome)} ${esc(c.cognome)}</strong><br><span class="chip">${esc(obLabel[c.obiettivo] || c.obiettivo || '')}</span><span class="chip">Codice ${esc(c.codice)}</span><span class="chip">${db.plans[c.id] ? '🏋️ Scheda assegnata' : '⚠️ Scheda da creare'}</span>${db.mealPlans[c.id] ? '<span class="chip">🍽️ Piano alimentare</span>' : ''}${nonLettiDa(c.id, 'cliente') ? `<a class="msgnuovo" href="/trainer/clienti/${c.id}#messaggi">🔔 ${nonLettiDa(c.id, 'cliente')} nuovi messaggi</a>` : ''}</div><a class="btn sec" href="${esc(linkWhatsApp(c))}" target="_blank" rel="noopener" title="Invia codice e link su WhatsApp" style="background:#128c4b;color:#fff">💬 WhatsApp</a><a class="btn" href="/trainer/clienti/${c.id}">Apri</a></div>`).join('');
  return layout('Pannello trainer', `<details class="card" ${db.clients.length ? '' : 'open'}><summary>➕ Nuovo cliente — inizia da qui</summary>
  <p style="margin:8px 0;color:#3c5546"><strong>1.</strong> Crea il cliente &nbsp;→&nbsp; <strong>2.</strong> Genera la scheda &nbsp;→&nbsp; <strong>3.</strong> Dagli il codice invito</p>
  ${clientForm(null, '/trainer/clienti')}</details>
  <div class="card" id="clienti"><h2 style="margin-top:0">I tuoi clienti ${unread ? `<span class="badge">${unread} messaggi da leggere</span>` : ''}</h2>
  ${db.clients.length ? rows : '<p>Nessun cliente ancora: creane uno qui sopra, ci vuole un minuto.</p>'}</div>
  <div class="card"><div class="clientrow" style="border:0;padding:0"><div class="info"><strong>📚 Libreria esercizi</strong><br><span style="color:#3c5546">${EX.length} esercizi con dimostrazione fotografica, divisi per muscolo</span></div><a class="btn sec" href="/trainer/esercizi">Apri</a></div></div>`, 'Trainer', campanellaHtml(unread, bellHref));
}
const MUSCLE_ORDER = ['Pettorali', 'Dorsali', 'Schiena', 'Deltoidi', 'Trapezio', 'Bicipiti', 'Tricipiti', 'Avambracci', 'Quadricipiti', 'Femorali', 'Glutei', 'Adduttori', 'Abduttori', 'Polpacci', 'Addome', 'Lombari', 'Collo', 'Cardio'];
const MUSCLE_SYN = { Pettorali: 'petto pettorale', Dorsali: 'dorsale gran dorsale lat schiena dorso', Schiena: 'dorsali dorso schiena', Deltoidi: 'spalle spalla deltoide', Trapezio: 'trapezi spalle', Bicipiti: 'bicipite braccia braccio', Tricipiti: 'tricipite braccia braccio', Avambracci: 'avambraccio braccia braccio', Quadricipiti: 'quadricipite gambe gamba cosce coscia', Femorali: 'femorale posteriori gambe gamba cosce coscia', Glutei: 'gluteo sedere gambe gamba', Adduttori: 'adduttore interno coscia gambe', Abduttori: 'abduttore gambe gamba', Polpacci: 'polpaccio gambe gamba', Addome: 'addominali addominale core', Lombari: 'lombare schiena dorso', Collo: 'cervicale', Cardio: 'cardio fiato' };
function muscoloPrincipale(e) {
  if (e.g === 'cardio') return 'Cardio';
  let p = String(e.m || '').split(',')[0].split(' e ')[0].trim();
  if (p === 'Deltoidi laterali') p = 'Deltoidi';
  if (p === 'Gambe' || p === 'Tutto il corpo') p = 'Cardio';
  return MUSCLE_ORDER.includes(p) ? p : (p || 'Altro');
}
function muscoloSyn(m) { return MUSCLE_SYN[m] || ''; }
function planEditor(p, c) {
  if (!p || !p.giorni) return '';
  const byName = {}; EX.forEach(e => { byName[e.n.toLowerCase()] = e; });
  const groups = { gambe: 'Gambe', spinta: 'Spinta', trazione: 'Trazione', core: 'Core e addome', cardio: 'Cardio' };
  const optTag = e => '<option value="' + esc(e.n) + '">' + esc(e.n) + '</option>';
  const addOptions = Object.keys(groups).map(g => '<optgroup label="' + groups[g] + ' — Multiarticolari">' + EX.filter(e => e.g === g && e.tipo !== 'mono').map(optTag).join('') + '</optgroup><optgroup label="' + groups[g] + ' — Monoarticolari">' + EX.filter(e => e.g === g && e.tipo === 'mono').map(optTag).join('') + '</optgroup>').join('');
  const synFor = m => { const t = (m || '').toLowerCase(); let x = ''; if (t.includes('deltoidi') || t.includes('trapezio')) x += ' spalle spalla'; if (t.includes('pettorali')) x += ' petto'; if (t.includes('dorsali') || t.includes('schiena') || t.includes('lombari') || t.includes('trapezio')) x += ' schiena dorso'; if (t.includes('bicipiti') || t.includes('tricipiti') || t.includes('avambracci')) x += ' braccia braccio'; if (t.includes('quadricipiti') || t.includes('femorali') || t.includes('glutei') || t.includes('polpacci') || t.includes('adduttori') || t.includes('abduttori')) x += ' gambe gamba cosce coscia'; if (t.includes('quadricipiti')) x += ' coscia anteriore'; if (t.includes('femorali')) x += ' posteriori'; if (t.includes('addome')) x += ' addominali addominale core'; if (t.includes('glutei')) x += ' sedere'; return x; };
  const itemTag = (e, chk) => '<label class="pickitem" data-nome="' + esc(e.n.toLowerCase()) + '" data-name="' + esc((e.n + ' ' + (e.alt || '') + ' ' + e.m + synFor(e.m) + (e.g === 'cardio' ? ' cardio' : '')).toLowerCase()) + '"><input type="radio" name="nuovo" value="' + esc(e.n) + '"' + (chk ? ' checked' : '') + '> ' + esc(e.n) + ' <span style="color:#3c5546;font-size:.85em">— ' + esc(e.m) + ' \u00b7 ' + (e.tipo === 'mono' ? 'Mono' : 'Multi') + '</span></label>';
  let firstItem = true;
  const addPicker = MUSCLE_ORDER.map((musc, oi) => { const list = EX.filter(e => muscoloPrincipale(e) === musc).sort((a, b) => (a.tipo === 'mono') - (b.tipo === 'mono') || a.n.localeCompare(b.n, 'it')); if (!list.length) return ''; return '<div class="pickgroup" data-ord="' + oi + '" data-mname="' + musc.toLowerCase() + '" data-muscle="' + esc((musc + ' ' + muscoloSyn(musc)).toLowerCase()) + '"><p style="margin:10px 4px 4px;font-weight:700;color:#0b3d2a">' + musc + ' (' + list.length + ')</p>' + list.map(e => { const tag = itemTag(e, firstItem); firstItem = false; return tag; }).join('') + '</div>'; }).join('');
  const repPickerBase = MUSCLE_ORDER.map((musc, oi) => { const list = EX.filter(e => muscoloPrincipale(e) === musc).sort((a, b) => (a.tipo === 'mono') - (b.tipo === 'mono') || a.n.localeCompare(b.n, 'it')); if (!list.length) return ''; return '<div class="pickgroup" data-ord="' + oi + '" data-mname="' + musc.toLowerCase() + '" data-muscle="' + esc((musc + ' ' + muscoloSyn(musc)).toLowerCase()) + '"><p style="margin:10px 4px 4px;font-weight:700;color:#0b3d2a">' + musc + ' (' + list.length + ')</p>' + list.map(e => itemTag(e, false).replace('value="' + esc(e.n) + '">', 'value="' + esc(e.n) + '"__CHK__>')).join('') + '</div>'; }).join('');
  let h = '<script>function pirCalc(el){var f=el.closest("form");if(!f)return;var inp=f.querySelector("[name=pirSeq]");var rec=f.querySelector("[name=pirRecupero]");var out=f.querySelector(".pirprev");if(!inp||!out)return;var parts=inp.value.split(/[-/,\\s;]+/).filter(Boolean).map(function(x){return parseInt(x,10);});var ok=parts.length>=2&&parts.length<=6&&parts.every(function(n){return n>=1&&n<=100;});out.textContent=ok?(parts.length+" serie: "+parts.join(" \u2192 ")+" \u00b7 recupero "+((rec&&rec.value.trim())||"2 min")+" tra le serie"):"Scrivi da 2 a 6 numeri da 1 a 100, es. 10-8-6";}function stripCalc(el){ var f = el.closest("form"); if(!f) return; var ci = f.querySelector("[name=stripCarico]"); var ca = f.querySelector("[name=stripCalo]"); var sc = f.querySelector("[name=scalate]"); var carico = ci ? parseFloat(String(ci.value).replace(",", ".")) : NaN; var calo = ca ? (parseFloat(ca.value) || 25) : 25; var n = sc ? (parseInt(sc.value, 10) || 2) : 2; f.querySelectorAll(".striprow").forEach(function(r){ var ix = parseInt(r.getAttribute("data-i"), 10); r.style.display = ix < n ? "" : "none"; var w = r.querySelector(".stripw"); if(w){ if(!isNaN(carico)){ var v = Math.round(carico * Math.pow(1 - calo/100, ix+1) * 2) / 2; w.textContent = String(v).replace(".", ",") + " kg"; } else { w.textContent = "\u2014"; } } }); var prev = f.querySelector(".stripprev"); if(prev){ var reps=[]; for(var k=0;k<n;k++){ var ri=f.querySelector("[name=sp_reps_"+k+"]"); var rv=ri?parseInt(ri.value,10):NaN; reps.push((rv>=1&&rv<=100)?rv:null); } var base=reps.find(function(v){return v!=null;})||7; var seq=[base].concat(reps.map(function(v){return v==null?base:v;})); var gi=f.querySelector("[name=stripGiri]"); var giri=gi?parseInt(gi.value,10):NaN; if(!(giri>=1&&giri<=6))giri=1; var pa=f.querySelector("[name=stripPausa]"); var pausa=(pa&&pa.value.trim())||"90 sec"; prev.textContent=seq.join("\u2192")+" \u00b7 "+giri+(giri===1?" giro":" giri")+" \u00b7 pausa "+pausa+" tra i giri"; } }function normQ(s){return String(s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[\'\u2019`]/g,"");}function qWords(q){return normQ(q).split(/\\s+/).filter(Boolean);}function matchAll(hay,ws){var h=normQ(hay);return ws.every(function(w){return h.indexOf(w)>-1;});}function scoreName(name,ws){var n=normQ(name);var s=0;ws.forEach(function(w){var i=n.indexOf(w);if(i===0)s-=100;else if(i>0&&/[\\s\\-\\(\\/]/.test(n.charAt(i-1)))s-=50;s+=Math.min(i<0?99:i,40);});return s;}function groupScore(g,ws){if(!ws.length)return 0;var mn=normQ(g.getAttribute("data-mname")||"");var ms=normQ(g.getAttribute("data-muscle")||"");if(ws.indexOf(mn)>-1)return 0;if(ws.some(function(w){return mn.indexOf(w)===0;}))return 1;if(ws.some(function(w){return ms.indexOf(w)>-1;}))return 2;return 3;}function filterPick(inp){var list=inp.closest(".picklist");if(!list)return;var ws=qWords(inp.value);var gs=[].slice.call(list.querySelectorAll(".pickgroup"));gs.forEach(function(g){var items=[].slice.call(g.querySelectorAll(".pickitem"));var vis=0;items.forEach(function(it,ix){if(it.getAttribute("data-ord")===null)it.setAttribute("data-ord",ix);var show=!ws.length||matchAll(it.getAttribute("data-name"),ws);it.style.display=show?"":"none";if(show)vis++;});items.sort(function(a,b){var d=ws.length?scoreName(a.getAttribute("data-nome")||a.textContent,ws)-scoreName(b.getAttribute("data-nome")||b.textContent,ws):0;return d||((+a.getAttribute("data-ord"))-(+b.getAttribute("data-ord")));}).forEach(function(it){g.appendChild(it);});g.style.display=vis?"":"none";});gs.sort(function(a,b){return (groupScore(a,ws)-groupScore(b,ws))||((isNaN(+a.getAttribute("data-ord"))?99:+a.getAttribute("data-ord"))-(isNaN(+b.getAttribute("data-ord"))?99:+b.getAttribute("data-ord")));}).forEach(function(g){list.appendChild(g);});}<\/script><h4>✏️ Modifica a mano, esercizio per esercizio</h4><p style="font-size:.9em;color:#3c5546">Scegli da <strong>tutti i ' + EX.length + ' esercizi</strong> divisi per muscolo principale: cerca dentro la lista (nome o muscolo, es. «dorsali»). Puoi sostituire, togliere o aggiungere esercizi, impostare <strong>serie, ripetizioni e recupero</strong>, unire in <strong>superserie</strong> con un tocco («Unisci con quello sopra», senza pausa tra i due) e attivare lo <strong>stripping</strong> scrivendo solo il carico della prima serie. Il cliente vede subito la scheda aggiornata.</p>';
  p.giorni.forEach((d, gi) => {
    h += '<div style="border:1px solid #cfe0cf;border-radius:10px;padding:10px;margin:10px 0"><strong>' + esc(d.giorno) + ' · ' + esc(d.focus) + '</strong>'
      + '<form method="post" action="/trainer/clienti/' + c.id + '/scheda-giorno" style="margin:6px 0"><input type="hidden" name="giorno" value="' + gi + '"><label style="margin:0">Nome / focus del giorno <input name="focus" value="' + esc(d.focus) + '" style="max-width:260px;display:inline-block"></label> <button class="sec" name="azione" value="focus">Salva nome</button> <button class="sec" name="azione" value="rimuovi-giorno" onclick="return confirm(\'Togliere questo giorno dalla scheda?\')">Togli giorno</button></form>';
    d.esercizi.forEach((e, ei) => {
      const lib = byName[(e.nome || '').toLowerCase()];
      const repPicker = repPickerBase.replace('value="' + esc(e.nome) + '"__CHK__>', 'value="' + esc(e.nome) + '" checked>').split('__CHK__').join('');
      const rmm2 = String(e.ripetizioni || '').match(/(\d+)\s*[-\u2013]\s*(\d+)/);
      const rOne2 = String(e.ripetizioni || '').match(/\d+/);
      const ripMin = rmm2 ? rmm2[1] : (rOne2 ? rOne2[0] : '');
      const ripMax = rmm2 ? rmm2[2] : ripMin;
      h += '<div style="margin:8px 0;padding:8px;background:#f4faf4;border-radius:8px"><strong>' + esc(e.nome) + '</strong>' + ((e.conSopra || (e.superset && ei > 0 && d.esercizi[ei - 1].superset === e.superset)) ? ' <span style="background:#16a34a;color:#fff;padding:1px 7px;border-radius:99px;font-size:.75em">in superserie con quello sopra</span> <small style=\"color:#0b3d2a\">· senza pausa: il recupero vale solo a fine giro</small>' : '') + ' — ' + esc(e.serie) + ' x ' + esc(e.ripetizioni) + (pirSeq(e) ? ' <span style="background:#6d28d9;color:#fff;padding:1px 7px;border-radius:99px;font-size:.75em">🔺 PIRAMIDALE ' + pirSeq(e).join('-') + '</span>' : '')
        + '<form method="post" action="/trainer/clienti/' + c.id + '/scheda-esercizio" style="margin-top:6px"><input type="hidden" name="giorno" value="' + gi + '"><input type="hidden" name="idx" value="' + ei + '"><details style="margin-top:4px"><summary style="cursor:pointer;font-weight:700;color:#0b3d2a;padding:8px 0">🔁 Sostituisci esercizio</summary><div class="picklist" style="border:1px solid #a9c6a9;border-radius:10px;margin-top:4px;max-height:300px;overflow:auto;padding:0 6px 6px"><input type="search" placeholder="🔎 Cerca tra tutti gli esercizi — es. leg, pan, cavi, dorsali…" oninput="filterPick(this)" style="position:sticky;top:0;z-index:2;display:block;width:100%;margin:0;padding:10px 6px;border:none;border-bottom:1px solid #d8e6d8;border-radius:0;background:#fff;font-size:.95em;outline:none;box-sizing:border-box">' + repPicker + '</div><button class="sec" name="azione" value="sostituisci" style="margin-top:8px">Sostituisci con l\'esercizio selezionato</button></details> <button class="sec" name="azione" value="rimuovi" onclick="return confirm(\'Togliere questo esercizio dalla scheda?\')">Togli esercizio</button><br><label style="margin:6px 4px 0 0">Serie <input name="serie" type="number" min="1" max="20" value="' + esc(e.serie) + '" style="width:64px;display:inline-block"></label><label style="margin:6px 4px 0 0">Ripetizioni min <input name="ripmin" value="' + ripMin + '" style="width:64px;display:inline-block"></label><label style="margin:6px 4px 0 0">max <input name="ripmax" value="' + ripMax + '" style="width:64px;display:inline-block"></label><label style="margin:6px 4px 0 0">Recupero <input name="recupero" value="' + esc(e.recupero) + '" style="width:110px;display:inline-block"></label> <button class="sec" name="azione" value="parametri">Salva serie/rip/recupero</button><br>' + (ei > 0 ? '<button class="sec" name="azione" value="' + ((e.conSopra || (e.superset && ei > 0 && d.esercizi[ei - 1].superset === e.superset)) ? 'separa' : 'unisci') + '">' + ((e.conSopra || (e.superset && ei > 0 && d.esercizi[ei - 1].superset === e.superset)) ? 'Togli dalla superserie' : 'Unisci in superserie con quello sopra') + '</button>' : '') + '<br><div style="border:1px dashed #d97706;border-radius:8px;padding:8px;margin-top:6px"><strong>🔥 Stripping</strong><br><label style="margin:6px 4px 0 0">Scalate <select name="scalate" onchange="stripCalc(this)">' + [1,2,3,4].map(n => '<option value="' + n + '"' + ((e.scalate || 2) === n ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label><label style="margin:6px 4px 0 0">Carico prima serie <input name="stripCarico" value="' + esc(e.stripCarico || '') + '" placeholder="es. 40" oninput="stripCalc(this)" style="width:80px;display:inline-block"> kg</label><label style="margin:6px 4px 0 0">Calo % <input name="stripCalo" type="number" min="5" max="60" value="' + (e.stripCalo != null ? e.stripCalo : 25) + '" oninput="stripCalc(this)" style="width:64px;display:inline-block"></label>' + [0,1,2,3].map(i => { const sp = (stripSteps(e)[i] || {}); const vis = i < (e.scalate || 2); return '<div class="striprow" data-i="' + i + '"' + (vis ? '' : ' style="display:none"') + '><label style="margin:6px 4px 0 0">Scalata ' + (i + 1) + ' — peso: <strong class="stripw">' + (sp.peso ? esc(sp.peso) : '\u2014') + '</strong> \u00b7 ripetizioni <input name="sp_reps_' + i + '" value="' + esc(sp.reps || '') + '" placeholder="es. 7" oninput="stripCalc(this)" style="width:70px;display:inline-block"></label></div>'; }).join('') + '<br><label style="margin:6px 4px 0 0">Ripeti lo stripping (giri) <input name="stripGiri" type="number" min="1" max="6" value="' + stripGiriVal(e.stripGiri, e.serie) + '" oninput="stripCalc(this)" style="width:64px;display:inline-block"></label><label style="margin:6px 4px 0 0">Pausa tra un giro e l\'altro <input name="stripPausa" value="' + esc(stripPausaVal(e.stripPausa, e.recupero)) + '" placeholder="es. 90 sec" oninput="stripCalc(this)" style="width:100px;display:inline-block"></label> ' + ['60 sec', '90 sec', '2 min'].map(v => '<button type="button" class="sec" onclick="var f=this.closest(\'form\');f.querySelector(\'[name=stripPausa]\').value=\'' + v + '\';stripCalc(this)">' + v + '</button>').join(' ') + '<p class="stripprev" style="margin:6px 0 0;font-weight:800;color:#92400e">' + (() => { const inf = stripInfo(e); const seq = inf ? inf.seq : [7, 7, 7]; const giri = stripGiriVal(e.stripGiri, e.serie); return seq.join(' \u2192 ') + ' \u00b7 ' + giri + (giri === 1 ? ' giro' : ' giri') + ' \u00b7 pausa ' + esc(stripPausaVal(e.stripPausa, e.recupero)) + ' tra i giri'; })() + '</p>' + '<div style="margin-top:6px">' + (e.stripping ? '<button class="sec" name="azione" value="stripping">Salva stripping</button> <button class="sec" name="azione" value="preset777">Preset 7-7-7</button> <button class="sec" name="azione" value="preset888">Preset 8-8-8</button> <button class="sec" name="azione" value="stripping-off">Togli stripping</button> <span style="background:#d97706;color:#fff;padding:1px 7px;border-radius:99px;font-size:.75em">STRIPPING attivo</span>' : '<button class="sec" name="azione" value="stripping">Attiva stripping</button> <button class="sec" name="azione" value="preset777">Preset 7-7-7</button> <button class="sec" name="azione" value="preset888">Preset 8-8-8</button>') + '</div><small style="color:#3c5546">Scrivi solo il carico della prima serie: i pesi delle scalate si calcolano da soli. Il cliente vede solo la sequenza (es. 7-7-7) con giri e pausa che imposti qui: le ripetizioni normali non vengono mostrate con lo stripping attivo. Un solo pulsante salva tutto.</small></div>' + pirBoxHtml(e) + '</form></div>';
    });
    h += '<details id="add-' + gi + '" style="margin-top:8px"><summary style="cursor:pointer;font-weight:700;color:#0b3d2a">＋ Aggiungi un esercizio a questo giorno</summary><form method="post" action="/trainer/clienti/' + c.id + '/scheda-aggiungi"><input type="hidden" name="giorno" value="' + gi + '"><div class="picklist" style="border:1px solid #a9c6a9;border-radius:10px;margin-top:8px;max-height:340px;overflow:auto;padding:0 6px 6px"><input type="search" placeholder="🔎 Cerca per nome o muscolo — es. pan, ca, cavi, dorsali…" oninput="filterPick(this)" style="position:sticky;top:0;z-index:2;display:block;width:100%;margin:0;padding:10px 6px;border:none;border-bottom:1px solid #d8e6d8;border-radius:0;background:#fff;font-size:.95em;outline:none;box-sizing:border-box">' + addPicker + '</div></div><label style="margin:8px 0 0;display:block"><input type="checkbox" name="conSopra" value="1" style="width:auto;display:inline-block"> Mettilo in superserie con l\'ultimo esercizio del giorno</label><button style="margin-top:8px">Aggiungi esercizio selezionato</button></form></details></div>';
  });
  h += '<form method="post" action="/trainer/clienti/' + c.id + '/scheda-giorno" style="margin-top:10px"><label>Aggiungi un giorno vuoto <input name="focus" placeholder="Es. Gambe, Spinta, Total body" style="max-width:260px;display:inline-block"></label> <button class="sec" name="azione" value="aggiungi">Aggiungi giorno</button></form>';
  return h;
}

/* ---------- Piano alimentare ---------- */
// Alimenti: [nome, categoria, kcal, proteine, carboidrati, grassi] per 100 g
const ALIMENTI = [
  ['Petto di pollo', 'Proteine', 110, 23, 0, 1.5], ['Petto di tacchino', 'Proteine', 107, 24, 0, 1],
  ['Manzo magro', 'Proteine', 150, 26, 0, 5], ['Vitello', 'Proteine', 110, 21, 0, 3],
  ['Lonza di maiale', 'Proteine', 143, 21, 0, 6], ['Salmone', 'Proteine', 208, 20, 0, 13],
  ['Tonno al naturale', 'Proteine', 116, 26, 0, 1], ["Tonno sott'olio sgocciolato", 'Proteine', 198, 25, 0, 10],
  ['Merluzzo', 'Proteine', 82, 18, 0, 0.7], ['Branzino', 'Proteine', 97, 18, 0, 2],
  ['Gamberi', 'Proteine', 99, 24, 0.2, 0.3], ['Uova intere', 'Proteine', 143, 13, 1, 10],
  ['Albume', 'Proteine', 52, 11, 0.7, 0.2], ['Prosciutto crudo magro', 'Proteine', 200, 27, 0, 10],
  ['Prosciutto cotto', 'Proteine', 120, 16, 1, 5], ['Bresaola', 'Proteine', 151, 33, 0, 2],
  ['Fesa di tacchino affettata', 'Proteine', 105, 22, 1, 1], ['Tofu', 'Proteine', 76, 8, 2, 5],
  ['Tempeh', 'Proteine', 193, 19, 9, 11], ['Seitan', 'Proteine', 143, 25, 4, 2],
  ['Proteine whey in polvere', 'Proteine', 380, 78, 8, 4],
  ['Pasta secca', 'Carboidrati', 360, 13, 72, 1.5], ['Pasta integrale', 'Carboidrati', 348, 13, 66, 2.5],
  ['Riso basmati (crudo)', 'Carboidrati', 360, 7, 80, 0.6], ['Riso integrale (crudo)', 'Carboidrati', 350, 7.5, 73, 2.7],
  ["Fiocchi d'avena", 'Carboidrati', 389, 17, 66, 7], ['Pane integrale', 'Carboidrati', 247, 13, 41, 4],
  ['Pane bianco', 'Carboidrati', 265, 9, 49, 3], ['Patate', 'Carboidrati', 77, 2, 17, 0.1],
  ['Patate dolci', 'Carboidrati', 86, 1.6, 20, 0.1], ['Quinoa (cruda)', 'Carboidrati', 368, 14, 64, 6],
  ['Cous cous (crudo)', 'Carboidrati', 376, 13, 77, 0.6], ['Farro (crudo)', 'Carboidrati', 340, 15, 67, 2.5],
  ['Orzo (crudo)', 'Carboidrati', 354, 12, 73, 2], ['Mais dolce', 'Carboidrati', 96, 3.4, 19, 1.5],
  ['Piadina', 'Carboidrati', 320, 9, 50, 9], ['Fette biscottate integrali', 'Carboidrati', 380, 12, 66, 6],
  ['Gallette di riso', 'Carboidrati', 387, 8, 82, 3], ['Cereali integrali', 'Carboidrati', 370, 10, 70, 4],
  ['Miele', 'Carboidrati', 304, 0.3, 82, 0], ['Marmellata', 'Carboidrati', 250, 0.4, 60, 0.1],
  ['Zucchero', 'Carboidrati', 387, 0, 100, 0],
  ["Olio extravergine d'oliva", 'Grassi', 884, 0, 0, 100], ['Burro', 'Grassi', 717, 0.9, 0.1, 81],
  ['Avocado', 'Grassi', 160, 2, 9, 15], ['Noci', 'Grassi', 654, 15, 14, 65],
  ['Mandorle', 'Grassi', 579, 21, 22, 50], ['Nocciole', 'Grassi', 628, 15, 17, 61],
  ['Arachidi', 'Grassi', 567, 26, 16, 49], ['Burro di arachidi', 'Grassi', 588, 25, 20, 50],
  ['Semi di chia', 'Grassi', 486, 17, 42, 31], ['Semi di lino', 'Grassi', 534, 18, 29, 42],
  ['Olive', 'Grassi', 115, 0.8, 6, 11],
  ['Insalata mista', 'Verdure', 15, 1.4, 2.9, 0.2], ['Pomodori', 'Verdure', 18, 0.9, 3.9, 0.2],
  ['Zucchine', 'Verdure', 17, 1.2, 3.1, 0.3], ['Broccoli', 'Verdure', 34, 2.8, 6.6, 0.4],
  ['Spinaci', 'Verdure', 23, 2.9, 3.6, 0.4], ['Carote', 'Verdure', 41, 0.9, 10, 0.2],
  ['Peperoni', 'Verdure', 31, 1, 6, 0.3], ['Cetrioli', 'Verdure', 15, 0.7, 3.6, 0.1],
  ['Melanzane', 'Verdure', 25, 1, 6, 0.2], ['Fagiolini', 'Verdure', 31, 1.8, 7, 0.2],
  ['Cavolfiore', 'Verdure', 25, 1.9, 5, 0.3], ['Funghi', 'Verdure', 22, 3.1, 3.3, 0.3],
  ['Cipolla', 'Verdure', 40, 1.1, 9, 0.1], ['Verdure grigliate miste', 'Verdure', 35, 1.5, 5, 1],
  ['Lenticchie cotte', 'Legumi', 116, 9, 20, 0.4], ['Ceci cotti', 'Legumi', 164, 9, 27, 2.6],
  ['Fagioli borlotti cotti', 'Legumi', 132, 8.9, 24, 0.5], ['Piselli', 'Legumi', 81, 5.4, 14, 0.4],
  ['Edamame', 'Legumi', 121, 12, 9, 5],
  ['Mela', 'Frutta', 52, 0.3, 14, 0.2], ['Banana', 'Frutta', 89, 1.1, 23, 0.3],
  ['Arancia', 'Frutta', 47, 0.9, 12, 0.1], ['Pera', 'Frutta', 57, 0.4, 15, 0.1],
  ['Fragole', 'Frutta', 32, 0.7, 7.7, 0.3], ['Mirtilli', 'Frutta', 57, 0.7, 14, 0.3],
  ['Kiwi', 'Frutta', 61, 1.1, 15, 0.5], ['Ananas', 'Frutta', 50, 0.5, 13, 0.1],
  ['Pesca', 'Frutta', 39, 0.9, 10, 0.3], ['Uva', 'Frutta', 69, 0.7, 18, 0.2],
  ['Mango', 'Frutta', 60, 0.8, 15, 0.4], ['Frutta disidratata mista', 'Frutta', 300, 4, 65, 1],
  ['Latte intero', 'Latticini', 61, 3.2, 4.8, 3.3], ['Latte parzialmente scremato', 'Latticini', 47, 3.4, 4.9, 1.6],
  ['Yogurt greco 0%', 'Latticini', 59, 10, 3.6, 0.4], ['Yogurt greco intero', 'Latticini', 97, 9, 3.9, 5],
  ['Yogurt bianco magro', 'Latticini', 42, 4.5, 5, 0.2], ['Skyr', 'Latticini', 63, 11, 4, 0.2],
  ['Fiocchi di latte', 'Latticini', 98, 11, 3.4, 4.3], ['Ricotta vaccina', 'Latticini', 174, 11, 3, 13],
  ['Mozzarella', 'Latticini', 280, 18, 2.2, 22], ['Parmigiano', 'Latticini', 431, 38, 0.1, 29],
  ['Grana padano', 'Latticini', 398, 33, 0, 29], ['Formaggio spalmabile light', 'Latticini', 150, 8, 5, 11],
  ['Feta', 'Latticini', 264, 14, 4, 21],
  ['Cioccolato fondente 70%', 'Altro', 600, 8, 46, 43], ['Barretta proteica', 'Altro', 350, 35, 35, 9],
  ['Passata di pomodoro', 'Altro', 29, 1.3, 5.5, 0.3], ['Pesto', 'Altro', 450, 5, 6, 45],
  ['Maionese light', 'Altro', 260, 1, 9, 25], ['Ketchup', 'Altro', 112, 1.3, 26, 0.1],
  ["Succo d'arancia", 'Altro', 45, 0.7, 10, 0.2], ['Caffè', 'Altro', 2, 0.3, 0, 0]
];
const ALIMENTO_BY_NAME = {};
ALIMENTI.forEach(a => { ALIMENTO_BY_NAME[a[0].toLowerCase()] = a; });
function mkAlimento(nome, grammi) {
  const a = ALIMENTO_BY_NAME[String(nome || '').trim().toLowerCase()];
  const g = Math.max(1, Math.min(2000, Math.round(parseFloat(String(grammi).replace(',', '.')) || 100)));
  if (!a) return { nome: String(nome || '').slice(0, 60), grammi: g, kcal: 0, p: 0, c: 0, g: 0 };
  const f = g / 100;
  return { nome: a[0], grammi: g, kcal: Math.round(a[2] * f), p: Math.round(a[3] * f * 10) / 10, c: Math.round(a[4] * f * 10) / 10, g: Math.round(a[5] * f * 10) / 10 };
}
function totaliAlimenti(list) {
  const t = { kcal: 0, p: 0, c: 0, g: 0 };
  (list || []).forEach(a => { t.kcal += a.kcal || 0; t.p += a.p || 0; t.c += a.c || 0; t.g += a.g || 0; });
  t.p = Math.round(t.p); t.c = Math.round(t.c); t.g = Math.round(t.g);
  return t;
}
function fmtNum(n) { return String(Math.round(n * 10) / 10).replace('.', ','); }
function pastiVuoti() {
  return ['Colazione', 'Pranzo', 'Cena', 'Spuntino'].map(n => ({ nome: n, alimenti: [] }));
}
function emptyMealPlan(c) {
  return {
    titolo: 'Piano alimentare', kcalTarget: '', note: '', conAI: false, generataIl: today(),
    giorni: [{ giorno: 'Giorno 1', pasti: pastiVuoti() }]
  };
}
function parseTargetAlimentare(istruzioni, kcalForm, protForm) {
  let kcal = parseInt(kcalForm, 10) || 0;
  let prot = parseInt(protForm, 10) || 0;
  const t = String(istruzioni || '').toLowerCase();
  if (!kcal) { const m = t.match(/(\d{3,4})\s*(kcal|calorie|cal)\b/); if (m) kcal = parseInt(m[1], 10); }
  if (!prot) { const m = t.match(/(\d{2,3})\s*(g|gr|grammi)?\s*(di\s+)?proteine/) || t.match(/proteine[^\d]{0,12}(\d{2,3})/); if (m) prot = parseInt(m[1], 10); }
  if (kcal && (kcal < 800 || kcal > 6000)) kcal = 0;
  if (prot && (prot < 30 || prot > 400)) prot = 0;
  return { kcal, prot };
}
function calibraGiorno(gd, kcalTarget, protTarget) {
  // Scala i grammi del giorno per centrare kcal (e proteine) richieste dal trainer.
  for (let iter = 0; iter < 3; iter++) {
    const tutti = [];
    gd.pasti.forEach(ps => ps.alimenti.forEach(a => tutti.push(a)));
    const tot = totaliAlimenti(tutti);
    if (!tot.kcal) return;
    const errK = kcalTarget ? Math.abs(tot.kcal - kcalTarget) / kcalTarget : 0;
    const errP = protTarget ? Math.abs(tot.p - protTarget) / protTarget : 0;
    if (errK < 0.02 && errP < 0.04) return;
    // Gruppo A: alimenti proteici (proteine >= 35% delle kcal); gruppo B: il resto.
    let kA = 0, pA = 0, kB = 0, pB = 0;
    tutti.forEach(a => {
      if (a.kcal > 0 && (a.p * 4) / a.kcal >= 0.35) { kA += a.kcal; pA += a.p; }
      else { kB += a.kcal; pB += a.p; }
    });
    let x = 1, y = 1;
    if (kcalTarget && protTarget && kA > 0 && kB > 0) {
      const det = kA * pB - kB * pA;
      if (Math.abs(det) > 1) {
        x = (kcalTarget * pB - kB * protTarget) / det;
        y = (kA * protTarget - kcalTarget * pA) / det;
      } else { x = y = kcalTarget / tot.kcal; }
    } else if (kcalTarget) {
      x = y = kcalTarget / tot.kcal;
    } else if (protTarget && tot.p > 0) {
      x = protTarget / tot.p; y = 1;
    }
    x = Math.max(0.35, Math.min(2.4, x));
    y = Math.max(0.35, Math.min(2.4, y));
    gd.pasti.forEach(ps => {
      ps.alimenti = ps.alimenti.map(a => {
        const f = (a.kcal > 0 && (a.p * 4) / a.kcal >= 0.35) ? x : y;
        const g = Math.max(5, Math.round((a.grammi * f) / 5) * 5);
        return mkAlimento(a.nome, g);
      });
    });
  }
}
async function generateMealPlanAI(c, istruzioni, kcalForm, protForm) {
  if (!AI_KEY) return null;
  const profilo = [
    'Cliente: ' + c.nome + ' ' + c.cognome + ', ' + (c.eta || '?') + ' anni, ' + (c.sesso === 'femminile' ? 'donna' : 'uomo'),
    'Esperienza in palestra: ' + esperienzaTesto(c) + ', si allena ' + (c.giorni || 3) + ' giorni a settimana',
    'Obiettivo: ' + (c.obiettivo || 'massa'),
    c.focus ? 'Focus: ' + c.focus : '',
    c.limitazioni ? 'Limitazioni/intolleranze da rispettare: ' + c.limitazioni : ''
  ].filter(Boolean).join('\n');
  const haOrdini = !!(istruzioni && istruzioni.trim());
  const bloccoIstr = haOrdini ? 'ORDINI DEL TRAINER \u2014 PRIORIT\u00c0 MASSIMA. Vincono sul profilo e sulle regole generali (calorie, numero di pasti, alimenti da usare o evitare):\n\u00ab' + istruzioni.trim() + '\u00bb\n\n' : '';
  const codaOrdini = haOrdini ? '\n\nPRIMA DI RISPONDERE ricontrolla uno per uno gli ORDINI DEL TRAINER in testa (alimenti da evitare assenti, alimenti richiesti presenti, numero di pasti e kcal come ordinato) e correggi prima di rispondere. Rispondi solo con il JSON.' : '';
  const lista = ALIMENTI.map((a, i) => (i + 1) + ' ' + a[0]).join(', ');
  const target = parseTargetAlimentare(istruzioni, kcalForm, protForm);
  const bloccoTarget = (target.kcal || target.prot) ? '\n\nOBIETTIVO NUMERICO OBBLIGATORIO per OGNI giorno: ' + (target.kcal ? target.kcal + ' kcal totali' : '') + (target.kcal && target.prot ? ' e ' : '') + (target.prot ? target.prot + ' g di proteine totali' : '') + '. Calcola le quantità in grammi in modo che la somma della giornata si avvicini il più possibile a questi valori.' : '';
  const prompt = bloccoIstr + 'Sei un personal trainer esperto di alimentazione sportiva. Crea un piano alimentare settimanale (7 giorni) per questo cliente:\n\n' + profilo + bloccoTarget +
    '\n\nUsa SOLO alimenti scelti da questa lista numerata (valori nutrizionali per 100 g già noti al sistema):\n' + lista +
    '\n\nRegole: 4 pasti al giorno (Colazione, Pranzo, Cena, Spuntino) salvo diverse istruzioni del trainer; quantità in grammi realistiche per un adulto (pasta/riso secchi 70-120 g, carne/pesce 120-200 g, olio 5-15 g, verdure 150-250 g, frutta 120-200 g); varia gli alimenti tra i giorni; calorie giornaliere coerenti con obiettivo e istruzioni (se il trainer indica le kcal, rispetta quelle); proteine adeguate all\'obiettivo.' +
    '\n\nRispondi SOLO con JSON valido, senza markdown, in questo formato compatto: {"titolo":"Piano alimentare","kcal":2000,"note":"consigli brevi per il cliente, scritti come il trainer, senza mai menzionare AI o intelligenza artificiale","giorni":[{"giorno":"Lunedì","pasti":[{"nome":"Colazione","alimenti":[[12,80],[30,200]]}]}]} dove ogni alimento è [numero in lista, grammi].' + codaOrdini;
  const ai = await aiChatJSON(prompt, 2600, null, haOrdini ? { temperature: 0.3, system: 'Rispondi solo con JSON valido, senza markdown. Gli ORDINI DEL TRAINER nel messaggio hanno priorita\u2019 massima e vanno rispettati tutti.' } : null);
  const giorni = [];
  (ai.giorni || []).slice(0, 7).forEach(gd => {
    const pasti = [];
    (gd.pasti || []).slice(0, 6).forEach(ps => {
      const alimenti = [];
      (ps.alimenti || []).forEach(pair => {
        if (!Array.isArray(pair)) return;
        const a = ALIMENTI[parseInt(pair[0], 10) - 1];
        if (a) alimenti.push(mkAlimento(a[0], pair[1]));
      });
      if (alimenti.length) pasti.push({ nome: String(ps.nome || 'Pasto').slice(0, 40), alimenti });
    });
    if (pasti.length) giorni.push({ giorno: String(gd.giorno || 'Giorno').slice(0, 30), pasti });
  });
  if (!giorni.length) throw new Error('L\'AI non ha prodotto un piano valido: riprova.');
  if (target.kcal || target.prot) giorni.forEach(gd => calibraGiorno(gd, target.kcal, target.prot));
  return {
    titolo: String(ai.titolo || 'Piano alimentare').slice(0, 80),
    kcalTarget: target.kcal ? String(target.kcal) : (ai.kcal ? String(ai.kcal).slice(0, 10) : ''),
    note: String(ai.note || '').slice(0, 1000),
    conAI: true, generataIl: today(), giorni
  };
}
function mealPlanHtml(mp) {
  if (!mp) return '';
  let h = '<div class="card"><h3>🍽 ' + esc(titoloCliente(mp.titolo, 'Piano alimentare')) + '</h3>';
  if (mp.kcalTarget) h += '<p><strong>Obiettivo: circa ' + esc(mp.kcalTarget) + ' kcal al giorno</strong></p>';
  if (testoCliente(mp.note)) h += '<p>' + esc(testoCliente(mp.note)) + '</p>';
  (mp.giorni || []).forEach(gd => {
    const totGiorno = totaliAlimenti([].concat.apply([], (gd.pasti || []).map(p => p.alimenti || [])));
    h += '<h4 style="margin:14px 0 6px">' + esc(titoloCliente(gd.giorno, 'Giorno')) + ' <small style="color:#3c5546">· ' + totGiorno.kcal + ' kcal · Proteine ' + totGiorno.p + ' g · Carboidrati ' + totGiorno.c + ' g · Grassi ' + totGiorno.g + ' g</small></h4>';
    (gd.pasti || []).forEach(ps => {
      const t = totaliAlimenti(ps.alimenti);
      h += '<div style="border:1px solid #d8e6d8;border-radius:10px;padding:8px 10px;margin:6px 0"><strong>' + esc(titoloCliente(ps.nome, 'Pasto')) + '</strong> <small style="color:#3c5546">' + t.kcal + ' kcal · P ' + t.p + ' g · C ' + t.c + ' g · G ' + t.g + ' g</small>';
      if ((ps.alimenti || []).length) {
        h += '<ul style="margin:6px 0 2px;padding-left:18px">' + ps.alimenti.map(a => '<li>' + esc(titoloCliente(a.nome, a.nome || '')) + ' — <strong>' + a.grammi + ' g</strong> <small style="color:#3c5546">(' + a.kcal + ' kcal)</small></li>').join('') + '</ul>';
      } else h += '<p style="margin:4px 0;color:#3c5546">Nessun alimento.</p>';
      h += '</div>';
    });
  });
  h += '<p style="font-size:.85em;color:#3c5546">Indicazioni alimentari generali del tuo trainer: non sostituiscono il parere di un medico, dietista o biologo nutrizionista. Per patologie, intolleranze o esigenze specifiche rivolgiti a un professionista della nutrizione.</p></div>';
  return h;
}
function mealPlanEditor(mp, c) {
  if (!mp) return '';
  const datalist = '<datalist id="alimenti-list">' + ALIMENTI.map(a => '<option value="' + esc(a[0]) + '">' + esc(a[1]) + ' · ' + a[2] + ' kcal/100 g</option>').join('') + '</datalist>';
  let h = datalist;
  h += '<form method="post" action="/trainer/clienti/' + c.id + '/piano-proprieta" style="border:1px solid #cfe0cf;border-radius:10px;padding:10px;margin:10px 0"><h4 style="margin-top:0">Proprietà piano alimentare</h4>'
    + '<label>Titolo <input name="titolo" value="' + esc(mp.titolo || 'Piano alimentare') + '"></label>'
    + '<label>Kcal obiettivo al giorno <input name="kcalTarget" value="' + esc(mp.kcalTarget || '') + '" placeholder="Es. 2000"></label>'
    + '<label>Note / consigli per il cliente <textarea name="note" rows="3">' + esc(mp.note || '') + '</textarea></label>'
    + '<button class="sec">Salva proprietà piano</button></form>';
  (mp.giorni || []).forEach((gd, gi) => {
    const totGiorno = totaliAlimenti([].concat.apply([], (gd.pasti || []).map(p => p.alimenti || [])));
    h += '<div style="border:1px solid #cfe0cf;border-radius:10px;padding:10px;margin:10px 0">'
      + '<form method="post" action="/trainer/clienti/' + c.id + '/piano-modifica" style="display:flex;gap:6px;align-items:end;flex-wrap:wrap">'
      + '<input type="hidden" name="giorno" value="' + gi + '">'
      + '<label style="flex:1;min-width:140px">Giorno <input name="nomeGiorno" value="' + esc(gd.giorno) + '"></label>'
      + '<button class="sec" name="azione" value="rinomina-giorno">Salva nome</button>'
      + '<button class="sec" name="azione" value="duplica-giorno">Duplica giorno</button>'
      + '<button class="sec" name="azione" value="rimuovi-giorno" onclick="return confirm(\'Eliminare questo giorno del piano?\')">Elimina giorno</button></form>'
      + '<p style="margin:6px 0"><strong>Totale giorno: ' + totGiorno.kcal + ' kcal</strong> · Proteine ' + totGiorno.p + ' g · Carboidrati ' + totGiorno.c + ' g · Grassi ' + totGiorno.g + ' g</p>';
    (gd.pasti || []).forEach((ps, pi) => {
      const t = totaliAlimenti(ps.alimenti);
      h += '<div style="border:1px solid #d8e6d8;border-radius:10px;padding:8px 10px;margin:8px 0">'
        + '<form method="post" action="/trainer/clienti/' + c.id + '/piano-modifica" style="display:flex;gap:6px;align-items:end;flex-wrap:wrap">'
        + '<input type="hidden" name="giorno" value="' + gi + '"><input type="hidden" name="pasto" value="' + pi + '">'
        + '<label style="flex:1;min-width:120px">Pasto <input name="nomePasto" value="' + esc(ps.nome) + '"></label>'
        + '<button class="sec" name="azione" value="rinomina-pasto">Salva nome</button>'
        + '<button class="sec" name="azione" value="rimuovi-pasto" onclick="return confirm(\'Eliminare questo pasto?\')">Elimina pasto</button></form>'
        + '<p style="margin:4px 0;color:#3c5546">' + t.kcal + ' kcal · P ' + t.p + ' g · C ' + t.c + ' g · G ' + t.g + ' g</p>';
      (ps.alimenti || []).forEach((a, ai2) => {
        h += '<form method="post" action="/trainer/clienti/' + c.id + '/piano-modifica" style="display:flex;gap:6px;align-items:end;flex-wrap:wrap;margin:4px 0">'
          + '<input type="hidden" name="giorno" value="' + gi + '"><input type="hidden" name="pasto" value="' + pi + '"><input type="hidden" name="idx" value="' + ai2 + '">'
          + '<span style="flex:1;min-width:150px"><strong>' + esc(a.nome) + '</strong> <small style="color:#3c5546">' + a.kcal + ' kcal · P ' + fmtNum(a.p) + ' · C ' + fmtNum(a.c) + ' · G ' + fmtNum(a.g) + '</small></span>'
          + '<label>Grammi <input name="grammi" type="number" min="1" max="2000" value="' + a.grammi + '" style="width:80px"></label>'
          + '<button class="sec" name="azione" value="grammi">Salva</button>'
          + '<button class="sec" name="azione" value="rimuovi-alimento">✕</button></form>';
      });
      h += '<form method="post" action="/trainer/clienti/' + c.id + '/piano-modifica" style="display:flex;gap:6px;align-items:end;flex-wrap:wrap;margin-top:6px">'
        + '<input type="hidden" name="giorno" value="' + gi + '"><input type="hidden" name="pasto" value="' + pi + '">'
        + '<label style="flex:1;min-width:160px">Aggiungi alimento (scrivi per cercare) <input name="alimento" list="alimenti-list" placeholder="Es. petto di pollo, riso, yogurt greco..."></label>'
        + '<label>Grammi <input name="grammi" type="number" min="1" max="2000" value="100" style="width:80px"></label>'
        + '<button class="sec" name="azione" value="aggiungi-alimento">＋ Aggiungi</button></form>';
      h += '</div>';
    });
    h += '<form method="post" action="/trainer/clienti/' + c.id + '/piano-modifica"><input type="hidden" name="giorno" value="' + gi + '"><button class="sec" name="azione" value="aggiungi-pasto">＋ Aggiungi pasto</button></form>';
    h += '</div>';
  });
  h += '<form method="post" action="/trainer/clienti/' + c.id + '/piano-modifica"><button class="sec" name="azione" value="aggiungi-giorno">＋ Aggiungi giorno</button></form>';
  return h;
}
function mealPlanSection(c) {
  const mp = db.mealPlans[c.id];
  let h = '<div class="card" id="piano-alimentare"><h3>🍽️ Piano alimentare</h3>';
  if (AI_KEY) {
    h += '<form method="post" action="/trainer/clienti/' + c.id + '/piano-ai"><label>Istruzioni per l\'AI (facoltativo): scrivi tu come vuoi il piano</label>'
      + '<textarea name="istruzioni" rows="3" maxlength="1000" placeholder="Es.: 2600 kcal, 180 g di proteine, 4 pasti, senza lattosio, pesce solo 2 volte a settimana"></textarea>'
      + '<div class="row"><div><label>Kcal al giorno (facoltativo) <input name="kcalTarget" type="number" min="800" max="6000" placeholder="Es. 2600"></label></div>'
      + '<div><label>Proteine g al giorno (facoltativo) <input name="protTarget" type="number" min="30" max="400" placeholder="Es. 180"></label></div></div>'
      + '<button>Genera piano alimentare con AI</button></form>'
      + '<p style="font-size:.9em;color:#3c5546">Se indichi kcal e proteine (nei campi o nelle istruzioni), il sistema regola le quantità in grammi per centrarle in ogni giornata.</p>'
      + '<p style="font-size:.9em;color:#3c5546">L\'AI crea 7 giorni con calorie e macro calcolati; poi puoi correggere tutto a mano qui sotto.</p>';
  }
  h += '<form method="post" action="/trainer/clienti/' + c.id + '/piano-vuoto" onsubmit="return confirm(\'Creare un piano alimentare vuoto da zero? Il piano attuale resta salvato nei piani precedenti: poi lo componi tu alimento per alimento.\')"><button class="sec">Crea piano alimentare da zero (lo compongo io)</button></form>';
  if (mp) {
    h += mealPlanEditor(mp, c);
    h += '<form method="post" action="/trainer/clienti/' + c.id + '/piano-elimina" onsubmit="return confirm(\'Eliminare il piano alimentare di questo cliente?\')"><button class="sec">Elimina piano alimentare</button></form>';
  } else {
    h += '<p>Nessun piano alimentare per questo cliente.</p>';
  }
  h += '</div>';
  return h;
}

function trainerClient(c, nonLettiPrima) {
  const p = db.plans[c.id];
  if (p) ensureProps(p, c);
  const logs = db.logs.filter(l => l.clientId === c.id).slice().reverse();
  const meas = db.measurements.filter(m => m.clientId === c.id).slice().reverse();
  const msgs = db.messages.filter(m => m.clientId === c.id).slice().reverse();
  const logRow = l => `<p>${esc(l.data)} — ${esc(l.testo)} ${l.carichi ? '· Carichi: ' + esc(l.carichi) : ''}</p>`;
  const measRow = m => `<p>${esc(m.data)} — Peso: ${esc(m.peso)} kg · Massa grassa: ${esc(m.massa)}%</p>`;
  return layout('Cliente', `<p><a href="/trainer">← Tutti i clienti</a></p>
  <div class="card"><h2 style="margin:0">${esc(c.nome)} ${esc(c.cognome)}</h2>
  ${codiceCondivisioneHtml(c)}
  <nav class="shortcuts"><a href="#scheda">🏋️ Scheda</a><a href="#piano-alimentare">🍽️ Piano alimentare</a><a href="#messaggi">💬 Messaggi${nonLettiPrima ? ` <span class="badge">${nonLettiPrima} nuovi</span>` : ''}</a>${p ? `<a href="/trainer/clienti/${c.id}/stampa" target="_blank">🖨 Stampa</a>` : ''}</nav></div>
  <div class="card" id="scheda"><h3 style="margin-top:0">🏋️ Scheda</h3>
  <p style="margin:0 0 10px;color:#3c5546">Scegli come crearla: <strong>con l'AI</strong> scrivendo tu le indicazioni, <strong>dal profilo</strong> in un attimo dai dati del cliente, oppure <strong>da zero</strong> componendola tu esercizio per esercizio. Per cambiarla a mano tocca <strong>«✏️ Modifica scheda»</strong>: si apre una pagina separata solo per le modifiche. Quando crei una nuova scheda, la precedente resta salvata in <strong>«🗂️ Schede precedenti»</strong> qui sotto.</p>
  ${AI_KEY ? `<form method="post" action="/trainer/clienti/${c.id}/genera-ai"><label>Istruzioni per l'AI (facoltativo): scrivi tu come vuoi la scheda</label><textarea name="istruzioni" rows="3" maxlength="1000" placeholder="Es.: 4 giorni, petto due volte a settimana, niente squat (ginocchio), superserie petto-schiena il giorno 1, stripping alla leg extension con 40 kg, piramidale 10-8-6 alla panca con recupero 2 min"></textarea><button style="width:100%;padding:14px;font-size:1.05em">🤖 Genera scheda con AI</button></form><p style="font-size:.9em;color:#3c5546">L'AI segue le tue istruzioni con priorità e tiene conto di focus e limitazioni. Il cliente non vede come è stata creata: per lui è la tua scheda.</p>` : '<p style="font-size:.9em;color:#3c5546"><strong>AI non configurata:</strong> aggiungi la chiave GROQ_API_KEY nelle variabili d’ambiente del servizio su Render per generare le schede con l’intelligenza artificiale.</p>'}
  <div class="row">
  <form method="post" action="/trainer/clienti/${c.id}/genera"><button class="sec" style="width:100%;padding:14px">⚡ Genera dal profilo</button></form>
  <form method="post" action="/trainer/clienti/${c.id}/scheda-vuota" onsubmit="return confirm('Creare una scheda vuota da zero? Sostituisce la scheda attuale: poi la componi tu esercizio per esercizio.')"><button class="sec" style="width:100%;padding:14px">✏️ Crea da zero</button></form>
  </div>
  ${p ? planHtml(p, c.sesso, false) : '<p>Nessuna scheda ancora: creala con uno dei tre modi qui sopra.</p>'}
  ${p ? `<p style="margin:14px 0 0"><a class="btn" href="/trainer/clienti/${c.id}/modifica-scheda" style="display:block;text-align:center;padding:16px;font-size:1.1em">✏️ Modifica scheda</a></p>` : ''}
  ${p ? `<details style="margin-top:12px"><summary>Proprietà scheda (titolo, obiettivo, commenti per il cliente)</summary><form method="post" action="/trainer/clienti/${c.id}/scheda-proprieta" style="margin-top:8px"><label>Denominazione <input name="titolo" value="${esc(p.titolo || 'Programma di allenamento')}"></label><label>Livello atletico attuale <select name="livello">${(LIVELLI_SCHEDA.includes(p.livello) ? LIVELLI_SCHEDA : [p.livello].concat(LIVELLI_SCHEDA)).map(l => `<option ${p.livello === l ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label>Obiettivo allenamento <select name="obiettivoScheda">${OBIETTIVI_SCHEDA.map(o => `<option ${p.obiettivoScheda === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label><label>Commenti / istruzioni per il cliente <textarea name="commenti" rows="4">${esc(p.commenti || '')}</textarea></label><button class="sec">Salva proprietà</button> <a href="/trainer/clienti/${c.id}/stampa" target="_blank" style="font-weight:700;color:#0b3d2a">🖨 Stampa scheda</a></form></details>` : ''}
  </div>
  ${storicoTrainerHtml(c, !p)}
  ${mealPlanSection(c)}
  ${storicoPianiTrainerHtml(c)}
  <div class="card"><h3 style="margin-top:0">📈 Progressi del cliente</h3>
  <h4>Allenamenti registrati</h4>${logs.length ? logs.slice(0, 5).map(logRow).join('') + (logs.length > 5 ? `<details><summary>Mostra tutti (${logs.length})</summary>${logs.slice(5).map(logRow).join('')}</details>` : '') : '<p>Nessun allenamento registrato.</p>'}
  <h4>Misure</h4>${meas.length ? meas.slice(0, 5).map(measRow).join('') + (meas.length > 5 ? `<details><summary>Mostra tutte (${meas.length})</summary>${meas.slice(5).map(measRow).join('')}</details>` : '') : '<p>Nessuna misura registrata.</p>'}</div>
  <div class="card" id="messaggi"><h3 style="margin-top:0">💬 Messaggi</h3>${msgs.length ? msgs.map(m => `<p><strong>${m.da === 'cliente' ? 'Cliente' : 'Trainer'}:</strong> ${esc(m.testo)} <small>(${esc(m.data)})</small></p>`).join('') : '<p>Nessun messaggio.</p>'}
  <form method="post" action="/trainer/clienti/${c.id}/messaggio"><label>Rispondi al cliente<textarea name="testo" required rows="3"></textarea></label><button>Invia risposta</button></form></div>
  <details class="card"><summary>👤 Profilo cliente (dati, obiettivo, giorni)</summary><div style="margin-top:8px">${clientForm(c, '/trainer/clienti/' + c.id)}</div></details>
  <details class="card"><summary>⚙️ Gestione cliente (codice, elimina)</summary>
  <form method="post" action="/trainer/clienti/${c.id}/codice" style="margin-top:8px"><button class="sec">Rigenera codice (il vecchio smette di funzionare)</button></form>
  <form method="post" action="/trainer/clienti/${c.id}/elimina" onsubmit="return confirm('Eliminare cliente e tutti i suoi dati?')" style="margin-top:8px"><button class="sec" style="background:#fde8e8;color:#8b1a1a">Elimina cliente</button></form></details>`, 'Trainer',
  campanellaHtml((nonLettiPrima || 0) + db.messages.filter(m => m.da === 'cliente' && !m.letto && m.clientId !== c.id).length,
    (() => { const altro = db.clients.find(x => x.id !== c.id && nonLettiDa(x.id, 'cliente') > 0); return (!nonLettiPrima && altro) ? '/trainer/clienti/' + altro.id + '#messaggi' : '#messaggi'; })()));
}

function trainerClientEdit(c) {
  const p = db.plans[c.id];
  if (p) ensureProps(p, c);
  return layout('Modifica scheda', `<p><a class="btn sec" href="/trainer/clienti/${c.id}#scheda" style="padding:12px 18px">← Vedi scheda</a></p>
  <div class="card"><h2 style="margin:0">✏️ Modifica scheda — ${esc(c.nome)} ${esc(c.cognome)}</h2>
  <p style="color:#3c5546;margin:8px 0 0">Qui modifichi la scheda esercizio per esercizio. Ogni salvataggio resta in questa pagina; quando hai finito tocca <strong>«← Vedi scheda»</strong>. Il cliente vede subito le modifiche.</p></div>
  <div class="card">${planEditor(p, c)}
  <details style="margin-top:12px"><summary>Modifica scheda in formato testo</summary><form method="post" action="/trainer/clienti/${c.id}/scheda-testo" style="margin-top:8px"><label>Testo scheda<textarea name="testo" rows="12">${esc(p.testoLibero ? p.testoLibero : planToText(p))}</textarea></label><button class="sec">Salva testo scheda</button></form></details>
  </div>
  <p><a class="btn" href="/trainer/clienti/${c.id}#scheda" style="display:block;text-align:center;padding:16px;font-size:1.1em">← Vedi scheda fatta</a></p>`, 'Trainer');
}

function exerciseLibrary() {
  let h = '<p><a href="/trainer">&larr; Pannello trainer</a></p><div class="card"><h2>Libreria esercizi (' + EX.length + ')</h2>'
    + '<div id="exlist"><div style="position:sticky;top:0;background:#fff;padding:8px 0;z-index:5;border-bottom:1px solid #d8e6d8"><label>Cerca un esercizio<input id="cerca" placeholder="Es. pan, ca, cavi, dorsali, squat..." oninput="filterEx()"></label><label>Tipo <select id="filtro-tipo" onchange="filterEx()"><option value="">Tutti</option><option value="multi">Solo multiarticolari</option><option value="mono">Solo monoarticolari</option></select></label></div>';
  MUSCLE_ORDER.forEach((musc, oi) => {
    const list = EX.filter(e => muscoloPrincipale(e) === musc).sort((a, b) => (a.tipo === 'mono') - (b.tipo === 'mono') || a.n.localeCompare(b.n, 'it'));
    if (!list.length) return;
    h += '<div class="exgroup" data-ord="' + oi + '" data-mname="' + musc.toLowerCase() + '" data-muscle="' + esc((musc + ' ' + muscoloSyn(musc)).toLowerCase()) + '"><h3>' + musc + ' (' + list.length + ')</h3>';
    list.forEach(e => {
      const ex = { nome: e.n, muscolo: e.m, indicazioni: e.cues, errore: e.err, foto: e.f || null };
      h += '<p class="exrow" data-nome="' + esc(e.n.toLowerCase()) + '" data-t="' + (e.tipo || 'multi') + '" data-s="' + esc((e.n + ' ' + (e.alt || '') + ' ' + e.m + ' ' + muscoloSyn(musc) + (e.g === 'cardio' ? ' cardio' : '')).toLowerCase()) + '"><strong>' + esc(e.n) + '</strong> — ' + esc(e.m) + ' <span style="background:#dcefe0;color:#0b3d2a;padding:1px 7px;border-radius:99px;font-size:.75em">' + (e.tipo === 'mono' ? 'Monoarticolare' : 'Multiarticolare') + '</span> <button class="sec" data-sex="maschile" data-ex=\'' + esc(JSON.stringify(ex)) + '\' onclick="openDemo(this)">Dimostrazione</button></p>';
    });
    h += '</div>';
  });
  h += '</div></div>';
  h += '<script>function normQ(s){return String(s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[\'\u2019`]/g,"");}function filterEx(){var ws=normQ(document.getElementById("cerca").value).split(/\\s+/).filter(Boolean);var t=document.getElementById("filtro-tipo").value;var list=document.getElementById("exlist");var gs=[].slice.call(list.querySelectorAll(".exgroup"));function matchAll(h){var x=normQ(h);return ws.every(function(w){return x.indexOf(w)>-1;});}function scoreName(name){var n=normQ(name);var s=0;ws.forEach(function(w){var i=n.indexOf(w);if(i===0)s-=100;else if(i>0&&/[\\s\\-\\(\\/]/.test(n.charAt(i-1)))s-=50;s+=Math.min(i<0?99:i,40);});return s;}gs.forEach(function(gr){var rows=[].slice.call(gr.querySelectorAll(".exrow"));var vis=0;rows.forEach(function(r,ix){if(r.getAttribute("data-ord")===null)r.setAttribute("data-ord",ix);var show=(!ws.length||matchAll(r.getAttribute("data-s")))&&(!t||r.getAttribute("data-t")===t);r.style.display=show?"":"none";if(show)vis++;});rows.sort(function(a,b){var d=ws.length?scoreName(a.getAttribute("data-nome")||"")-scoreName(b.getAttribute("data-nome")||""):0;return d||((+a.getAttribute("data-ord"))-(+b.getAttribute("data-ord")));}).forEach(function(r){gr.appendChild(r);});gr.style.display=vis?"":"none";});function gsc(g){if(!ws.length)return 0;var mn=normQ(g.getAttribute("data-mname")||"");var ms=normQ(g.getAttribute("data-muscle")||"");if(ws.indexOf(mn)>-1)return 0;if(ws.some(function(w){return mn.indexOf(w)===0;}))return 1;if(ws.some(function(w){return ms.indexOf(w)>-1;}))return 2;return 3;}gs.sort(function(a,b){return (gsc(a)-gsc(b))||((isNaN(+a.getAttribute("data-ord"))?99:+a.getAttribute("data-ord"))-(isNaN(+b.getAttribute("data-ord"))?99:+b.getAttribute("data-ord")));}).forEach(function(g){list.appendChild(g);});}</' + 'script>';
  return layout('Libreria esercizi', h + demoDialog(), 'Trainer');
}
function clientHome(c, nonLettiPrima) {
  const p = db.plans[c.id];
  if (p) ensureProps(p, c);
  const msgs = db.messages.filter(m => m.clientId === c.id).slice().reverse();
  return layout('La mia scheda', `<div class="card"><h2>Ciao ${esc(c.nome)}!</h2><p>Questa è la tua area personale: vedi solo la tua scheda.</p>
  <nav class="shortcuts"><a href="#messaggi">💬 Messaggi col trainer${nonLettiPrima ? ` <span class="badge">${nonLettiPrima} nuovi</span>` : ''}</a></nav></div>
  ${planHtmlCliente(p, c.sesso, c.nome + ' ' + c.cognome)}
  ${storicoClienteHtml(c, !p)}
  ${db.mealPlans[c.id] ? mealPlanHtml(db.mealPlans[c.id]) : ''}
  ${storicoPianiClienteHtml(c)}
  <div class="card"><h3>Registra un allenamento</h3><form method="post" action="/app/allenamento"><label>Cosa hai allenato<input name="testo" required placeholder="Es. Giorno 1 completato"></label><label>Carichi usati<input name="carichi" placeholder="Es. Panca 40 kg, Squat 60 kg"></label><button>Salva allenamento</button></form></div>
  <div class="card"><h3>Registra le misure</h3><form method="post" action="/app/misure"><div class="row"><div><label>Peso (kg)<input name="peso"></label></div><div><label>Massa grassa %<input name="massa"></label></div></div><button>Salva misure</button></form></div>
  <div class="card" id="messaggi"><h3>💬 Messaggi con il trainer</h3>${msgs.length ? msgs.map(m => `<p><strong>${m.da === 'cliente' ? 'Tu' : 'Trainer'}:</strong> ${esc(m.testo)} <small>(${esc(m.data)})</small></p>`).join('') : '<p>Nessun messaggio.</p>'}
  <form method="post" action="/app/messaggio"><label>Scrivi al trainer<textarea name="testo" required rows="3"></textarea></label><button>Invia</button></form></div>`, c.nome + ' ' + c.cognome, campanellaHtml(nonLettiPrima || 0, '#messaggi'));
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
    if (pth === '/') return send(res, 200, homePage(codiceDaUrl(u.searchParams.get('codice'))));
    if (pth === '/manifest.webmanifest') { res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=86400' }); return res.end(PWA_MANIFEST); }
    if (pth === '/sw.js') { res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' }); return res.end(PWA_SW); }
    if (pth === '/offline') return send(res, 200, offlinePage());
    if (PWA_ICONS[pth]) {
      try {
        const buf = fs.readFileSync(path.join(__dirname, PWA_ICONS[pth]));
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800' });
        return res.end(buf);
      } catch (e) { return send(res, 404, layout('Non trovato', '<div class="card">Icona non trovata.</div>', '')); }
    }
    if (pth === '/privacy') return send(res, 200, layout('Privacy', PRIVACY, ''));
    if (pth === '/logout') { const t = cookies(req).sid; if (t) sessions.delete(t); return redirect(res, '/'); }
    if (pth === '/login' && req.method === 'GET') return send(res, 200, trainerLogin());
    if (pth === '/login' && req.method === 'POST') { const b = await parseBody(req); if (b.password === TRAINER_PASSWORD) return setSession(res, '/trainer', { role: 'trainer' }); return send(res, 401, trainerLogin('Password non corretta.')); }
    if (pth === '/cliente' && req.method === 'GET') return send(res, 200, clientLogin('', codiceDaUrl(u.searchParams.get('codice'))));
    if (pth === '/cliente' && req.method === 'POST') { const b = await parseBody(req); const c = db.clients.find(x => x.codice === String(b.codice || '').trim().toUpperCase()); if (c) return setSession(res, '/app', { role: 'client', clientId: c.id }); return send(res, 401, clientLogin('Codice invito non valido.', codiceDaUrl(b.codice))); }

    if (pth.startsWith('/trainer')) {
      if (!s || s.role !== 'trainer') return redirect(res, '/login');
      if (pth === '/trainer' && req.method === 'GET') return send(res, 200, trainerHome());
      if (pth === '/trainer/esercizi' && req.method === 'GET') return send(res, 200, exerciseLibrary());
      if (pth === '/trainer/clienti' && req.method === 'POST') { const b = await parseBody(req); const c = Object.assign({ id: id(), codice: code() }, readClientForm(b)); db.clients.push(c); saveDb(); return redirect(res, '/trainer/clienti/' + c.id + '#scheda'); }
      const m = pth.match(/^\/trainer\/clienti\/([a-z0-9]+)(\/(codice|elimina|genera|genera-ai|scheda-testo|scheda-esercizio|scheda-aggiungi|scheda-vuota|scheda-giorno|scheda-proprieta|scheda-storico-ripristina|scheda-storico-elimina|modifica-scheda|stampa|qr-codice|messaggio|piano-ai|piano-vuoto|piano-elimina|piano-proprieta|piano-modifica|piano-storico-ripristina|piano-storico-elimina))?$/);
      if (m) {
        const c = db.clients.find(x => x.id === m[1]); if (!c) return send(res, 404, layout('Non trovato', '<div class="card">Cliente non trovato.</div>', 'Trainer'));
        const act = m[3];
        if (!act && req.method === 'GET') { const nl = nonLettiDa(c.id, 'cliente'); db.messages.forEach(x => { if (x.clientId === c.id && x.da === 'cliente') x.letto = true; }); saveDb(); return send(res, 200, trainerClient(c, nl)); }
        if (!act && req.method === 'POST') { Object.assign(c, readClientForm(await parseBody(req))); saveDb(); return redirect(res, '/trainer/clienti/' + c.id); }
        if (act === 'codice') { c.codice = code(); saveDb(); return redirect(res, '/trainer/clienti/' + c.id); }
        if (act === 'qr-codice' && req.method === 'GET') return send(res, 200, qrCodicePage(c));
        if (act === 'elimina') { db.clients = db.clients.filter(x => x.id !== c.id); delete db.plans[c.id]; if (db.planHistory) delete db.planHistory[c.id]; delete db.mealPlans[c.id]; if (db.mealHistory) delete db.mealHistory[c.id]; db.logs = db.logs.filter(x => x.clientId !== c.id); db.measurements = db.measurements.filter(x => x.clientId !== c.id); db.messages = db.messages.filter(x => x.clientId !== c.id); saveDb(); return redirect(res, '/trainer'); }
        if (act === 'modifica-scheda' && req.method === 'GET') { if (!db.plans[c.id]) return redirect(res, '/trainer/clienti/' + c.id + '#scheda'); return send(res, 200, trainerClientEdit(c)); }
        if (act === 'stampa' && req.method === 'GET') { const sid = u.searchParams.get('storico'); const voce = sid ? storicoSchede(c.id).find(v => v.id === sid) : null; const p = voce ? voce.scheda : db.plans[c.id]; if (!p) return redirect(res, '/trainer/clienti/' + c.id); ensureProps(p, c); return send(res, 200, printPlan(c, p)); }
        if (act === 'scheda-proprieta') { const b = await parseBody(req); const cur = db.plans[c.id]; if (cur) { ensureProps(cur, c); if ((b.titolo || '').trim()) cur.titolo = b.titolo.trim().slice(0, 80); if (LIVELLI_SCHEDA.includes(b.livello)) cur.livello = b.livello; if (OBIETTIVI_SCHEDA.includes(b.obiettivoScheda)) cur.obiettivoScheda = b.obiettivoScheda; cur.commenti = (b.commenti || '').slice(0, 2000); db.plans[c.id] = cur; saveDb(); } return redirect(res, '/trainer/clienti/' + c.id); }
        if (act === 'genera') { sostituisciScheda(c, generatePlan(c)); saveDb(); return redirect(res, '/trainer/clienti/' + c.id + '#scheda'); }
        if (act === 'genera-ai') { try { const bAI = await parseBody(req); const p = await generatePlanAI(c, String(bAI.istruzioni || '').slice(0, 1000)); if (!p) return send(res, 400, layout('AI non configurata', '<div class="card"><h2>AI non configurata</h2><p>Manca la chiave del servizio AI (GROQ_API_KEY, gratis su console.groq.com) nelle impostazioni del server su Render.</p><p><a href="/trainer/clienti/' + c.id + '">← Torna al cliente</a></p></div>', 'Trainer')); sostituisciScheda(c, p); saveDb(); return redirect(res, '/trainer/clienti/' + c.id + '#scheda'); } catch (e) { return send(res, 502, layout('Generazione AI non riuscita', '<div class="card"><h2>Generazione con AI non riuscita</h2><p>' + esc(e.message || 'Errore del servizio AI') + '</p><p>La scheda precedente non è stata toccata. Puoi riprovare o usare «Genera scheda dal profilo».</p><p><a href="/trainer/clienti/' + c.id + '">← Torna al cliente</a></p></div>', 'Trainer')); } }
        if (act === 'scheda-storico-ripristina') { const b = await parseBody(req); const st = storicoSchede(c.id); const ix = st.findIndex(v => v.id === b.storicoId); if (ix >= 0) { const voce = st.splice(ix, 1)[0]; archiviaSchedaCorrente(c); db.plans[c.id] = voce.scheda; saveDb(); } return redirect(res, '/trainer/clienti/' + c.id + '#scheda'); }
        if (act === 'scheda-storico-elimina') { const b = await parseBody(req); const st = storicoSchede(c.id); const ix = st.findIndex(v => v.id === b.storicoId); if (ix >= 0) { st.splice(ix, 1); saveDb(); } return redirect(res, '/trainer/clienti/' + c.id + '#schede-precedenti'); }
        if (act === 'scheda-esercizio') { const b = await parseBody(req); const cur = db.plans[c.id]; if (cur && cur.giorni) { const gi = parseInt(b.giorno, 10), ei = parseInt(b.idx, 10); const day = cur.giorni[gi]; if (day && day.esercizi[ei]) { if (b.azione === 'piramidale' && !parsePiramidale(b.pirSeq)) { return send(res, 400, layout('Piramidale non valido', '<div class="card"><p class="err">Sequenza piramidale non valida: scrivi da 2 a 6 numeri da 1 a 100, es. 10-8-6.</p><p><a class="btn" href="/trainer/clienti/' + c.id + '/modifica-scheda">Torna alla modifica scheda</a></p></div>', 'trainer')); } else if (b.azione === 'piramidale') { const pir = parsePiramidale(b.pirSeq); const ex = day.esercizi[ei]; ex.piramidale = pir; ex.serie = pir.length; ex.ripetizioni = pir.join('-'); ex.recupero = (b.pirRecupero || '').trim().slice(0, 30) || '2 min'; } else if (b.azione === 'piramidale-off') { delete day.esercizi[ei].piramidale; } else if (b.azione === 'rimuovi') { day.esercizi.splice(ei, 1); } else if (b.azione === 'unisci') { if (ei > 0) { day.esercizi[ei].conSopra = true; delete day.esercizi[ei].superset; } } else if (b.azione === 'separa') { delete day.esercizi[ei].conSopra; delete day.esercizi[ei].superset; } else if (b.azione === 'stripping') { const exS = day.esercizi[ei]; const sc = parseInt(b.scalate, 10); const n = (sc >= 1 && sc <= 4) ? sc : 2; if (!exS.stripping && exS.stripPrevRip == null) exS.stripPrevRip = exS.ripetizioni; exS.stripping = true; exS.scalate = n; exS.stripCarico = (b.stripCarico || '').trim().slice(0, 30); const calo = parseInt(b.stripCalo, 10); exS.stripCalo = (calo >= 5 && calo <= 60) ? calo : 25; const passi = []; for (let k = 0; k < n; k++) { passi.push({ reps: (b['sp_reps_' + k] || '').trim().slice(0, 20) }); } const primaRep = passi.map(x => parseInt(x.reps, 10)).find(v => v >= 1 && v <= 100) || 7; passi.forEach(x => { if (!(parseInt(x.reps, 10) >= 1)) x.reps = String(primaRep); }); exS.stripPassi = passi; exS.ripetizioni = String(primaRep); exS.stripGiri = stripGiriVal(b.stripGiri, exS.serie); exS.stripPausa = stripPausaVal(b.stripPausa, exS.recupero); exS.serie = exS.stripGiri; exS.recupero = exS.stripPausa; delete exS.piramidale; } else if (b.azione === 'preset777' || b.azione === 'preset888') { const exP = day.esercizi[ei]; const rp = b.azione === 'preset888' ? '8' : '7'; if (!exP.stripping && exP.stripPrevRip == null) exP.stripPrevRip = exP.ripetizioni; exP.stripping = true; exP.scalate = 2; exP.ripetizioni = rp; if (b.stripCarico != null) exP.stripCarico = (b.stripCarico || '').trim().slice(0, 30); const caloP = parseInt(b.stripCalo, 10); exP.stripCalo = (caloP >= 5 && caloP <= 60) ? caloP : 25; exP.stripPassi = [{ reps: rp }, { reps: rp }]; exP.stripGiri = stripGiriVal(b.stripGiri, exP.serie); exP.stripPausa = stripPausaVal(b.stripPausa, exP.recupero); exP.serie = exP.stripGiri; exP.recupero = exP.stripPausa; delete exP.piramidale; } else if (b.azione === 'stripping-off') { const exO = day.esercizi[ei]; if (exO.stripPrevRip != null) exO.ripetizioni = exO.stripPrevRip; delete exO.stripping; delete exO.scalate; delete exO.stripPassi; delete exO.stripCarico; delete exO.stripCalo; delete exO.stripPrevRip; delete exO.stripGiri; delete exO.stripPausa; } else if (b.azione === 'parametri') { const sv = parseInt(b.serie, 10); if (sv >= 1 && sv <= 20) day.esercizi[ei].serie = sv; if (b.ripmin != null || b.ripmax != null) { const mn = (b.ripmin || '').trim(), mx = (b.ripmax || '').trim(); if (mn || mx) day.esercizi[ei].ripetizioni = (mn && mx && mn !== mx) ? mn + '-' + mx : (mn || mx); } else if ((b.ripetizioni || '').trim()) day.esercizi[ei].ripetizioni = b.ripetizioni.trim().slice(0, 30); if ((b.recupero || '').trim()) day.esercizi[ei].recupero = b.recupero.trim().slice(0, 30); const pirP = pirSeq(day.esercizi[ei]); if (pirP && !day.esercizi[ei].stripping) { day.esercizi[ei].serie = pirP.length; day.esercizi[ei].ripetizioni = pirP.join('-'); } if (day.esercizi[ei].stripping && b.stripCarico != null) { const sc2 = parseInt(b.scalate, 10); const n2 = (sc2 >= 1 && sc2 <= 4) ? sc2 : (day.esercizi[ei].scalate || 2); day.esercizi[ei].scalate = n2; day.esercizi[ei].stripCarico = (b.stripCarico || '').trim().slice(0, 30); const calo2 = parseInt(b.stripCalo, 10); day.esercizi[ei].stripCalo = (calo2 >= 5 && calo2 <= 60) ? calo2 : 25; const passi2 = []; for (let k = 0; k < n2; k++) { passi2.push({ reps: (b['sp_reps_' + k] || '').trim().slice(0, 20) }); } const primaRep2 = passi2.map(x => parseInt(x.reps, 10)).find(v => v >= 1 && v <= 100) || 7; passi2.forEach(x => { if (!(parseInt(x.reps, 10) >= 1)) x.reps = String(primaRep2); }); day.esercizi[ei].stripPassi = passi2; day.esercizi[ei].ripetizioni = String(primaRep2); day.esercizi[ei].stripGiri = stripGiriVal(b.stripGiri, day.esercizi[ei].serie); day.esercizi[ei].stripPausa = stripPausaVal(b.stripPausa, day.esercizi[ei].recupero); day.esercizi[ei].serie = day.esercizi[ei].stripGiri; day.esercizi[ei].recupero = day.esercizi[ei].stripPausa; } } else { const lib = EX.find(x => x.n === b.nuovo); if (lib) { const old = day.esercizi[ei]; day.esercizi[ei] = { nome: lib.n, muscolo: lib.m, serie: old.serie, ripetizioni: old.ripetizioni, recupero: old.recupero, note: lib.cues[0], errore: lib.err, indicazioni: lib.cues, foto: lib.f || null, tipo: lib.tipo || 'multi', conSopra: old.conSopra || null, superset: old.superset || null, stripping: old.stripping || null, scalate: old.scalate || null, stripPassi: old.stripPassi || null, stripCarico: old.stripCarico || null, stripCalo: old.stripCalo != null ? old.stripCalo : null, stripPrevRip: old.stripPrevRip != null ? old.stripPrevRip : null, stripGiri: old.stripGiri != null ? old.stripGiri : null, stripPausa: old.stripPausa || null, piramidale: old.piramidale || null }; } } delete cur.testoLibero; db.plans[c.id] = cur; saveDb(); } } return redirect(res, '/trainer/clienti/' + c.id + '/modifica-scheda'); }
        if (act === 'scheda-aggiungi') { const b = await parseBody(req); const cur = db.plans[c.id]; if (cur && cur.giorni) { const gi = parseInt(b.giorno, 10); const day = cur.giorni[gi]; const lib = EX.find(x => x.n === b.nuovo); if (day && lib && !day.esercizi.find(x => x.nome === lib.n)) { const sch2 = schemeFor({ forza: num(c.forza, 0), ipertrofia: num(c.ipertrofia, 50), definizione: num(c.definizione, 0) }); const newEx = { nome: lib.n, muscolo: lib.m, serie: sch2.sets, ripetizioni: sch2.reps, recupero: sch2.rest, note: lib.cues[0], errore: lib.err, indicazioni: lib.cues, foto: lib.f || null, tipo: lib.tipo || 'multi' }; if (b.conSopra === '1' && day.esercizi.length) newEx.conSopra = true; day.esercizi.push(newEx); delete cur.testoLibero; db.plans[c.id] = cur; saveDb(); } } return redirect(res, '/trainer/clienti/' + c.id + '/modifica-scheda'); }
        if (act === 'scheda-vuota') { sostituisciScheda(c, emptyPlan(c)); saveDb(); return redirect(res, '/trainer/clienti/' + c.id + '/modifica-scheda'); }
        if (act === 'scheda-giorno') { const b = await parseBody(req); const cur = db.plans[c.id]; if (cur && cur.giorni) { const gi = parseInt(b.giorno, 10); if (b.azione === 'aggiungi') { cur.giorni.push({ giorno: 'Giorno ' + (cur.giorni.length + 1), focus: (b.focus || '').trim() || 'Da definire', esercizi: [] }); } else if (cur.giorni[gi]) { if (b.azione === 'focus') { cur.giorni[gi].focus = (b.focus || '').trim() || cur.giorni[gi].focus; } else if (b.azione === 'rimuovi-giorno') { cur.giorni.splice(gi, 1); cur.giorni.forEach((d2, i2) => { d2.giorno = 'Giorno ' + (i2 + 1); }); } } delete cur.testoLibero; db.plans[c.id] = cur; saveDb(); } return redirect(res, '/trainer/clienti/' + c.id + '/modifica-scheda'); }
        if (act === 'scheda-testo') { const b = await parseBody(req); const cur = db.plans[c.id] || generatePlan(c); cur.testoLibero = b.testo || ''; cur.riepilogo = (b.testo || '').split('\n')[0] || cur.riepilogo; db.plans[c.id] = cur; saveDb(); return redirect(res, '/trainer/clienti/' + c.id + '/modifica-scheda'); }
        if (act === 'piano-ai') { try { const bP = await parseBody(req); const mp = await generateMealPlanAI(c, String(bP.istruzioni || '').slice(0, 1000), bP.kcalTarget, bP.protTarget); if (!mp) return send(res, 400, layout('AI non configurata', '<div class="card"><h2>AI non configurata</h2><p>Manca la chiave del servizio AI nelle impostazioni del server su Render.</p><p><a href="/trainer/clienti/' + c.id + '">← Torna al cliente</a></p></div>', 'Trainer')); sostituisciPiano(c, mp); saveDb(); return redirect(res, '/trainer/clienti/' + c.id + '#piano-alimentare'); } catch (e) { return send(res, 502, layout('Piano alimentare AI non riuscito', '<div class="card"><h2>Generazione piano alimentare con AI non riuscita</h2><p>' + esc(e.message || 'Errore del servizio AI') + '</p><p>Il piano precedente non è stato toccato. Puoi riprovare o comporlo a mano.</p><p><a href="/trainer/clienti/' + c.id + '">← Torna al cliente</a></p></div>', 'Trainer')); } }
        if (act === 'piano-vuoto') { sostituisciPiano(c, emptyMealPlan(c)); saveDb(); return redirect(res, '/trainer/clienti/' + c.id); }
        if (act === 'piano-elimina') { delete db.mealPlans[c.id]; saveDb(); return redirect(res, '/trainer/clienti/' + c.id); }
        if (act === 'piano-storico-ripristina') { const b = await parseBody(req); const st = storicoPiani(c.id); const ix = st.findIndex(v => v.id === b.storicoId); if (ix >= 0) { const voce = st.splice(ix, 1)[0]; archiviaPianoCorrente(c); db.mealPlans[c.id] = voce.piano; saveDb(); } return redirect(res, '/trainer/clienti/' + c.id + '#piano-alimentare'); }
        if (act === 'piano-storico-elimina') { const b = await parseBody(req); const st = storicoPiani(c.id); const ix = st.findIndex(v => v.id === b.storicoId); if (ix >= 0) { st.splice(ix, 1); saveDb(); } return redirect(res, '/trainer/clienti/' + c.id + '#piani-precedenti'); }
        if (act === 'piano-proprieta') { const b = await parseBody(req); const mp = db.mealPlans[c.id]; if (mp) { if ((b.titolo || '').trim()) mp.titolo = b.titolo.trim().slice(0, 80); mp.kcalTarget = (b.kcalTarget || '').trim().slice(0, 10); mp.note = (b.note || '').trim().slice(0, 1000); saveDb(); } return redirect(res, '/trainer/clienti/' + c.id); }
        if (act === 'piano-modifica') { const b = await parseBody(req); const mp = db.mealPlans[c.id]; if (mp && mp.giorni) { const gi = parseInt(b.giorno, 10), pi = parseInt(b.pasto, 10), ai2 = parseInt(b.idx, 10); const gd = mp.giorni[gi]; const ps = gd && gd.pasti ? gd.pasti[pi] : null;
          if (b.azione === 'aggiungi-giorno') mp.giorni.push({ giorno: 'Giorno ' + (mp.giorni.length + 1), pasti: pastiVuoti() });
          else if (b.azione === 'duplica-giorno' && gd) mp.giorni.splice(gi + 1, 0, JSON.parse(JSON.stringify(gd)));
          else if (b.azione === 'rimuovi-giorno' && gd && mp.giorni.length > 1) mp.giorni.splice(gi, 1);
          else if (b.azione === 'rinomina-giorno' && gd && (b.nomeGiorno || '').trim()) gd.giorno = b.nomeGiorno.trim().slice(0, 30);
          else if (b.azione === 'aggiungi-pasto' && gd) gd.pasti.push({ nome: 'Spuntino', alimenti: [] });
          else if (b.azione === 'rimuovi-pasto' && gd && gd.pasti.length > 1) gd.pasti.splice(pi, 1);
          else if (b.azione === 'rinomina-pasto' && ps && (b.nomePasto || '').trim()) ps.nome = b.nomePasto.trim().slice(0, 40);
          else if (b.azione === 'aggiungi-alimento' && ps && (b.alimento || '').trim()) ps.alimenti.push(mkAlimento(b.alimento, b.grammi));
          else if (b.azione === 'rimuovi-alimento' && ps && ps.alimenti[ai2]) ps.alimenti.splice(ai2, 1);
          else if (b.azione === 'grammi' && ps && ps.alimenti[ai2]) ps.alimenti[ai2] = mkAlimento(ps.alimenti[ai2].nome, b.grammi);
          saveDb(); } return redirect(res, '/trainer/clienti/' + c.id); }
        if (act === 'messaggio') { const b = await parseBody(req); if (b.testo) db.messages.push({ id: id(), clientId: c.id, da: 'trainer', testo: b.testo, data: today(), letto: false }); saveDb(); return redirect(res, '/trainer/clienti/' + c.id + '#messaggi'); }
      }
      return send(res, 404, layout('Non trovato', '<div class="card">Pagina non trovata.</div>', 'Trainer'));
    }

    if (pth.startsWith('/app')) {
      if (!s || s.role !== 'client') return redirect(res, '/cliente');
      const c = db.clients.find(x => x.id === s.clientId); if (!c) return redirect(res, '/cliente');
      if (pth === '/app' && req.method === 'GET') { const nl = nonLettiDa(c.id, 'trainer'); db.messages.forEach(x => { if (x.clientId === c.id && x.da === 'trainer') x.letto = true; }); saveDb(); return send(res, 200, clientHome(c, nl)); }
      const b = await parseBody(req);
      if (pth === '/app/allenamento') { if (b.testo) db.logs.push({ id: id(), clientId: c.id, data: today(), testo: b.testo, carichi: b.carichi || '' }); saveDb(); return redirect(res, '/app'); }
      if (pth === '/app/misure') { db.measurements.push({ id: id(), clientId: c.id, data: today(), peso: b.peso || '', massa: b.massa || '' }); saveDb(); return redirect(res, '/app'); }
      if (pth === '/app/messaggio') { if (b.testo) db.messages.push({ id: id(), clientId: c.id, da: 'cliente', testo: b.testo, data: today(), letto: false }); saveDb(); return redirect(res, '/app#messaggi'); }
      return send(res, 404, layout('Non trovato', '<div class="card">Pagina non trovata.</div>', c.nome));
    }
    return send(res, 404, layout('Non trovato', '<div class="card"><h2>Pagina non trovata</h2><p><a href="/">Torna alla home</a></p></div>', ''));
  } catch (e) { console.error(e); return send(res, 500, layout('Errore', '<div class="card"><p class="err">Errore interno del server.</p></div>', '')); }
});
if (require.main === module) server.listen(PORT, () => console.log('Schede Palestra Trainer-Clienti in ascolto sulla porta ' + PORT));
module.exports = server;
