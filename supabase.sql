-- Menu 3D : mise en place Supabase (à coller une seule fois dans SQL Editor → Run)
-- Restaurants, plats, jeton Hugging Face caché, stockage des fichiers.

create table if not exists public.restaurants (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nom text not null default 'Mon restaurant',
  whatsapp text,
  tables int not null default 6,
  cree timestamptz not null default now()
);

-- Le jeton Hugging Face est dans une table à part : seul le restaurant connecté le lit.
create table if not exists public.secrets (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  hf_token text
);

create table if not exists public.plats (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  nom text not null,
  prix text,
  categorie text not null default 'Plats',
  taille int not null default 26,
  description text,
  statut text not null default 'a_valider' check (statut in ('a_valider','pret','masque')),
  glb_path text,
  photo_path text,
  vues int not null default 0,
  cree timestamptz not null default now()
);
create index if not exists plats_resto on public.plats(restaurant_id, statut);

alter table public.restaurants enable row level security;
alter table public.secrets enable row level security;
alter table public.plats enable row level security;

-- Restaurants : tout le monde voit le nom (pour le menu), seul le propriétaire modifie.
drop policy if exists resto_lire on public.restaurants;
create policy resto_lire on public.restaurants for select using (true);
drop policy if exists resto_creer on public.restaurants;
create policy resto_creer on public.restaurants for insert to authenticated with check (owner = auth.uid());
drop policy if exists resto_modifier on public.restaurants;
create policy resto_modifier on public.restaurants for update to authenticated using (owner = auth.uid());

-- Secrets : seulement le propriétaire du restaurant.
drop policy if exists secrets_proprio on public.secrets;
create policy secrets_proprio on public.secrets for all to authenticated
  using (exists (select 1 from public.restaurants r where r.id = restaurant_id and r.owner = auth.uid()))
  with check (exists (select 1 from public.restaurants r where r.id = restaurant_id and r.owner = auth.uid()));

-- Plats : les clients voient les plats validés ; le restaurant gère tous les siens.
drop policy if exists plats_menu on public.plats;
create policy plats_menu on public.plats for select using (statut = 'pret');
drop policy if exists plats_proprio on public.plats;
create policy plats_proprio on public.plats for all to authenticated
  using (exists (select 1 from public.restaurants r where r.id = restaurant_id and r.owner = auth.uid()))
  with check (exists (select 1 from public.restaurants r where r.id = restaurant_id and r.owner = auth.uid()));

-- Compteur de vues (statistiques) : appelable par tous, n'ajoute que 1.
create or replace function public.vue_plat(p uuid) returns void
language sql security definer set search_path = public as $$
  update public.plats set vues = vues + 1 where id = p and statut = 'pret';
$$;
grant execute on function public.vue_plat(uuid) to anon, authenticated;

-- Stockage : dossier « plats », lecture publique, écriture dans le dossier de son restaurant.
insert into storage.buckets (id, name, public) values ('plats', 'plats', true)
  on conflict (id) do update set public = true;
drop policy if exists plats_fichiers_ecrire on storage.objects;
create policy plats_fichiers_ecrire on storage.objects for insert to authenticated
  with check (bucket_id = 'plats' and exists (select 1 from public.restaurants r where r.id::text = (storage.foldername(name))[1] and r.owner = auth.uid()));
drop policy if exists plats_fichiers_maj on storage.objects;
create policy plats_fichiers_maj on storage.objects for update to authenticated
  using (bucket_id = 'plats' and exists (select 1 from public.restaurants r where r.id::text = (storage.foldername(name))[1] and r.owner = auth.uid()));
drop policy if exists plats_fichiers_suppr on storage.objects;
create policy plats_fichiers_suppr on storage.objects for delete to authenticated
  using (bucket_id = 'plats' and exists (select 1 from public.restaurants r where r.id::text = (storage.foldername(name))[1] and r.owner = auth.uid()));
