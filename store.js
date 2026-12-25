// Stockage des plats. Version d'essai : sur ce téléphone (IndexedDB).
// L'étape suivante remplacera ces 4 fonctions par Supabase (même interface).
const DB = 'menu3d', ST = 'plats';
function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(ST, mode); const s = t.objectStore(ST); const out = fn(s);
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error);
  });
}
export const store = {
  async save(plat, glb, photo) { return tx('readwrite', s => s.put({ ...plat, glb, photo })); },
  async update(plat) { const cur = await this.get(plat.id); return tx('readwrite', s => s.put({ ...cur, ...plat })); },
  async get(id) { return tx('readonly', s => s.get(id)); },
  async list() { const all = await tx('readonly', s => s.getAll()); return (all || []).sort((a, b) => (b.cree || '').localeCompare(a.cree || '')); },
};
