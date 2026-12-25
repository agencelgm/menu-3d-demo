// Stockage des plats.
// - Mode « en ligne » : Supabase (si config.js ou les réglages du portail donnent l'adresse et la clé publique).
// - Mode « essai » : sur ce téléphone (IndexedDB).
import { SUPABASE } from './config.js';

const LS = 'menu3d_supa';
function supaConf() {
  // Le lien du menu (QR code) porte l'adresse et la clé publique après le # (jamais envoyé aux serveurs).
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('s') && h.get('k')) return { url: 'https://' + h.get('s') + '.supabase.co', key: h.get('k') };
  const o = JSON.parse(localStorage.getItem(LS) || '{}');
  return { url: (o.url || SUPABASE.url || '').replace(/\/+$/, ''), key: o.key || SUPABASE.key || '', fromConfig: !o.url && !!SUPABASE.url };
}
export function setSupaConf(url, key) { localStorage.setItem(LS, JSON.stringify({ url: url.trim(), key: key.trim() })); }
export function getSupaConf() { return supaConf(); }

/* ---------------- local (IndexedDB) ---------------- */
const DB = 'menu3d', ST = 'plats';
function idb() { return new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function tx(mode, fn) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction(ST, mode); const req = fn(t.objectStore(ST)); t.oncomplete = () => res(req && 'result' in req ? req.result : undefined); t.onerror = () => rej(t.error); }); }
const withUrls = d => d && ({ ...d, glbUrl: d.glb ? URL.createObjectURL(d.glb) : null, photoUrl: d.photo ? URL.createObjectURL(d.photo) : null });
const local = {
  mode: 'local',
  async user() { return null; }, async restaurant() { return { id: 'local', nom: JSON.parse(localStorage.getItem('menu3d_cfg') || '{}').nom || 'Mon restaurant' }; },
  async getToken() { return JSON.parse(localStorage.getItem('menu3d_cfg') || '{}').tok || ''; },
  async setToken(t) { const c = JSON.parse(localStorage.getItem('menu3d_cfg') || '{}'); c.tok = t; localStorage.setItem('menu3d_cfg', JSON.stringify(c)); },
  async saveRestaurant(r) { const c = JSON.parse(localStorage.getItem('menu3d_cfg') || '{}'); c.nom = r.nom; localStorage.setItem('menu3d_cfg', JSON.stringify(c)); },
  async save(plat, glb, photo) { await tx('readwrite', s => s.put({ ...plat, id: plat.id || 'p' + Date.now(), glb, photo })); },
  async update(plat) { const cur = await tx('readonly', s => s.get(plat.id)); await tx('readwrite', s => s.put({ ...cur, ...plat })); },
  async list() { const all = await tx('readonly', s => s.getAll()); return (all || []).sort((a, b) => (b.cree || '').localeCompare(a.cree || '')).map(withUrls); },
  async menu() { return (await this.list()).filter(d => d.statut === 'pret'); },
  async vue() {},
};

/* ---------------- en ligne (Supabase) ---------------- */
let sb = null, resto = null;
async function client() {
  if (sb) return sb;
  const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
  const c = supaConf(); sb = createClient(c.url, c.key, { auth: { persistSession: true, autoRefreshToken: true } });
  return sb;
}
const pub = path => path ? `${supaConf().url}/storage/v1/object/public/plats/${path}` : null;
const mapRow = d => ({ ...d, glbUrl: pub(d.glb_path), photoUrl: pub(d.photo_path) });
const cloud = {
  mode: 'cloud',
  async user() { const s = await client(); const { data } = await s.auth.getUser(); return data.user || null; },
  async signIn(email, password) { const s = await client(); const { error } = await s.auth.signInWithPassword({ email, password }); if (error) throw new Error(error.message); },
  async signUp(email, password) { const s = await client(); const { data, error } = await s.auth.signUp({ email, password }); if (error) throw new Error(error.message); return !!data.session; },
  async signOut() { const s = await client(); await s.auth.signOut(); resto = null; },
  async restaurant() {
    if (resto) return resto; const s = await client(); const u = await this.user(); if (!u) return null;
    let { data, error } = await s.from('restaurants').select('*').eq('owner', u.id).limit(1);
    if (error) throw new Error(error.message);
    if (!data.length) { const r = await s.from('restaurants').insert({ nom: 'Mon restaurant' }).select().single(); if (r.error) throw new Error(r.error.message); data = [r.data]; }
    return (resto = data[0]);
  },
  async saveRestaurant(r) { const s = await client(); const me = await this.restaurant(); const { error } = await s.from('restaurants').update({ nom: r.nom, whatsapp: r.whatsapp ?? me.whatsapp, tables: r.tables ?? me.tables }).eq('id', me.id); if (error) throw new Error(error.message); Object.assign(me, r); },
  async getToken() { const s = await client(); const me = await this.restaurant(); if (!me) return ''; const { data } = await s.from('secrets').select('hf_token').eq('restaurant_id', me.id).maybeSingle(); return data?.hf_token || ''; },
  async setToken(t) { const s = await client(); const me = await this.restaurant(); const { error } = await s.from('secrets').upsert({ restaurant_id: me.id, hf_token: t }); if (error) throw new Error(error.message); },
  async save(plat, glb, photo) {
    const s = await client(); const me = await this.restaurant(); const id = crypto.randomUUID();
    const g = `${me.id}/${id}.glb`, p = `${me.id}/${id}.jpg`;
    let r = await s.storage.from('plats').upload(g, glb, { contentType: 'model/gltf-binary', upsert: true }); if (r.error) throw new Error('Enregistrement du fichier 3D : ' + r.error.message);
    r = await s.storage.from('plats').upload(p, photo, { contentType: 'image/jpeg', upsert: true }); if (r.error) throw new Error('Enregistrement de la photo : ' + r.error.message);
    const row = { id, restaurant_id: me.id, nom: plat.nom, prix: plat.prix, categorie: plat.categorie, taille: plat.taille, description: plat.description, statut: plat.statut, glb_path: g, photo_path: p };
    const ins = await s.from('plats').insert(row); if (ins.error) throw new Error(ins.error.message);
    plat.id = id;
  },
  async update(plat) { const s = await client(); const { error } = await s.from('plats').update({ statut: plat.statut }).eq('id', plat.id); if (error) throw new Error(error.message); },
  async list() { const s = await client(); const me = await this.restaurant(); const { data, error } = await s.from('plats').select('*').eq('restaurant_id', me.id).order('cree', { ascending: false }); if (error) throw new Error(error.message); return data.map(mapRow); },
  async menu(rid) { const s = await client(); const [{ data: r }, { data, error }] = await Promise.all([s.from('restaurants').select('nom,whatsapp').eq('id', rid).maybeSingle(), s.from('plats').select('*').eq('restaurant_id', rid).eq('statut', 'pret').order('categorie')]); if (error) throw new Error(error.message); return Object.assign(data.map(mapRow), { resto: r }); },
  async vue(id) { try { const s = await client(); await s.rpc('vue_plat', { p: id }); } catch {} },
};

const c = supaConf();
export const store = c.url && c.key ? cloud : local;
