// Menu 3D : programme Cloudflare (Worker) gratuit.
// - Enregistre les restaurants, les plats et leurs fichiers (base D1, liaison « DB »).
// - Garde le jeton Hugging Face caché (secret « HF_TOKEN ») et relaie les appels à TRELLIS.
// - Sert le menu public et les fichiers 3D (le trafic Cloudflare est gratuit).
// Aucune autre configuration : les tables se créent toutes seules au premier appel.

const SPACE = 'https://trellis-community-trellis.hf.space';
const MAX_FILE = 1_800_000; // une ligne D1 fait 2 Mo au plus
const SESSION_DAYS = 30;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  'Access-Control-Max-Age': '86400',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });
const fail = (msg, status = 400) => json({ error: msg }, status);

/* ---------------- base ---------------- */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS reglages (cle TEXT PRIMARY KEY, valeur TEXT)`,
  `CREATE TABLE IF NOT EXISTS restaurants (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, mdp TEXT NOT NULL, sel TEXT NOT NULL, nom TEXT NOT NULL DEFAULT 'Mon restaurant', whatsapp TEXT, admin INTEGER NOT NULL DEFAULT 0, cree TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS invitations (code TEXT PRIMARY KEY, cree_par TEXT, utilise_par TEXT, cree TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS plats (id TEXT PRIMARY KEY, restaurant_id TEXT NOT NULL, nom TEXT NOT NULL, prix TEXT, categorie TEXT NOT NULL DEFAULT 'Plats', taille INTEGER NOT NULL DEFAULT 26, description TEXT, statut TEXT NOT NULL DEFAULT 'a_valider', vues INTEGER NOT NULL DEFAULT 0, cree TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS plats_resto ON plats(restaurant_id, statut)`,
  `CREATE TABLE IF NOT EXISTS fichiers (cle TEXT PRIMARY KEY, type TEXT NOT NULL, donnees BLOB NOT NULL)`,
];
let ready = false;
async function init(env) {
  if (ready) return;
  await env.DB.batch(SCHEMA.map(s => env.DB.prepare(s)));
  ready = true;
}
async function secret(env) {
  let row = await env.DB.prepare(`SELECT valeur FROM reglages WHERE cle='session'`).first();
  if (!row) {
    const v = b64(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.prepare(`INSERT OR IGNORE INTO reglages (cle, valeur) VALUES ('session', ?)`).bind(v).run();
    row = await env.DB.prepare(`SELECT valeur FROM reglages WHERE cle='session'`).first();
  }
  return row.valeur;
}

/* ---------------- outils ---------------- */
const enc = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const id = () => b64(crypto.getRandomValues(new Uint8Array(12)));
async function hashPw(pw, sel) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(sel), iterations: 5000 }, key, 256);
  return b64(bits);
}
async function hmac(env, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(await secret(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
async function newSession(env, rid) {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  return `${rid}.${exp}.${await hmac(env, rid + '.' + exp)}`;
}
async function who(req, env) {
  const t = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const [rid, exp, sig] = t.split('.');
  if (!rid || !exp || !sig || Number(exp) < Date.now()) return null;
  if (sig !== await hmac(env, rid + '.' + exp)) return null;
  return await env.DB.prepare(`SELECT id, email, nom, whatsapp, admin FROM restaurants WHERE id=?`).bind(rid).first();
}
const now = () => new Date().toISOString();

/* ---------------- relais TRELLIS (Hugging Face) ---------------- */
function hfHeaders(env, extra = {}) {
  const h = { ...extra };
  if (env.HF_TOKEN) h.Authorization = 'Bearer ' + env.HF_TOKEN;
  return h;
}
async function relay(req, env, url) {
  const p = url.pathname.replace('/api/hf', '');
  let target, init = { method: req.method, headers: {} };
  if (p === '/config') target = SPACE + '/config';
  else if (p === '/upload') { target = SPACE + '/gradio_api/upload'; init.body = req.body; init.headers['Content-Type'] = req.headers.get('Content-Type'); }
  else if (p === '/join') { target = SPACE + '/gradio_api/queue/join'; init.body = await req.text(); init.headers['Content-Type'] = 'application/json'; }
  else if (p === '/data') target = SPACE + '/gradio_api/queue/data?session_hash=' + encodeURIComponent(url.searchParams.get('session_hash') || '');
  else if (p === '/file') { const f = url.searchParams.get('p') || ''; if (!/^\/tmp\/gradio\//.test(f)) return fail('Fichier refusé'); target = SPACE + '/gradio_api/file=' + f; }
  else return fail('Inconnu', 404);
  init.headers = hfHeaders(env, init.headers);
  const r = await fetch(target, init);
  const h = new Headers(CORS);
  for (const k of ['Content-Type', 'Content-Length', 'Cache-Control']) if (r.headers.get(k)) h.set(k, r.headers.get(k));
  return new Response(r.body, { status: r.status, headers: h });
}

/* ---------------- routes ---------------- */
export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      await init(env);

      // Fichiers (3D et photos), publics
      if (path.startsWith('/f/') && req.method === 'GET') {
        const cle = decodeURIComponent(path.slice(3));
        const row = await env.DB.prepare(`SELECT type, donnees FROM fichiers WHERE cle=?`).bind(cle).first();
        if (!row) return new Response('Introuvable', { status: 404, headers: CORS });
        return new Response(new Uint8Array(row.donnees), { headers: { ...CORS, 'Content-Type': row.type, 'Cache-Control': 'public, max-age=31536000, immutable' } });
      }

      // Menu public d'un restaurant
      let m = path.match(/^\/api\/menu\/([\w-]+)$/);
      if (m && req.method === 'GET') {
        const r = await env.DB.prepare(`SELECT id, nom, whatsapp FROM restaurants WHERE id=?`).bind(m[1]).first();
        if (!r) return fail('Restaurant introuvable', 404);
        const { results } = await env.DB.prepare(`SELECT id, nom, prix, categorie, taille, description FROM plats WHERE restaurant_id=? AND statut='pret' ORDER BY categorie, cree`).bind(m[1]).all();
        return json({ restaurant: r, plats: results });
      }
      m = path.match(/^\/api\/vue\/([\w-]+)$/);
      if (m && req.method === 'POST') { await env.DB.prepare(`UPDATE plats SET vues = vues + 1 WHERE id=? AND statut='pret'`).bind(m[1]).run(); return json({ ok: true }); }

      // Comptes
      if (path === '/api/inscription' && req.method === 'POST') {
        const { email, motdepasse, nom, invitation } = await req.json();
        if (!email || !motdepasse || motdepasse.length < 8) return fail('Il faut un e-mail et un mot de passe d\'au moins 8 caractères.');
        const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM restaurants`).first();
        const premier = n.n === 0;
        if (!premier) {
          const inv = await env.DB.prepare(`SELECT code FROM invitations WHERE code=? AND utilise_par IS NULL`).bind(invitation || '').first();
          if (!inv) return fail('Code d\'invitation manquant ou déjà utilisé. Demandez-en un à LGM.', 403);
        }
        const rid = id(), sel = id();
        try {
          await env.DB.prepare(`INSERT INTO restaurants (id, email, mdp, sel, nom, admin, cree) VALUES (?,?,?,?,?,?,?)`).bind(rid, email.trim().toLowerCase(), await hashPw(motdepasse, sel), sel, (nom || 'Mon restaurant').trim(), premier ? 1 : 0, now()).run();
        } catch { return fail('Un compte existe déjà avec cet e-mail.'); }
        if (!premier) await env.DB.prepare(`UPDATE invitations SET utilise_par=? WHERE code=?`).bind(rid, invitation).run();
        return json({ session: await newSession(env, rid) });
      }
      if (path === '/api/connexion' && req.method === 'POST') {
        const { email, motdepasse } = await req.json();
        const r = await env.DB.prepare(`SELECT id, mdp, sel FROM restaurants WHERE email=?`).bind((email || '').trim().toLowerCase()).first();
        if (!r || r.mdp !== await hashPw(motdepasse || '', r.sel)) return fail('E-mail ou mot de passe incorrect.', 401);
        return json({ session: await newSession(env, r.id) });
      }

      // Tout le reste demande d'être connecté
      const me = await who(req, env);
      if (!me) return fail('Connexion nécessaire.', 401);

      if (path.startsWith('/api/hf/')) return await relay(req, env, url);

      if (path === '/api/moi' && req.method === 'GET') return json({ restaurant: me, jeton_hf: !!env.HF_TOKEN });
      if (path === '/api/moi' && req.method === 'PATCH') {
        const b = await req.json();
        await env.DB.prepare(`UPDATE restaurants SET nom=COALESCE(?, nom), whatsapp=COALESCE(?, whatsapp) WHERE id=?`).bind(b.nom ?? null, b.whatsapp ?? null, me.id).run();
        return json({ ok: true });
      }
      if (path === '/api/invitations' && req.method === 'POST') {
        if (!me.admin) return fail('Réservé à LGM.', 403);
        const code = id().slice(0, 8).toUpperCase();
        await env.DB.prepare(`INSERT INTO invitations (code, cree_par, cree) VALUES (?,?,?)`).bind(code, me.id, now()).run();
        return json({ code });
      }

      if (path === '/api/plats' && req.method === 'GET') {
        const { results } = await env.DB.prepare(`SELECT id, nom, prix, categorie, taille, description, statut, vues, cree FROM plats WHERE restaurant_id=? ORDER BY cree DESC`).bind(me.id).all();
        return json({ plats: results });
      }
      if (path === '/api/plats' && req.method === 'POST') {
        const form = await req.formData();
        const meta = JSON.parse(form.get('meta') || '{}');
        const glb = form.get('glb'), photo = form.get('photo');
        if (!meta.nom || !glb) return fail('Il manque le nom ou le fichier 3D.');
        const g = new Uint8Array(await glb.arrayBuffer());
        const ph = photo ? new Uint8Array(await photo.arrayBuffer()) : null;
        if (g.byteLength > MAX_FILE || (ph && ph.byteLength > MAX_FILE)) return fail('Fichier trop lourd (1,8 Mo au plus).');
        const pid = id();
        const stmts = [
          env.DB.prepare(`INSERT INTO fichiers (cle, type, donnees) VALUES (?,?,?)`).bind(`${me.id}/${pid}.glb`, 'model/gltf-binary', g),
          env.DB.prepare(`INSERT INTO plats (id, restaurant_id, nom, prix, categorie, taille, description, statut, cree) VALUES (?,?,?,?,?,?,?,?,?)`).bind(pid, me.id, meta.nom, meta.prix || null, meta.categorie || 'Plats', Number(meta.taille) || 26, meta.description || null, meta.statut === 'pret' ? 'pret' : 'a_valider', now()),
        ];
        if (ph) stmts.push(env.DB.prepare(`INSERT INTO fichiers (cle, type, donnees) VALUES (?,?,?)`).bind(`${me.id}/${pid}.jpg`, 'image/jpeg', ph));
        await env.DB.batch(stmts);
        return json({ id: pid });
      }
      m = path.match(/^\/api\/plats\/([\w-]+)$/);
      if (m && req.method === 'PATCH') {
        const b = await req.json();
        const statut = ['a_valider', 'pret', 'masque'].includes(b.statut) ? b.statut : null;
        await env.DB.prepare(`UPDATE plats SET statut=COALESCE(?, statut), nom=COALESCE(?, nom), prix=COALESCE(?, prix), description=COALESCE(?, description) WHERE id=? AND restaurant_id=?`).bind(statut, b.nom ?? null, b.prix ?? null, b.description ?? null, m[1], me.id).run();
        return json({ ok: true });
      }
      if (m && req.method === 'DELETE') {
        await env.DB.batch([
          env.DB.prepare(`DELETE FROM plats WHERE id=? AND restaurant_id=?`).bind(m[1], me.id),
          env.DB.prepare(`DELETE FROM fichiers WHERE cle IN (?, ?)`).bind(`${me.id}/${m[1]}.glb`, `${me.id}/${m[1]}.jpg`),
        ]);
        return json({ ok: true });
      }
      return fail('Inconnu', 404);
    } catch (e) {
      return fail('Erreur du serveur : ' + (e.message || e), 500);
    }
  },
};
