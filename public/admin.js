/* Owner-only CMS. Database RLS enforces authorization; UI gating is not the security boundary. */
(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const cfg = window.PORTFOLIO_CONFIG || {};
  const supabaseUrl = String(cfg.supabaseUrl || '').trim();
  const publishableKey = String(cfg.supabasePublishableKey || '').trim();
  const hasAnyConfig = Boolean(supabaseUrl || publishableKey);
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl)
    && /^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)
    && Boolean(window.supabase?.createClient);
  const views = ['config', 'login', 'recover', 'mfa', 'enroll', 'newpass', 'denied', 'app'];
  const show = (name) => {
    views.forEach((view) => { const node = $(`#view-${view}`); if (node) node.hidden = view !== name; });
    $('#signOut').hidden = !['mfa', 'enroll', 'newpass', 'denied', 'app'].includes(name);
    $('#whoami').hidden = name !== 'app';
  };
  const say = (selector, text = '', ok = false) => {
    const node = $(selector);
    if (!node) return;
    node.textContent = text;
    node.classList.toggle('ok', ok);
  };
  const node = (tag, className, text) => {
    const result = document.createElement(tag);
    if (className) result.className = className;
    if (text !== undefined) result.textContent = text;
    return result;
  };
  if (!configured) {
    show('config');
    if (hasAnyConfig) $('#view-config .status').textContent = 'The Supabase URL and publishable key are incomplete or invalid. Check public/config.js; the admin is locked until both are valid.';
    return;
  }

  const db = window.supabase.createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
  });
  let currentUser = null;
  let recovering = false;
  let factorForEnrollment = '';
  let currentSection = 'profile';
  let rows = [];
  let editing = null;
  let certifications = [];

  const VISIBILITY = { key: 'visibility', label: 'Visibility', type: 'visibility' };
  const SECRET_LIKE = /(AKIA[0-9A-Z]{12,}|eyJ[A-Za-z0-9_-]{15,}\.|sk_(live|test)_|sb_secret_|ghp_[A-Za-z0-9]{20,}|xox[bp]-|-----BEGIN [A-Z ]*PRIVATE KEY|(password|passwd|secret|api[_ -]?key|token)\s*[:=]\s*\S{6,})/i;
  const sections = {
    profile: {
      label: 'Profile / Intro', table: 'site_profile', singleton: true, add: 'Edit profile',
      hint: 'Edit the hero, role rotation, security profile, about text and contact note.',
      title: () => 'Tanmay Dhoke — Profile', sub: (r) => r.tagline || '',
      fields: [
        { key: 'hero_title', label: 'Name / hero title', required: true },
        { key: 'roles', label: 'Role rotation (one per line)', type: 'lines', required: true, full: true },
        { key: 'tagline', label: 'Hero tagline', type: 'textarea', required: true, full: true },
        { key: 'about_summary', label: 'About summary', type: 'textarea', required: true, full: true },
        { key: 'identity', label: 'Identity / focus', type: 'textarea', required: true, full: true },
        { key: 'community', label: 'Community', type: 'textarea', full: true },
        { key: 'education', label: 'Education', type: 'textarea', full: true },
        { key: 'picoctf_solved', label: 'PicoCTF challenges solved', type: 'number', required: true },
        { key: 'contact_note', label: 'Contact note', type: 'textarea', full: true }, VISIBILITY
      ]
    },
    skills: {
      label: 'Skills', table: 'skills', add: 'Add skill', hint: 'Manage skill tags and categories shown in the skill matrix.',
      title: (r) => r.name, sub: (r) => `${r.category || 'Other'}${r.highlighted ? ' · highlighted' : ''}`,
      fields: [
        { key: 'category', label: 'Category', required: true }, { key: 'name', label: 'Skill or tool', required: true },
        { key: 'highlighted', label: 'Highlight in portfolio', type: 'checkbox' }, VISIBILITY
      ]
    },
    projects: {
      label: 'Projects', table: 'projects', add: 'Add project', hint: 'Edit project summaries, bullet points, technology tags and links.',
      title: (r) => r.title, sub: (r) => [r.tech, r.url].filter(Boolean).join(' · '),
      fields: [
        { key: 'title', label: 'Title', required: true }, { key: 'tech', label: 'Technology / case label' },
        { key: 'description', label: 'Description', type: 'textarea', required: true, full: true },
        { key: 'bullet_points', label: 'Details (one per line)', type: 'lines', full: true },
        { key: 'tags', label: 'Tags (comma separated)', type: 'tags', full: true },
        { key: 'url', label: 'Project link (https)', type: 'url', full: true }, VISIBILITY
      ]
    },
    experiences: {
      label: 'Experience', table: 'experiences', add: 'Add experience', hint: 'Roles, organizations, year/period and summary points.',
      title: (r) => r.role, sub: (r) => [r.organization, r.year, r.period_label].filter(Boolean).join(' · '),
      fields: [
        { key: 'year', label: 'Year / date', required: true }, { key: 'role', label: 'Role', required: true },
        { key: 'organization', label: 'Organization', required: true }, { key: 'period_label', label: 'Period label' },
        { key: 'bullet_points', label: 'Details (one per line)', type: 'lines', full: true }, VISIBILITY
      ]
    },
    ctf_results: {
      label: 'CTF Diaries', table: 'ctf_results', add: 'Add result', hint: 'Rank, event and optional organizer or team detail.',
      title: (r) => `${r.rank_label} · ${r.event}`, sub: (r) => r.subtitle || '',
      fields: [
        { key: 'rank_label', label: 'Placement (for example 1st)', required: true },
        { key: 'event', label: 'Event', required: true }, { key: 'subtitle', label: 'Additional detail' }, VISIBILITY
      ]
    },
    certifications: {
      label: 'Certifications', table: 'certifications', add: 'Add certification', hint: 'Manage certificate title and issuing organization.',
      title: (r) => r.name, sub: (r) => r.issuer || '',
      fields: [
        { key: 'name', label: 'Certification', required: true, full: true },
        { key: 'issuer', label: 'Issuer', required: true }, VISIBILITY
      ]
    },
    contact_links: {
      label: 'Contact / Social', table: 'contact_links', add: 'Add link', hint: 'Manage the public email, GitHub and LinkedIn calls to action.',
      title: (r) => r.label, sub: (r) => `${r.kind} · ${r.url}`,
      fields: [
        { key: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'email', label: 'Email' }, { value: 'social', label: 'Social profile' }] },
        { key: 'label', label: 'Label', required: true }, { key: 'url', label: 'Email address or full https URL', required: true, full: true }, VISIBILITY
      ]
    },
    media: {
      label: 'Media', table: 'media', media: true, hint: 'Certificate files. Uploads start private. Only deliberate public copies are linked on the portfolio.'
    }
  };

  function titleFor(section, row) { return section.title ? section.title(row) : row.title; }
  function visibilityBadge(row) { return node('span', `badge${row.visibility === 'public' ? ' public' : ''}`, row.visibility === 'public' ? 'PUBLIC' : 'ONLY ME'); }
  function button(label, handler, variant = '') {
    const element = node('button', `button small ${variant}`.trim(), label);
    element.type = 'button';
    element.addEventListener('click', handler);
    return element;
  }
  function cleanHttps(value) {
    try { const url = new URL(value); return url.protocol === 'https:' ? url.href : null; }
    catch { return null; }
  }

  /* ---------- Supabase email/password + TOTP flow ---------- */
  async function route() {
    const { data: { session }, error: sessionError } = await db.auth.getSession();
    if (sessionError || !session) { show('login'); return; }
    currentUser = session.user;
    const { data: aal, error } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
    if (error) { show('login'); say('#loginMsg', 'Could not verify the sign-in session. Try again.'); return; }
    if (aal.currentLevel === 'aal2') {
      if (recovering) { show('newpass'); return; }
      await enterApp();
      return;
    }
    if (aal.nextLevel === 'aal2') { show('mfa'); $('#mfaCode').focus(); return; }
    if (recovering) { show('newpass'); return; }
    await startEnrollment();
  }
  db.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') { recovering = true; window.setTimeout(route, 0); }
    if (event === 'SIGNED_OUT') { currentUser = null; recovering = false; show('login'); }
  });
  $('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault(); say('#loginMsg');
    const submit = event.submitter; if (submit) submit.disabled = true;
    const { error } = await db.auth.signInWithPassword({ email: $('#loginEmail').value.trim(), password: $('#loginPassword').value });
    if (submit) submit.disabled = false;
    if (error) { say('#loginMsg', 'Sign-in failed. Check your account details and try again.'); return; }
    $('#loginPassword').value = '';
    await route();
  });
  $('#showRecover').addEventListener('click', () => show('recover'));
  $$('[data-back-login]').forEach((item) => item.addEventListener('click', () => show('login')));
  $('#recoverForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    await db.auth.resetPasswordForEmail($('#recoverEmail').value.trim(), { redirectTo: `${location.origin}/admin/` });
    say('#recoverMsg', 'If that email can be used here, a password reset link has been sent.', true);
  });
  $('#mfaForm').addEventListener('submit', async (event) => {
    event.preventDefault(); say('#mfaMsg');
    const { data, error: listError } = await db.auth.mfa.listFactors();
    const factor = data?.totp?.find((item) => item.status === 'verified');
    if (listError || !factor) { say('#mfaMsg', 'No verified authenticator was found. Sign out and restart setup.'); return; }
    const { error } = await db.auth.mfa.challengeAndVerify({ factorId: factor.id, code: $('#mfaCode').value.trim() });
    $('#mfaCode').value = '';
    if (error) { say('#mfaMsg', 'That code is incorrect or expired. Try the latest code.'); return; }
    await route();
  });
  async function startEnrollment() {
    show('enroll'); say('#enrollMsg');
    const { data, error: listError } = await db.auth.mfa.listFactors();
    if (listError) { say('#enrollMsg', 'Could not check authenticator setup. Sign out and try again.'); return; }
    const pending = (data?.all || []).filter((item) => item.factor_type === 'totp' && item.status !== 'verified');
    for (const factor of pending) await db.auth.mfa.unenroll({ factorId: factor.id });
    const { data: enrolled, error } = await db.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'tanmay-portfolio-admin' });
    if (error) { say('#enrollMsg', 'Could not start authenticator setup. Try again after signing in.'); return; }
    factorForEnrollment = enrolled.id;
    $('#qr').src = enrolled.totp.qr_code;
    $('#secret').textContent = enrolled.totp.secret;
  }
  $('#enrollForm').addEventListener('submit', async (event) => {
    event.preventDefault(); say('#enrollMsg');
    const { error } = await db.auth.mfa.challengeAndVerify({ factorId: factorForEnrollment, code: $('#enrollCode').value.trim() });
    $('#enrollCode').value = '';
    if (error) { say('#enrollMsg', 'That code is incorrect or expired. Try the latest code.'); return; }
    await route();
  });
  $('#newPassForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const password = $('#newPass').value;
    if (password.length < 12) { say('#newPassMsg', 'Use at least 12 characters.'); return; }
    if (password !== $('#newPass2').value) { say('#newPassMsg', 'The passwords do not match.'); return; }
    const { error } = await db.auth.updateUser({ password });
    if (error) { say('#newPassMsg', 'Could not change the password. Request another reset link if this continues.'); return; }
    recovering = false; await db.auth.signOut(); show('login'); say('#loginMsg', 'Password changed. Sign in with the new password.', true);
  });
  $('#signOut').addEventListener('click', async () => { await db.auth.signOut(); show('login'); });

  async function enterApp() {
    const { data: isOwner, error } = await db.rpc('is_owner');
    if (error || isOwner !== true) {
      show('denied');
      $('#deniedTitle').textContent = 'Not authorized';
      $('#deniedHint').textContent = 'This account is not the portfolio owner. Only the configured owner with MFA can manage content.';
      return;
    }
    show('app');
    $('#whoami').textContent = currentUser?.email || 'Owner';
    if (!$('#adminNav').childElementCount) buildNav();
    await openSection(currentSection);
  }

  /* ---------- Section navigation + CRUD ---------- */
  function buildNav() {
    const nav = $('#adminNav'); nav.replaceChildren();
    Object.entries(sections).forEach(([id, section]) => {
      const item = node('button', '', section.label); item.type = 'button'; item.dataset.section = id;
      item.addEventListener('click', () => openSection(id)); nav.append(item);
    });
  }
  async function openSection(id) {
    currentSection = id;
    const section = sections[id];
    $$('#adminNav button').forEach((item) => item.setAttribute('aria-current', String(item.dataset.section === id)));
    $('#sectionTitle').textContent = section.label;
    $('#sectionHint').textContent = section.hint || '';
    $('#addBtn').hidden = Boolean(section.singleton || section.media);
    $('#addBtn').textContent = section.add || 'Add';
    $('#mediaUpload').hidden = !section.media;
    say('#panelMsg');
    await loadRows();
  }
  async function loadRows() {
    const section = sections[currentSection];
    let query;
    if (section.media) query = db.rpc('portfolio_admin_media').order('sort_order', { ascending: true });
    else {
      query = db.from(section.table).select('*');
      if (section.singleton) query = query.eq('singleton_id', 1).maybeSingle();
      else query = query.order('sort_order', { ascending: true }).order('created_at', { ascending: true });
    }
    const { data, error } = await query;
    if (error) { say('#panelMsg', 'Could not load this section. Check the Supabase setup and policies.'); rows = []; }
    else rows = section.singleton ? (data ? [data] : []) : (data || []);
    if (section.media) await renderMedia(); else renderRows();
  }
  function renderRows() {
    const section = sections[currentSection];
    const list = $('#recordList'); list.replaceChildren();
    if (!rows.length) { list.append(node('li', 'empty', 'Nothing here yet.')); return; }
    rows.forEach((row, index) => {
      const item = node('li', 'record');
      const info = node('div', 'record-info');
      info.append(node('h3', '', titleFor(section, row)));
      const detail = section.sub?.(row);
      if (detail) info.append(node('p', 'sub', String(detail).slice(0, 260)));
      const actions = node('div', 'actions'); actions.append(visibilityBadge(row));
      actions.append(button('Edit', () => openForm(row)));
      actions.append(button(row.visibility === 'public' ? 'Make Only me' : 'Make Public', () => toggleVisibility(row)));
      if (!section.singleton) {
        const up = button('Up', () => move(index, -1)); up.disabled = index === 0;
        const down = button('Down', () => move(index, 1)); down.disabled = index === rows.length - 1;
        actions.append(up, down);
      }
      actions.append(button('Delete', () => removeRow(row), 'danger'));
      item.append(info, actions); list.append(item);
    });
  }
  function makeInput(field, value) {
    let input;
    if (field.type === 'textarea' || field.type === 'lines') { input = document.createElement('textarea'); }
    else if (field.type === 'select' || field.type === 'visibility') {
      input = document.createElement('select');
      const choices = field.type === 'visibility' ? [{ value: 'private', label: 'Only me' }, { value: 'public', label: 'Public' }] : field.options;
      choices.forEach((option) => { const opt = node('option', '', option.label); opt.value = option.value; input.append(opt); });
    } else if (field.type === 'checkbox') {
      input = document.createElement('input'); input.type = 'checkbox'; input.checked = Boolean(value);
    } else {
      input = document.createElement('input');
      input.type = field.type === 'number' ? 'number' : field.type === 'url' ? 'url' : 'text';
      if (field.type === 'url') input.placeholder = 'https://';
      if (field.type === 'number') { input.min = '0'; input.step = '1'; }
    }
    input.name = field.key;
    if (field.required) input.required = true;
    if (field.type === 'lines') value = (value || []).join('\n');
    if (field.type === 'tags') value = (value || []).join(', ');
    if (field.type !== 'checkbox') input.value = value == null ? '' : value;
    return input;
  }
  function openForm(row = null) {
    const section = sections[currentSection]; editing = row;
    $('#formTitle').textContent = `${row ? 'Edit' : 'New'}: ${section.label}`;
    const box = $('#formFields'); box.replaceChildren();
    section.fields.forEach((field) => {
      const label = node('label', field.full ? 'full' : '', field.label);
      const input = makeInput(field, row ? row[field.key] : (field.type === 'visibility' ? 'private' : ''));
      if (field.type === 'checkbox') {
        label.classList.add('check-label'); label.replaceChildren(input, node('span', '', field.label));
      } else label.append(input);
      box.append(label);
    });
    say('#formMsg'); $('#formDialog').showModal();
  }
  $('#addBtn').addEventListener('click', () => openForm());
  $('#formCancel').addEventListener('click', () => $('#formDialog').close());
  $('#recordForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const section = sections[currentSection]; const payload = {};
    for (const field of section.fields) {
      const input = $(`[name="${field.key}"]`, $('#formFields'));
      let value = field.type === 'checkbox' ? input.checked : input.value.trim();
      if (field.required && !value && field.type !== 'checkbox') { say('#formMsg', `${field.label} is required.`); input.focus(); return; }
      if (typeof value === 'string' && value && SECRET_LIKE.test(value)) { say('#formMsg', 'This value resembles a password, token or API secret. Secrets do not belong in portfolio content.'); return; }
      if (field.type === 'lines') value = value ? value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [];
      else if (field.type === 'tags') value = value ? value.split(',').map((part) => part.trim()).filter(Boolean) : [];
      else if (field.type === 'number') {
        value = Number(value);
        if (!Number.isInteger(value) || value < 0) { say('#formMsg', `${field.label} must be a whole number at least zero.`); return; }
      } else if (field.type === 'url' && value) {
        const safe = cleanHttps(value); if (!safe) { say('#formMsg', `${field.label} must be an https:// link.`); return; } value = safe;
      }
      payload[field.key] = value;
    }
    if (currentSection === 'profile' && (!payload.roles.length || payload.picoctf_solved < 0)) { say('#formMsg', 'Add at least one role and a valid challenge count.'); return; }
    if (currentSection === 'contact_links') {
      if (payload.kind === 'email' && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(payload.url)) { say('#formMsg', 'Enter a valid email address.'); return; }
      if (payload.kind === 'social') { const safe = cleanHttps(payload.url); if (!safe) { say('#formMsg', 'Social links must use https://.'); return; } payload.url = safe; }
    }
    if (payload.visibility === 'public' && (!editing || editing.visibility !== 'public') && !window.confirm('This content will be visible to every visitor. Continue?')) return;
    const save = $('#formSave'); save.disabled = true;
    let result;
    if (section.singleton) result = await db.from(section.table).update(payload).eq('singleton_id', 1);
    else if (editing) result = await db.from(section.table).update(payload).eq('id', editing.id);
    else {
      payload.sort_order = rows.reduce((max, item) => Math.max(max, item.sort_order || 0), 0) + 1;
      result = await db.from(section.table).insert(payload);
    }
    save.disabled = false;
    if (result.error) { say('#formMsg', result.error.code === '23505' ? 'That value already exists. Edit the existing record instead.' : 'Save failed. Check the database connection and RLS setup.'); return; }
    $('#formDialog').close(); await loadRows(); say('#panelMsg', 'Saved to portfolio database.', true);
  });
  async function removeRow(row) {
    const section = sections[currentSection];
    let attachedPublic = [];
    if (currentSection === 'certifications') {
      const { data: mediaRows, error: lookupError } = await db.rpc('portfolio_admin_media');
      if (lookupError) { say('#panelMsg', 'Could not check for attached certificate files.'); return; }
      attachedPublic = (mediaRows || []).filter((file) => file.certification_id === row.id && file.visibility === 'public');
    }
    const extra = attachedPublic.length ? ` ${attachedPublic.length} attached public file copy/copies will also be removed; private originals will be kept.` : '';
    if (!window.confirm(`Delete “${titleFor(section, row)}”? This cannot be undone.${extra}`)) return;
    for (const file of attachedPublic) {
      if (file.public_path) {
        const { error: removeError } = await db.storage.from(PUBLIC_BUCKET).remove([file.public_path]);
        if (removeError) { say('#panelMsg', `Could not remove the public copy of “${file.title}”; certification was not deleted.`); return; }
      }
      const { error: updateError } = await db.from('media').update({ visibility: 'private', public_path: null }).eq('id', file.id);
      if (updateError) { say('#panelMsg', `Could not update “${file.title}”; certification was not deleted.`); return; }
    }
    const { error } = await db.from(section.table).delete().eq(section.singleton ? 'singleton_id' : 'id', section.singleton ? 1 : row.id);
    if (error) { say('#panelMsg', 'Delete failed.'); return; }
    await loadRows(); say('#panelMsg', 'Deleted.', true);
  }
  async function toggleVisibility(row) {
    const section = sections[currentSection]; const next = row.visibility === 'public' ? 'private' : 'public';
    if (next === 'public' && !window.confirm(`Make “${titleFor(section, row)}” visible to every visitor?`)) return;
    if (next === 'private' && currentSection === 'certifications') {
      const { data: mediaRows, error: lookupError } = await db.rpc('portfolio_admin_media');
      if (lookupError) { say('#panelMsg', 'Could not check whether this certification has published files.'); return; }
      const attached = (mediaRows || []).filter((file) => file.certification_id === row.id && file.visibility === 'public');
      if (attached.length && !window.confirm(`This certification has ${attached.length} published file(s). Hide the certification and remove their public copies too?`)) return;
      for (const file of attached) {
        if (file.public_path) {
          const { error: removeError } = await db.storage.from(PUBLIC_BUCKET).remove([file.public_path]);
          if (removeError) { say('#panelMsg', `Could not remove the public copy of “${file.title}”; certification visibility was not changed.`); return; }
        }
        const { error: updateError } = await db.from('media').update({ visibility: 'private', public_path: null }).eq('id', file.id);
        if (updateError) { say('#panelMsg', `Could not update “${file.title}”; certification visibility was not changed.`); return; }
      }
    }
    const { error } = await db.from(section.table).update({ visibility: next }).eq(section.singleton ? 'singleton_id' : 'id', section.singleton ? 1 : row.id);
    if (error) { say('#panelMsg', 'Could not change visibility.'); return; }
    await loadRows(); say('#panelMsg', next === 'public' ? 'Published to the portfolio.' : 'Set to Only me.', true);
  }
  async function move(index, direction) {
    const target = index + direction;
    if (target < 0 || target >= rows.length) return;
    const ordered = [...rows]; [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    for (let position = 0; position < ordered.length; position += 1) {
      const sortOrder = position + 1;
      if (ordered[position].sort_order !== sortOrder) {
        const { error } = await db.from(sections[currentSection].table).update({ sort_order: sortOrder }).eq('id', ordered[position].id);
        if (error) { say('#panelMsg', 'Could not change the order.'); await loadRows(); return; }
      }
    }
    await loadRows();
  }

  /* ---------- Private-by-default certificate file manager ---------- */
  const MAX_BYTES = 10 * 1024 * 1024;
  const PRIVATE_BUCKET = 'portfolio-private'; const PUBLIC_BUCKET = 'portfolio-public';
  async function inspectFile(file) {
    const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    if (hex.startsWith('255044462d')) return { mime: 'application/pdf', ext: 'pdf' };
    if (hex.startsWith('ffd8ff')) return { mime: 'image/jpeg', ext: 'jpg' };
    if (hex.startsWith('89504e470d0a1a0a')) return { mime: 'image/png', ext: 'png' };
    return null;
  }
  const byteLabel = (bytes) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  async function renderMedia() {
    const { data: certs } = await db.from('certifications').select('id,name,visibility').order('sort_order');
    certifications = certs || [];
    const box = $('#mediaUpload'); box.replaceChildren();
    const form = document.createElement('form');
    const first = node('div', 'upload-row');
    const fileLabel = node('label', '', 'File (PDF, JPG or PNG; max 10 MB)');
    const file = document.createElement('input'); file.type = 'file'; file.accept = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'; file.required = true; fileLabel.append(file);
    const titleLabel = node('label', '', 'Title'); const title = document.createElement('input'); title.required = true; titleLabel.append(title); first.append(fileLabel, titleLabel);
    const second = node('div', 'upload-row');
    const certLabel = node('label', '', 'Attach to certification (optional)'); const certSelect = document.createElement('select');
    const none = node('option', '', 'Not attached'); none.value = ''; certSelect.append(none);
    certifications.forEach((cert) => { const opt = node('option', '', cert.name); opt.value = cert.id; certSelect.append(opt); }); certLabel.append(certSelect);
    const noteLabel = node('label', '', 'Notes (optional)'); const note = document.createElement('input'); noteLabel.append(note); second.append(certLabel, noteLabel);
    const submit = node('button', 'button primary', 'Upload as Only me'); submit.type = 'submit';
    const status = node('p', 'message'); status.setAttribute('role', 'status');
    form.append(first, second, submit, status);
    form.addEventListener('submit', async (event) => {
      event.preventDefault(); status.textContent = '';
      const chosen = file.files[0]; if (!chosen) return;
      if (chosen.size > MAX_BYTES) { status.textContent = 'File is larger than 10 MB.'; return; }
      const info = await inspectFile(chosen);
      if (!info) { status.textContent = 'Only genuine PDF, JPEG or PNG files are accepted.'; return; }
      if (SECRET_LIKE.test(`${title.value} ${note.value}`)) { status.textContent = 'Title or notes resemble a secret. Do not upload secrets.'; return; }
      submit.disabled = true;
      const path = `${currentUser.id}/${crypto.randomUUID()}.${info.ext}`;
      const uploaded = await db.storage.from(PRIVATE_BUCKET).upload(path, chosen, { contentType: info.mime, upsert: false });
      if (uploaded.error) { status.textContent = 'Upload failed. Check bucket setup and storage policies.'; submit.disabled = false; return; }
      const inserted = await db.from('media').insert({
        title: title.value.trim(), description: note.value.trim(), mime_type: info.mime,
        size_bytes: chosen.size, private_path: path, public_path: null,
        certification_id: certSelect.value || null, visibility: 'private',
        sort_order: rows.reduce((max, row) => Math.max(max, row.sort_order || 0), 0) + 1
      });
      if (inserted.error) { await db.storage.from(PRIVATE_BUCKET).remove([path]); status.textContent = 'Could not save the file record.'; submit.disabled = false; return; }
      await loadRows(); say('#panelMsg', 'Uploaded privately. Publish it only when you want visitors to access it.', true);
    });
    box.append(form);
    const list = $('#recordList'); list.replaceChildren();
    if (!rows.length) { list.append(node('li', 'empty', 'No certificate files yet.')); return; }
    const certNames = new Map(certifications.map((item) => [item.id, item.name]));
    rows.forEach((item) => {
      const entry = node('li', 'record'); const info = node('div', 'record-info');
      info.append(node('h3', '', item.title));
      info.append(node('p', 'sub', [item.mime_type, byteLabel(Number(item.size_bytes)), item.certification_id ? `attached to ${certNames.get(item.certification_id) || 'a certification'}` : 'not attached', item.description].filter(Boolean).join(' · ')));
      const actions = node('div', 'actions'); actions.append(visibilityBadge(item));
      actions.append(button('Preview', () => previewMedia(item)), button('Download', () => downloadMedia(item)), button('Edit', () => editMedia(item)));
      actions.append(button(item.visibility === 'public' ? 'Unpublish' : 'Publish', () => setMediaVisibility(item, item.visibility !== 'public')));
      actions.append(button('Delete', () => deleteMedia(item), 'danger'));
      entry.append(info, actions); list.append(entry);
    });
  }
  async function privateSignedUrl(item, download = false) {
    const filename = `${String(item.title).replace(/[^\w.-]+/g, '_')}.${item.mime_type === 'application/pdf' ? 'pdf' : item.mime_type === 'image/png' ? 'png' : 'jpg'}`;
    return db.storage.from(PRIVATE_BUCKET).createSignedUrl(item.private_path, 60, download ? { download: filename } : undefined);
  }
  async function previewMedia(item) {
    if (item.visibility === 'public' && item.public_path) {
      const { data } = db.storage.from(PUBLIC_BUCKET).getPublicUrl(item.public_path);
      if (data?.publicUrl) { window.open(data.publicUrl, '_blank', 'noopener,noreferrer'); return; }
    }
    const tab = window.open('about:blank', '_blank');
    const { data, error } = await privateSignedUrl(item);
    if (error || !data) { if (tab) tab.close(); say('#panelMsg', 'Could not open the private file.'); return; }
    if (tab) tab.location.href = data.signedUrl;
  }
  async function downloadMedia(item) {
    const { data, error } = await privateSignedUrl(item, true);
    if (error || !data) { say('#panelMsg', 'Could not download the file.'); return; }
    const link = document.createElement('a'); link.href = data.signedUrl; link.rel = 'noopener'; link.click();
  }
  async function setMediaVisibility(item, publish) {
    if (publish && item.certification_id) {
      const linkedCertification = certifications.find((cert) => cert.id === item.certification_id);
      if (!linkedCertification || linkedCertification.visibility !== 'public') {
        say('#panelMsg', 'Make the linked certification public before publishing this file, or detach it while it is still private.'); return;
      }
    }
    if (publish && !window.confirm(`Publish “${item.title}”? Visitors will be able to access a public copy.`)) return;
    if (!publish && !window.confirm(`Unpublish “${item.title}”? The public copy will be deleted.`)) return;
    const publicPath = item.public_path;
    if (publish) {
      const { data: downloaded, error: downloadError } = await db.storage.from(PRIVATE_BUCKET).download(item.private_path);
      if (downloadError || !downloaded) { say('#panelMsg', 'Could not read the private original.'); return; }
      const ext = item.mime_type === 'application/pdf' ? 'pdf' : item.mime_type === 'image/png' ? 'png' : 'jpg';
      const newPath = `${currentUser.id}/${crypto.randomUUID()}.${ext}`;
      const { error: uploadError } = await db.storage.from(PUBLIC_BUCKET).upload(newPath, downloaded, { contentType: item.mime_type, upsert: false });
      if (uploadError) { say('#panelMsg', 'Could not create a public copy.'); return; }
      const { error } = await db.from('media').update({ visibility: 'public', public_path: newPath }).eq('id', item.id);
      if (error) { await db.storage.from(PUBLIC_BUCKET).remove([newPath]); say('#panelMsg', 'Could not update the file record.'); return; }
    } else {
      if (publicPath) { const { error: removeError } = await db.storage.from(PUBLIC_BUCKET).remove([publicPath]); if (removeError) { say('#panelMsg', 'Could not delete the published copy.'); return; } }
      const { error } = await db.from('media').update({ visibility: 'private', public_path: null }).eq('id', item.id);
      if (error) { say('#panelMsg', 'Could not unpublish the file record.'); return; }
    }
    await loadRows(); say('#panelMsg', publish ? 'A public copy is now available.' : 'Public copy removed; the private original is retained.', true);
  }
  async function editMedia(item) {
    const title = window.prompt('Media title', item.title); if (title === null || !title.trim()) return;
    const description = window.prompt('Notes', item.description || ''); if (description === null) return;
    const choices = ['Not attached', ...certifications.map((cert) => cert.name)];
    const current = item.certification_id ? certifications.findIndex((cert) => cert.id === item.certification_id) + 1 : 0;
    const selected = window.prompt(`Attach to a certification (enter 0 for none):\n${choices.map((name, i) => `${i}: ${name}`).join('\n')}`, String(current));
    if (selected === null) return;
    const index = Number(selected);
    if (!Number.isInteger(index) || index < 0 || index >= choices.length) { say('#panelMsg', 'Enter a valid certification number.'); return; }
    const chosenCertification = index === 0 ? null : certifications[index - 1];
    if (item.visibility === 'public' && ((chosenCertification && chosenCertification.visibility !== 'public') || (item.certification_id && !chosenCertification))) {
      say('#panelMsg', 'Unpublish this file before attaching it to a private certification or detaching it.'); return;
    }
    const { error } = await db.from('media').update({ title: title.trim(), description: description.trim(), certification_id: index === 0 ? null : certifications[index - 1].id }).eq('id', item.id);
    if (error) { say('#panelMsg', 'Could not update the media record.'); return; }
    await loadRows();
  }
  async function deleteMedia(item) {
    if (!window.confirm(`Delete “${item.title}” and both stored copies, if present? This cannot be undone.`)) return;
    const paths = [];
    if (item.private_path) paths.push(db.storage.from(PRIVATE_BUCKET).remove([item.private_path]));
    if (item.public_path) paths.push(db.storage.from(PUBLIC_BUCKET).remove([item.public_path]));
    const results = await Promise.all(paths);
    if (results.some((result) => result.error)) { say('#panelMsg', 'Could not remove a stored file.'); return; }
    const { error } = await db.from('media').delete().eq('id', item.id);
    if (error) { say('#panelMsg', 'Could not delete the media record.'); return; }
    await loadRows();
  }

  route().catch((error) => { console.error(error); show('login'); say('#loginMsg', 'Could not connect to Supabase. Check the site configuration.'); });
})();
