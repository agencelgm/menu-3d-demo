// Stockage des plats.
// - Mode « en ligne » : le programme Cloudflare (config.js → API).
// - Mode « essai » : sur ce téléphone (IndexedDB).
import { API } from './config.js';
export const apiBase = (localStorage.getItem('menu3d_api') || API || '').replace(/\/+$/, '');
export function setApi(u) { localStorage.setItem('menu3d_api', (u || '').trim()); }
const SES = 'menu3d_session';
export const session = { get: () => localStorage.getItem(SES) || '', set: t => localStorage.setItem(SES, t), clear: () => localStorage.removeItem(SES) };

/* ---------------- local (IndexedDB) ---------------- */
const DB = 'menu3d', ST = 'plats';
function idb() { return new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function tx(mode, fn) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction(ST, mode); const req = fn(t.objectStore(ST)); t.oncomplete = () => res(req && 'result' in req ? req.result : undefined); t.onerror = () => rej(t.error); }); }
const cfgL = () => JSON.parse(localStorage.getItem('menu3d_cfg') || '{}');
const withUrls = d => d && ({ ...d, glbUrl: d.glb ? URL.createObjectURL(d.glb) : null, photoUrl: d.photo ? URL.createObjectURL(d.photo) : null });
const local = {
  mode: 'local',
  async moi() { return { restaurant: { id: 'local', nom: cfgL().nom || 'Mon restaurant' }, jeton_hf: !!cfgL().tok }; },
  async saveRestaurant(r) { const c = cfgL(); c.nom = r.nom; localStorage.setItem('menu3d_cfg', JSON.stringify(c)); },
  hfToken() { return cfgL().tok || ''; },
  setHfToken(t) { const c = cfgL(); c.tok = t; localStorage.setItem('menu3d_cfg', JSON.stringify(c)); },
  async save(plat, glb, photo) { plat.id = 'p' + Date.now(); await tx('readwrite', s => s.put({ ...plat, glb, photo })); },
  async update(plat) { const cur = await tx('readonly', s => s.get(plat.id)); await tx('readwrite', s => s.put({ ...cur, ...plat })); },
  async list() { const all = await tx('readonly', s => s.getAll()); return (all || []).sort((a, b) => (b.cree || '').localeCompare(a.cree || '')).map(withUrls); },
  async menu() { const l = (await this.list()).filter(d => d.statut === 'pret'); l.resto = { nom: cfgL().nom }; return l; },
  async vue() {},
};

/* ---------------- en ligne (Cloudflare) ---------------- */
async function api(path, opt = {}) {
  const h = { ...(opt.headers || {}) }; const t = session.get(); if (t) h.Authorization = 'Bearer ' + t;
  if (opt.json !== undefined) { h['Content-Type'] = 'application/json'; opt.body = JSON.stringify(opt.json); }
  const r = await fetch(apiBase + path, { ...opt, headers: h });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && t && !path.startsWith('/api/connexion')) session.clear();
  if (!r.ok) { const e = new Error(d.error || ('Erreur ' + r.status)); e.status = r.status; throw e; }
  return d;
}
const fileUrl = k => apiBase + '/f/' + k;
const cloud = {
  mode: 'cloud',
  async signIn(email, motdepasse) { session.set((await api('/api/connexion', { method: 'POST', json: { email, motdepasse } })).session); },
  async signUp(email, motdepasse, nom, invitation) { session.set((await api('/api/inscription', { method: 'POST', json: { email, motdepasse, nom, invitation } })).session); },
  signOut() { session.clear(); },
  async moi() { if (!session.get()) return null; try { return await api('/api/moi'); } catch (e) { if (e.status === 401) return null; throw e; } },
  async saveRestaurant(r) { await api('/api/moi', { method: 'PATCH', json: r }); },
  async invitation() { return (await api('/api/invitations', { method: 'POST' })).code; },
  hfToken() { return ''; }, setHfToken() {},
  async save(plat, glb, photo) {
    const fd = new FormData(); fd.append('meta', JSON.stringify(plat)); fd.append('glb', glb, 'plat.glb'); if (photo) fd.append('photo', photo, 'photo.jpg');
    plat.id = (await api('/api/plats', { method: 'POST', body: fd })).id;
  },
  async update(plat) { await api('/api/plats/' + plat.id, { method: 'PATCH', json: { statut: plat.statut } }); },
  async remove(id) { await api('/api/plats/' + id, { method: 'DELETE' }); },
  async list() { const rid = (await this.moi())?.restaurant?.id; return (await api('/api/plats')).plats.map(d => ({ ...d, glbUrl: fileUrl(`${rid}/${d.id}.glb`), photoUrl: fileUrl(`${rid}/${d.id}.jpg`) })); },
  async menu(rid) { const d = await api('/api/menu/' + encodeURIComponent(rid)); const l = d.plats.map(p => ({ ...p, glbUrl: fileUrl(`${rid}/${p.id}.glb`), photoUrl: fileUrl(`${rid}/${p.id}.jpg`) })); l.resto = d.restaurant; return l; },
  async vue(id) { try { await fetch(apiBase + '/api/vue/' + id, { method: 'POST' }); } catch {} },
};

export const store = apiBase ? cloud : local;

// Adresses du service 3D : par le programme Cloudflare (jeton caché) ou en direct.
const SPACE = 'https://trellis-community-trellis.hf.space';
export const hf = apiBase ? {
  config: apiBase + '/api/hf/config', upload: apiBase + '/api/hf/upload', join: apiBase + '/api/hf/join',
  data: s => apiBase + '/api/hf/data?session_hash=' + s, file: p => apiBase + '/api/hf/file?p=' + encodeURIComponent(p),
  headers: (x = {}) => ({ ...x, Authorization: 'Bearer ' + session.get() }),
} : {
  config: SPACE + '/config', upload: SPACE + '/gradio_api/upload', join: SPACE + '/gradio_api/queue/join',
  data: s => SPACE + '/gradio_api/queue/data?session_hash=' + s, file: p => SPACE + '/gradio_api/file=' + p,
  headers: (x = {}) => { const t = local.hfToken(); return t ? { ...x, Authorization: 'Bearer ' + t } : x; },
};
