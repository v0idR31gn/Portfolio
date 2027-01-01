insert into public.contact_links(kind,label,url,sort_order,visibility)
select 'social','Linktree','https://linktr.ee/tanmaydhoke',4,'public'
where not exists (select 1 from public.contact_links where rtrim(url,'/')='https://linktr.ee/tanmaydhoke');
