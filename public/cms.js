/* Public portfolio CMS integration. RLS is the authorization boundary. */
(() => {
  const config = window.PORTFOLIO_CONFIG || {};
  const supabaseUrl = String(config.supabaseUrl || '').trim();
  const publishableKey = String(config.supabasePublishableKey || '').trim();
  const hasAnyConfig = Boolean(supabaseUrl || publishableKey);
  const validConfig = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl)
    && /^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)
    && Boolean(window.supabase?.createClient);
  const setStatus = (text) => {
    const status = document.querySelector('#hero .st');
    if (!status) return;
    let dot = status.querySelector('i');
    if (!dot) dot = document.createElement('i');
    status.replaceChildren(dot, document.createTextNode(text));
  };
  const lockBundledContent = () => {
    window.__portfolioCmsReady = true;
    window.__portfolioCmsRoles = [];
    window.__portfolioCmsAbout = '';
    window.__portfolioCmsSkills = '';
    window.__portfolioCmsProjects = '';
    window.__portfolioCmsExperience = '';
    window.__portfolioCmsContact = '';
    ['#hero h1', '#role', '#heroTagline', '#about', '#skills', '#projects', '#experience', '#achievements', '#certs', '#contact', '#footerIdentity']
      .forEach((selector) => { const item = document.querySelector(selector); if (item) item.hidden = true; });
    ['#about', '#skills', '#projects', '#experience', '#achievements', '#certs', '#contact']
      .forEach((hash) => { const link = document.querySelector(`#nav a[href="${hash}"]`); if (link) link.hidden = true; });
  };
  if (!hasAnyConfig) return; // Blank config intentionally leaves the original static portfolio intact.
  if (!validConfig) {
    lockBundledContent();
    setStatus('CMS CONFIG ERROR · CONTENT HIDDEN');
    console.warn('Supabase configuration is incomplete or invalid; bundled portfolio data stays hidden.');
    return;
  }

  const db = window.supabase.createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const publicHref = (value) => {
    try { const url = new URL(String(value || '')); return url.protocol === 'https:' ? url.href : ''; }
    catch { return ''; }
  };
  const tags = (items) => (items || []).map((tag) => `<span>${esc(tag)}</span>`).join('');
  const list = (items) => (items || []).map((item) => `<li>${esc(item)}</li>`).join('');
  const read = (table) => db.from(table).select('*').eq('visibility', 'public')
    .order('sort_order', { ascending: true });
  const readPublicMedia = () => db.from('portfolio_public_media')
    .select('id,title,description,mime_type,size_bytes,public_path,certification_id,visibility,sort_order')
    .eq('visibility', 'public').order('sort_order', { ascending: true });
  const setPageSection = (selector, hash, visible) => {
    const section = document.querySelector(selector);
    if (section) section.hidden = !visible;
    const navLink = document.querySelector(`#nav a[href="${hash}"]`);
    if (navLink) navLink.hidden = !visible;
  };
  // Once configured, hide bundled seed content until Supabase confirms which rows are public.
  // This avoids a flash of stale data or a fallback that could defeat a private visibility choice.
  lockBundledContent();
  setStatus('CMS LOADING');

  function hideContentOnError(error) {
    setStatus('CMS OFFLINE · CONTENT HIDDEN');
    console.warn('Portfolio CMS is unavailable; dynamic content stays hidden.', error?.message || error);
  }

  async function load() {
    const queries = await Promise.all([
      db.from('site_profile').select('*').eq('visibility', 'public').maybeSingle(),
      read('skills'), read('projects'), read('experiences'), read('ctf_results'),
      read('certifications'), read('contact_links'), readPublicMedia()
    ]);
    const failed = queries.find((result) => result.error);
    if (failed) { hideContentOnError(failed.error); return; }
    const [profileResult, skillResult, projectResult, experienceResult, ctfResult,
      certResult, linkResult, mediaResult] = queries;
    const profile = profileResult.data;
    const skills = (skillResult.data || []).filter(row =>
      !(String(row.category).replaceAll(' ', '').toLowerCase() === 'ai/ml' &&
        String(row.name).trim().toLowerCase() === 'openai api'));
    const records = projectResult.data || [];
    const legacy = ['ASCON-128 encryption system','Nest-X'];
    const projects = records.flatMap(item=>{
      const replacement=portfolioCases[legacy.indexOf(item.title)];
      if(!replacement || item.url!=='https://github.com/v0idR31gn') return [item];
      return records.some(r=>r.url===replacement.url)?[]:[replacement];
    });
    const experiences = experienceResult.data || [];
    const placements = ctfResult.data || [];
    const certs = certResult.data || [];
    const links = linkResult.data || [];
    const media = mediaResult.data || [];

    if (profile) {
      document.title = `${profile.hero_title} — v0idR31gn`;
      window.__portfolioCmsRoles = (profile.roles || []).filter(Boolean);
      const setText = (selector, value) => { const item = document.querySelector(selector); if (item && value != null) item.textContent = value; };
      setText('#hero h1', profile.hero_title);
      setText('#heroTagline', profile.tagline);
      setText('#aboutSummary', profile.about_summary);
      setText('#identityText', profile.identity);
      setText('#communityText', profile.community);
      setText('#educationText', profile.education);
      setText('#contactNote', profile.contact_note);
      const counter = document.querySelector('#about .stat b[data-n]');
      if (counter && Number.isFinite(Number(profile.picoctf_solved))) {
        counter.dataset.n = String(profile.picoctf_solved);
        counter.textContent = `${profile.picoctf_solved}+`;
        delete counter.dataset.d;
      }
      window.__portfolioCmsAbout = `${profile.hero_title} · ${profile.about_summary} · ${profile.picoctf_solved}+ PicoCTF challenges solved`;
      const footerIdentity = document.querySelector('#footerIdentity');
      if (footerIdentity) footerIdentity.textContent = `./v0idR31gn · © 2026 ${profile.hero_title}`;
      document.querySelector('#hero h1').hidden = false;
      document.querySelector('#heroTagline').hidden = false;
      document.querySelector('#footerIdentity').hidden = false;
      if (window.__portfolioCmsRoles.length) document.querySelector('#role').hidden = false;
      setPageSection('#about', '#about', true);
    } else {
      document.title = 'v0idR31gn — Portfolio';
      setPageSection('#about', '#about', false);
      setStatus('CMS LINKED · PROFILE PRIVATE');
    }

    const grouped = new Map();
    skills.forEach((skill) => {
      const key = skill.category || 'Other';
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(skill);
    });
    const skillHost = document.querySelector('#sk');
    if (skillHost) skillHost.innerHTML = [...grouped].map(([category, values]) =>
      `<div class="glass"><div class="k">${esc(category)}</div><div class="tags">${values.map((skill) =>
        `<span class="${skill.highlighted ? 'hot' : ''}">${esc(skill.name)}</span>`).join('')}</div></div>`).join('');
    window.__portfolioCmsSkills = [...grouped].map(([category, values]) => `${category}: ${values.map((item) => item.name).join(', ')}`).join(' · ');
    setPageSection('#skills', '#skills', skills.length > 0);

    const projectHost = document.querySelector('#projects');
    if (projectHost) {
      projectHost.querySelectorAll('.feat').forEach((item) => item.remove());
      projects.forEach((project) => {
        const href = publicHref(project.url);
        const article = document.createElement('article');
        article.className = 'glass feat';
        if (portfolioCases.some(r=>r.url===href)) {
          article.innerHTML=caseMarkup({...project,tags:project.tags||[],bullet_points:project.bullet_points||[]});
        } else article.innerHTML = `<div><div class="k">case study · ${esc(project.tech || 'project')}</div><h3>${esc(project.title)}</h3><p>${esc(project.description)}</p><ul>${list(project.bullet_points)}</ul><div class="tags">${tags(project.tags)}</div>${href ? `<p><a class="btn mag" href="${esc(href)}" target="_blank" rel="noopener noreferrer">Project link</a></p>` : ''}</div><div class="prev"><em>./${esc(project.title)}</em><br>${esc(project.tech || 'portfolio project')}<br><br>${(project.tags || []).map((tag) => `<u>${esc(tag)}</u>`).join('<br>')}<br><br>status → <em>documented</em> ✓</div>`;
        projectHost.append(article);
      });
    }
    window.__portfolioCmsProjects = projects.map((project, index) => `${index + 1}. ${project.title}`).join('\n');
    setPageSection('#projects', '#projects', projects.length > 0);

    const experienceHost = document.querySelector('#experience .log');
    if (experienceHost) experienceHost.innerHTML = experiences.map((item) =>
      `<div><b>${esc(item.year)}</b> <strong>${esc(item.role)} · ${esc(item.organization)}</strong>${item.period_label ? ` <span class="k">${esc(item.period_label)}</span>` : ''}<ul style="color:var(--mut)">${list(item.bullet_points)}</ul></div>`).join('');
    window.__portfolioCmsExperience = experiences.map((item) => `${item.role} · ${item.organization}`).join('\n');
    setPageSection('#experience', '#experience', experiences.length > 0);

    const asRank = (value) => { const match = String(value || '').match(/\d+/); return match ? Number(match[0]) : 99; };
    const ctfHost = document.querySelector('#log');
    if (ctfHost) ctfHost.innerHTML = placements.map((item) => {
      const rank = asRank(item.rank_label);
      const medal = rank > 0 && rank < 4 ? ` m${rank}` : '';
      return `<div class="glass rk${medal}"><div class="n">${esc(String(item.rank_label).replace(/\D/g, '') || item.rank_label)}<sup>${esc(String(item.rank_label).replace(/\d/g, ''))}</sup></div><div><strong>${esc(item.event)}</strong>${item.subtitle ? `<span>${esc(item.subtitle)}</span>` : ''}</div>${rank < 4 ? '<div class="pd">podium</div>' : ''}</div>`;
    }).join('');
    const stats = document.querySelector('#cs');
    if (stats) {
      const podium = placements.filter((item) => asRank(item.rank_label) < 4).length;
      stats.innerHTML = `<span><b>${placements.length}</b> placements</span><span><b>${podium}</b> podium finishes</span><span>best: <b>${esc(placements[0]?.rank_label || '—')}</b></span>`;
    }
    setPageSection('#achievements', '#achievements', placements.length > 0);

    const mediaByCert = new Map();
    media.filter((item) => item.public_path && item.certification_id).forEach((item) => {
      if (!mediaByCert.has(item.certification_id)) mediaByCert.set(item.certification_id, []);
      mediaByCert.get(item.certification_id).push(item);
    });
    const certHost = document.querySelector('#cg');
    if (certHost) certHost.innerHTML = certs.map((cert) => {
      const files = (mediaByCert.get(cert.id) || []).map((item) => {
        const { data } = db.storage.from('portfolio-public').getPublicUrl(item.public_path);
        const href = publicHref(data?.publicUrl);
        return href ? `<p><a class="btn mag" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a></p>` : '';
      }).join('');
      return `<div class="glass"><div class="k">${esc(cert.issuer)}</div><strong>${esc(cert.name)}</strong>${files}</div>`;
    }).join('');
    setPageSection('#certs', '#certs', certs.length > 0);

    const linksHost = document.querySelector('#contact .links');
    if (linksHost) {
      linksHost.replaceChildren();
      links.forEach((item) => {
        let href = '';
        let label = item.label || item.url;
        if (item.kind === 'email' && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(item.url || '')) href = `mailto:${encodeURIComponent(item.url).replace(/%40/g, '@')}`;
        else if (item.kind === 'social') href = publicHref(item.url);
        if (!href) return;
        const anchor = document.createElement('a');
        anchor.className = `btn mag${item.kind === 'email' ? ' p' : ''}`;
        anchor.href = href;
        anchor.textContent = label;
        if (item.kind === 'social') { anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'; }
        linksHost.append(anchor);
      });
    }
    window.__portfolioCmsContact = links.map((item) => item.kind === 'email' ? item.url : item.url).filter(Boolean).join('\n');
    const hasContactNote = Boolean(profile?.contact_note?.trim());
    const contactNote = document.querySelector('#contactNote');
    if (contactNote) contactNote.hidden = !hasContactNote;
    setPageSection('#contact', '#contact', links.length > 0 || hasContactNote);
    setStatus(profile ? 'PORTFOLIO ONLINE' : 'PUBLIC PORTFOLIO');
  }

  load().catch(hideContentOnError);
})();
