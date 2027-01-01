-- Tanmay Dhoke portfolio CMS. Replace OWNER_EMAIL before running this migration.
begin;

create extension if not exists pgcrypto;

create table public.portfolio_owner (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique
);
alter table public.portfolio_owner enable row level security;
revoke all on public.portfolio_owner from anon, authenticated;

-- REQUIRED: replace OWNER_EMAIL with the email of an already-created Supabase Auth user.
do $owner$
declare matched_user uuid;
begin
  select id into matched_user from auth.users where lower(email) = lower('OWNER_EMAIL');
  if matched_user is null then
    raise exception 'No Supabase Auth user matches OWNER_EMAIL; create the owner account and replace the placeholder before running this migration.';
  end if;
  insert into public.portfolio_owner(user_id, email)
  select id, email from auth.users where id = matched_user
  on conflict (user_id) do update set email = excluded.email;
end
$owner$;

create or replace function public.is_owner()
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, auth
as $$
  select auth.uid() is not null
     and coalesce(auth.jwt()->>'aal', '') = 'aal2'
     and exists (select 1 from public.portfolio_owner o where o.user_id = auth.uid())
$$;
revoke all on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated;

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = pg_catalog
as $$ begin new.updated_at = now(); return new; end $$;

create table public.site_profile (
  singleton_id int primary key default 1 check (singleton_id = 1),
  hero_title text not null,
  roles text[] not null default '{}',
  tagline text not null,
  about_summary text not null,
  identity text not null,
  community text not null,
  education text not null,
  picoctf_solved int not null default 0 check (picoctf_solved >= 0),
  contact_note text not null,
  visibility text not null default 'private' check (visibility in ('public','private')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.skills (
  id uuid primary key default gen_random_uuid(), category text not null, name text not null,
  highlighted boolean not null default false, sort_order integer not null default 0,
  visibility text not null default 'private' check (visibility in ('public','private')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.projects (
  id uuid primary key default gen_random_uuid(), title text not null, tech text not null, description text not null,
  bullet_points text[] not null default '{}', tags text[] not null default '{}', url text,
  sort_order integer not null default 0,
  visibility text not null default 'private' check (visibility in ('public','private')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.experiences (
  id uuid primary key default gen_random_uuid(), year text not null, role text not null, organization text not null, period_label text,
  bullet_points text[] not null default '{}', sort_order integer not null default 0,
  visibility text not null default 'private' check (visibility in ('public','private')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.ctf_results (
  id uuid primary key default gen_random_uuid(), rank_label text not null, event text not null, subtitle text,
  sort_order integer not null default 0,
  visibility text not null default 'private' check (visibility in ('public','private')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.certifications (
  id uuid primary key default gen_random_uuid(), name text not null, issuer text not null,
  sort_order integer not null default 0,
  visibility text not null default 'private' check (visibility in ('public','private')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.contact_links (
  id uuid primary key default gen_random_uuid(), kind text not null check (kind in ('email','social')), label text not null, url text not null,
  sort_order integer not null default 0,
  visibility text not null default 'private' check (visibility in ('public','private')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.media (
  id uuid primary key default gen_random_uuid(), title text not null, description text,
  mime_type text not null check (mime_type in ('application/pdf','image/jpeg','image/png')),
  size_bytes bigint not null check (size_bytes between 0 and 10485760),
  private_path text not null, public_path text, certification_id uuid references public.certifications(id) on delete set null,
  visibility text not null default 'private' check (visibility in ('public','private')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check ((visibility = 'public' and public_path is not null) or (visibility = 'private' and public_path is null))
);

-- A public Storage object must be removed before its metadata is hidden, detached or deleted.
create or replace function public.guard_media_public_copy()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public, storage
as $media_guard$
begin
  if tg_op = 'DELETE' then
    if old.public_path is not null and exists (
      select 1 from storage.objects o where o.bucket_id='portfolio-public' and o.name=old.public_path
    ) then
      raise exception 'Remove the public Storage copy before deleting its media record.' using errcode='23514';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and old.public_path is not null
     and (new.public_path is distinct from old.public_path or new.visibility <> 'public')
     and exists (select 1 from storage.objects o where o.bucket_id='portfolio-public' and o.name=old.public_path) then
    raise exception 'Remove the public Storage copy before making its media record private or changing its path.' using errcode='23514';
  end if;
  if new.visibility='public' and new.certification_id is not null
     and not exists (select 1 from public.certifications c where c.id=new.certification_id and c.visibility='public') then
    raise exception 'A public media file must be attached only to a public certification.' using errcode='23514';
  end if;
  if tg_op = 'UPDATE' and old.visibility='public' and old.certification_id is not null
     and new.visibility='public' and new.certification_id is null then
    raise exception 'Unpublish the public media copy before detaching it from its certification.' using errcode='23514';
  end if;
  return new;
end
$media_guard$;
revoke all on function public.guard_media_public_copy() from public, anon, authenticated;
create trigger media_public_copy_guard
before insert or update or delete on public.media
for each row execute function public.guard_media_public_copy();

-- Certification visibility/deletion cannot proceed while public media metadata still points at it.
create or replace function public.guard_certification_public_media()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $cert_guard$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.media m where m.certification_id=old.id and m.visibility='public') then
      raise exception 'Unpublish attached certificate files before deleting this certification.' using errcode='23514';
    end if;
    return old;
  end if;
  if old.visibility='public' and new.visibility='private'
     and exists (select 1 from public.media m where m.certification_id=old.id and m.visibility='public') then
    raise exception 'Unpublish attached certificate files before making this certification private.' using errcode='23514';
  end if;
  return new;
end
$cert_guard$;
revoke all on function public.guard_certification_public_media() from public, anon, authenticated;
create trigger certification_public_media_guard
before update or delete on public.certifications
for each row execute function public.guard_certification_public_media();

-- Every portfolio content table is owner-managed; public readers see only explicitly public rows.
do $policies$
declare t text;
begin
  foreach t in array array['site_profile','skills','projects','experiences','ctf_results','certifications','contact_links','media'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to anon using (visibility = ''public'')', t || '_public_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (visibility = ''public'' or public.is_owner())', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_owner())', t || '_insert_owner', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_owner()) with check (public.is_owner())', t || '_update_owner', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.is_owner())', t || '_delete_owner', t);
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_updated_at', t);
  end loop;
end
$policies$;
-- Expose public-safe metadata through a view; never expose private storage paths to visitors.
revoke select on public.media from anon, authenticated;
grant select (id) on public.media to authenticated;
create or replace view public.portfolio_public_media with (security_barrier=true) as
  select id,title,description,mime_type,size_bytes,public_path,certification_id,visibility,sort_order,created_at,updated_at
  from public.media m where m.visibility='public'
    and (m.certification_id is null or exists (select 1 from public.certifications c where c.id=m.certification_id and c.visibility='public'));
grant select on public.portfolio_public_media to anon, authenticated;

-- Full media records (including private paths) are available only to an AAL2 owner via this RPC.
create or replace function public.portfolio_admin_media()
returns setof public.media
language plpgsql stable security definer
set search_path = pg_catalog, public
as $admin_media$
begin
  if not public.is_owner() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query select * from public.media order by sort_order, created_at;
end
$admin_media$;
revoke all on function public.portfolio_admin_media() from public, anon, authenticated;
grant execute on function public.portfolio_admin_media() to authenticated;

insert into public.site_profile(singleton_id,hero_title,roles,tagline,about_summary,identity,community,education,picoctf_solved,contact_note,visibility) values
(1,'Tanmay Dhoke',array['Cybersecurity Engineer','Ethical Hacker','CTF Player','Security Researcher'],
'Cyber security undergraduate who finds vulnerabilities, builds the tools to automate the search, and writes it up so it gets fixed.',
'B.Tech Cyber Security at SVPCET Nagpur (2024–2028). I learn by breaking things in CTFs, then build tools around what I learned.',
'Ethical hacker, CTF player and developer focused on vulnerability research, penetration testing and, next, exploit research and incident response.',
'Technical member at Phoenix Cybersecurity Forum, core member of OWASP Nagpur Chapter, and organizer of events like EncipherX 4.0 and Hacker Heist.',
'CGPA 7.21 through semester 3. Class XII at Priya Vidya Vihar, 2022–2024.',100,
'Open to internships and security teams working on exploit research or incident response.','public');

insert into public.skills(category,name,highlighted,sort_order,visibility) values
('Cybersecurity','VAPT',false,1,'public'),('Cybersecurity','CVE research',false,2,'public'),('Cybersecurity','Traffic analysis',false,3,'public'),
('Offensive security','Metasploit',false,4,'public'),('Offensive security','Hydra',false,5,'public'),('Offensive security','SQLmap',false,6,'public'),('Offensive security','Nikto',false,7,'public'),
('Web security','Burp Suite',true,8,'public'),('Web security','OWASP ZAP',false,9,'public'),('Web security','IDOR',false,10,'public'),('Web security','Web exploitation',false,11,'public'),
('Reverse engineering','Ghidra',true,12,'public'),('Reverse engineering','x64dbg',false,13,'public'),('Reverse engineering','Binary analysis',false,14,'public'),
('Digital forensics','Autopsy',false,15,'public'),('Digital forensics','FTK Imager',false,16,'public'),
('Cryptography','ASCON-128',true,17,'public'),('Cryptography','AEAD',false,18,'public'),('Cryptography','Hashcat',false,19,'public'),('Cryptography','John the Ripper',false,20,'public'),
('AI / ML','Cisco AI & Cybersecurity',false,22,'public'),
('Programming','Python',true,23,'public'),('Programming','C',false,24,'public'),('Programming','C++',false,25,'public'),
('Cloud / infra','Linux',false,26,'public'),('Cloud / infra','Wireless',false,27,'public'),
('Security tools','Nmap',true,28,'public'),('Security tools','Wireshark',true,29,'public'),('Security tools','Burp Suite',true,30,'public'),('Security tools','Metasploit',false,31,'public');

insert into public.projects(title,tech,description,bullet_points,tags,url,sort_order,visibility) values
('ApexRecon','Advanced reconnaissance tool','I built ApexRecon to automate the first stage of an authorized penetration test, from identifying assets to organizing the findings.',array['Finds subdomains and identifies live hosts.','Identifies web technologies across the approved scope.','Organizes scan results into a structured overview of the attack surface.'],array['Reconnaissance','Enumeration','Automation'],'https://github.com/v0idR31gn/APEXRECON',1,'public'),
('NeuroShield','Security testing platform','I built an interactive prototype to review prompts and AI responses for security risks before they reach an application.',array['Flags prompt injection, jailbreak attempts and sensitive information leakage.','Uses rules to classify risk and explain each finding.','Displays scan results and detailed reports in a single dashboard.'],array['AI security','LLM testing','Risk analysis'],'https://github.com/v0idR31gn/NeuroSheild',2,'public');

insert into public.experiences(year,role,organization,period_label,bullet_points,sort_order,visibility) values
('2026','Director – Professional Services','Rotaract Club of SVPCET',null,array['Led teams and coordinated projects, events, and stakeholder collaboration','Managed execution, delegation, and operational workflows'],1,'public'),
('2026','Core Member','OWASP Nagpur Chapter',null,array['Organize and take part in connect sessions with the local security community','Network with practitioners, students and fellow CTF players'],2,'public'),
('2025','Core Technical Member','Phoenix Cybersecurity Forum',null,array['Organized cybersecurity workshops, CTFs, and technical events','Designed challenges in web security, cryptography, forensics, and reverse engineering','Supported participants with technical guidance and troubleshooting'],3,'public'),
('2025','Cyber Security Intern','Edunet Foundation','Jan–Feb 2025',array['Web and network penetration testing with Burp Suite, Nmap and Wireshark','Found and validated vulnerabilities through CVE research, traffic analysis and exploitation','Wrote structured VAPT reports'],4,'public');

insert into public.ctf_results(rank_label,event,subtitle,sort_order,visibility) values
('1st','Hacker Heist CTF','',1,'public'),('2nd','Catch The Criminal','HackFusion 3.0',2,'public'),('3rd','CTF at VNIT Nagpur','',3,'public'),('4th','VishwaCTF 2025','',4,'public'),('5th','Signal CTF','Upsurge 2k25',5,'public'),('6th','ICYS 2025 Cyber Security Summit & CTF','',6,'public'),('8th','Ciphathon','National CTF at MIT Pune',7,'public');
insert into public.certifications(name,issuer,sort_order,visibility) values
('Computer Networks and Internet Protocol','NPTEL',1,'public'),('AI & Cybersecurity','Cisco',2,'public'),('Tata Cybersecurity Simulation','Forage',3,'public'),('Mastercard Simulation','Forage',4,'public'),('Ethical Hacking','Skilligence',5,'public'),('Linux, Wireless, Cryptography','Cybrary',6,'public'),('Pre-Security Path','TryHackMe',7,'public');
insert into public.contact_links(kind,label,url,sort_order,visibility) values
('email','tanmayd1705@gmail.com','tanmayd1705@gmail.com',1,'public'),('social','GitHub','https://github.com/v0idR31gn',2,'public'),('social','LinkedIn','https://linkedin.com/in/tanmay-dhoke-793926337',3,'public');

-- Storage buckets: 10 MiB, allow-listed certificate formats only.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
('portfolio-private','portfolio-private',false,10485760,array['application/pdf','image/jpeg','image/png']),
('portfolio-public','portfolio-public',true,10485760,array['application/pdf','image/jpeg','image/png'])
on conflict (id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy portfolio_private_owner_read on storage.objects for select to authenticated using (bucket_id='portfolio-private' and public.is_owner());
create policy portfolio_private_owner_insert on storage.objects for insert to authenticated with check (bucket_id='portfolio-private' and public.is_owner());
create policy portfolio_private_owner_update on storage.objects for update to authenticated using (bucket_id='portfolio-private' and public.is_owner()) with check (bucket_id='portfolio-private' and public.is_owner());
create policy portfolio_private_owner_delete on storage.objects for delete to authenticated using (bucket_id='portfolio-private' and public.is_owner());
create policy portfolio_public_owner_list on storage.objects for select to authenticated using (bucket_id='portfolio-public' and public.is_owner());
create policy portfolio_public_owner_insert on storage.objects for insert to authenticated with check (bucket_id='portfolio-public' and public.is_owner());
create policy portfolio_public_owner_update on storage.objects for update to authenticated using (bucket_id='portfolio-public' and public.is_owner()) with check (bucket_id='portfolio-public' and public.is_owner());
create policy portfolio_public_owner_delete on storage.objects for delete to authenticated using (bucket_id='portfolio-public' and public.is_owner());

commit;
