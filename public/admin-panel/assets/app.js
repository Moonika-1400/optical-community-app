/* Real admin panel — backed by the Optical Community API. */
(function () {
  'use strict';

  const cfg = window.ADMIN_PANEL_CONFIG || {};
  const API_BASE = (cfg.API_BASE_URL || '').replace(/\/+$/, '');
  const api = (path) => API_BASE + path;

  const TOKEN_KEY = 'oc_admin_token';
  function getAdminToken() { try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function setAdminToken(token) { try { if (token) sessionStorage.setItem(TOKEN_KEY, token); else sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ } }
  function clearAdminToken() { setAdminToken(''); }

  const PAGE_SIZE = 15;
  const state = {
    user: null,
    section: 'dashboard',
    sidebarCountsLoaded: false,
    filters: {
      users: { search: '', role: '', status: '' },
      organizations: { search: '', role: '' },
      jobs: { search: '', status: '' },
      activity: { action: '', targetType: '', userId: '' }
    },
    pages: {
      users: 1,
      organizations: 1,
      jobs: 1,
      live: 1,
      courses: 1,
      payments: 1,
      subscriptions: 1,
      moderation: 1,
      activity: 1
    }
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }

  async function request(path, opts) {
    opts = opts || {};
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    const token = getAdminToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 25000) : null;
    let res;
    try {
      res = await fetch(api(path), {
        method: opts.method || 'GET',
        headers,
        credentials: 'include',
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: controller ? controller.signal : undefined
      });
    } catch (e) {
      if (timer) clearTimeout(timer);
      throw new Error('Network error: ' + (e && e.message ? e.message : 'request failed'));
    }
    if (timer) clearTimeout(timer);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* non-json */ }
    if (!res.ok) {
      const err = new Error((json && (json.error || json.message)) || text || res.statusText);
      err.status = res.status;
      err.fields = json && json.fields ? json.fields : null;
      throw err;
    }
    return json;
  }

  function toast(msg, tone) {
    const root = $('#adminToasts');
    if (!root) return;
    const t = document.createElement('div');
    t.textContent = msg;
    t.className = 'admin-toast' + (tone === 'warning' ? ' admin-toast-warning' : '');
    if (tone === 'warning') t.style.background = '#b45309';
    root.appendChild(t);
    setTimeout(() => t.remove(), 3000);
  }

  function partialMessage(failedSideEffects) {
    const labels = { job_closure: 'closing active job posts', notification: 'sending the owner notification' };
    const list = Array.isArray(failedSideEffects) ? failedSideEffects : [];
    const names = list.map((name) => labels[name] || String(name).replace(/_/g, ' '));
    return 'Saved, but these follow-up steps failed: ' + (names.length ? names.join(', ') : 'an unnamed step') + '.';
  }

  function showLogin() {
    $('#loginView').hidden = false;
    $('#adminShell').hidden = true;
  }

  function showShell() {
    $('#loginView').hidden = true;
    $('#adminShell').hidden = false;
  }

  function setSidebarCount(key, value) {
    const element = document.querySelector('[data-count="' + key + '"]');
    if (element) element.textContent = Number.isFinite(Number(value)) ? String(Number(value)) : '0';
  }

  async function loadSidebarCounts() {
    if (state.sidebarCountsLoaded) return;
    try {
      const statsData = await request('/api/admin/stats');
      const organizationData = await request('/api/admin/organizations');
      const stats = (statsData && statsData.stats) || {};
      setSidebarCount('users', stats.users);
      setSidebarCount('organizations', organizationData && organizationData.total);
      setSidebarCount('jobs', stats.jobs);
      setSidebarCount('moderation', stats.openReports);
      state.sidebarCountsLoaded = true;
    } catch (error) {
      // Keep the default zero badges if counts cannot be loaded.
    }
  }

  async function doLogin(email, password) {
    const data = await request('/api/login', { method: 'POST', headers: { 'X-Client-Type': 'mobile' }, body: { email, password, client: 'mobile' } });
    if (!data || !data.user || !data.user.isAdmin) {
      try { await request('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
      throw new Error('This account is not an administrator.');
    }
    if (data.token) setAdminToken(data.token);
    state.user = data.user;
    showShell();
    loadSidebarCounts();
    navigate('dashboard');
  }

  function navigate(section) {
    state.section = section;
    $('#adminSectionTitle').textContent = section.charAt(0).toUpperCase() + section.slice(1);
    $all('.admin-nav-item').forEach((b) => b.classList.toggle('is-active', b.dataset.section === section));
    renderSection(section);
  }

  async function renderSection(section) {
    const main = $('#adminMain');
    main.innerHTML = '<p>Loading…</p>';
    try {
      switch (section) {
        case 'dashboard': return renderDashboard(main);
        case 'users': return renderUsers(main);
        case 'organizations': return renderOrganizations(main);
        case 'jobs': return renderJobs(main);
        case 'live': return renderLive(main);
        case 'courses': return renderCourses(main);
        case 'payments': return renderPayments(main);
        case 'subscriptions': return renderSubscriptions(main);
        case 'moderation': return renderModeration(main);
        case 'reports': return renderReports(main);
        case 'activity': return renderActivity(main);
        case 'settings': return renderSettings(main);
        case 'professions': return renderProfessions(main);
        default: main.innerHTML = '<p>Unknown section.</p>';
      }
    } catch (e) {
      main.innerHTML = '<p class="field-error">' + escapeHtml(e.message) + '</p>';
    }
  }

  function escapeHtml(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function table(headers, rows) {
    return '<div class="table-wrap"><table class="data"><thead><tr>' +
      headers.map((h) => '<th>' + escapeHtml(h) + '</th>').join('') +
      '</tr></thead><tbody>' +
      (rows.length ? rows.map((r) => '<tr>' + r.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') : '<tr><td colspan="' + headers.length + '">No records found.</td></tr>') +
      '</tbody></table></div>';
  }

  function pageSlice(items, page) {
    const start = (page - 1) * PAGE_SIZE;
    return items.slice(start, start + PAGE_SIZE);
  }

  function pager(sectionKey, page, total, onChange) {
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (pages <= 1) return '';
    let html = '<div class="toolbar">';
    html += '<button type="button" class="btn btn-ghost btn-sm" data-pager="' + sectionKey + '" data-page="' + Math.max(1, page - 1) + '"' + (page <= 1 ? ' disabled' : '') + '>Previous</button>';
    html += '<span>Page ' + page + ' of ' + pages + '</span>';
    html += '<button type="button" class="btn btn-ghost btn-sm" data-pager="' + sectionKey + '" data-page="' + Math.min(pages, page + 1) + '"' + (page >= pages ? ' disabled' : '') + '>Next</button>';
    html += '</div>';
    setTimeout(() => {
      $all('[data-pager="' + sectionKey + '"]').forEach((btn) => {
        btn.onclick = () => { onChange(Number(btn.dataset.page)); };
      });
    }, 0);
    return html;
  }

  function openModal(html) {
    const root = $('#adminModal');
    if (!root) return;
    root.innerHTML = html;
    root.hidden = false;
    const close = root.querySelector('[data-close-modal]');
    if (close) close.onclick = closeModal;
    root.onclick = (event) => { if (event.target === root) closeModal(); };
  }

  function closeModal() {
    const root = $('#adminModal');
    if (root) { root.hidden = true; root.innerHTML = ''; }
  }

  function money(value) {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Number(value || 0));
  }

  function barChart(rows) {
    const width = 640, height = 220;
    const pad = { top: 16, right: 8, bottom: 26, left: 8 };
    const max = Math.max(...rows.map((r) => r.value), 1);
    const slot = (width - pad.left - pad.right) / rows.length;
    const barWidth = Math.min(34, slot * 0.55);
    const plotHeight = height - pad.top - pad.bottom;
    const bars = rows.map((row, index) => {
      const barHeight = Math.max(2, (row.value / max) * plotHeight);
      const x = pad.left + slot * index + (slot - barWidth) / 2;
      const y = pad.top + plotHeight - barHeight;
      return '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barWidth.toFixed(1) + '" height="' + barHeight.toFixed(1) + '" rx="5" fill="#0f766e" opacity="' + (index === rows.length - 1 ? '0.55' : '1') + '"></rect>' +
        '<text x="' + (x + barWidth / 2).toFixed(1) + '" y="' + (height - 8) + '" text-anchor="middle">' + escapeHtml(row.month) + '</text>';
    }).join('');
    return '<svg class="chart" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="Monthly member sign-ups"><line x1="0" y1="' + (pad.top + plotHeight) + '" x2="' + width + '" y2="' + (pad.top + plotHeight) + '" stroke="#e2e8f0"></line>' + bars + '</svg>';
  }

  function areaChart(rows) {
    const width = 640, height = 200;
    const pad = { top: 14, right: 10, bottom: 26, left: 10 };
    const max = Math.max(...rows.map((r) => r.value), 1);
    const min = Math.min(...rows.map((r) => r.value), 0);
    const plotHeight = height - pad.top - pad.bottom;
    const step = (width - pad.left - pad.right) / Math.max(1, rows.length - 1);
    const points = rows.map((row, index) => {
      const x = pad.left + step * index;
      const ratio = (row.value - min) / Math.max(1, max - min);
      const y = pad.top + plotHeight - ratio * plotHeight;
      return { x, y, row };
    });
    const line = points.map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ');
    const area = pad.left + ',' + (pad.top + plotHeight) + ' ' + line + ' ' + (width - pad.right) + ',' + (pad.top + plotHeight);
    const dots = points.map((p) => '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="3.5" fill="#0d9488"></circle>').join('');
    const labels = points.map((p) => '<text x="' + p.x.toFixed(1) + '" y="' + (height - 8) + '" text-anchor="middle">' + escapeHtml(p.row.month) + '</text>').join('');
    return '<svg class="chart" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="Monthly revenue"><polygon points="' + area + '" fill="#ccfbf1"></polygon><polyline points="' + line + '" fill="none" stroke="#0f766e" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"></polyline>' + dots + labels + '</svg>';
  }

  async function renderDashboard(main) {
    const d = await request('/api/admin/stats');
    const s = (d && d.stats) || {};
    const roles = (d && d.roles) || [];
    const actions = (d && d.recentActions) || [];
    const signups = (d && d.signups) || [];
    const revenueSeries = (d && d.revenueSeries) || [];
    const activeMembers = s.activeUsers || 0;
    const openJobs = s.activeJobs || 0;
    const learners = s.enrollments || 0;
    const mrr = s.revenue || 0;
    const pendingApprovals = s.pendingApprovals || 0;
    let html = '<div class="page-head"><div><h2>Community overview</h2><p>Live statistics from the production database.</p></div></div>';
    html += '<div class="kpi-grid">';
    html += '<div class="kpi-card"><h3>Active members</h3><p class="kpi-value">' + escapeHtml(activeMembers) + '</p></div>';
    html += '<div class="kpi-card"><h3>Open roles</h3><p class="kpi-value">' + escapeHtml(openJobs) + '</p></div>';
    html += '<div class="kpi-card"><h3>Course learners</h3><p class="kpi-value">' + escapeHtml(learners) + '</p></div>';
    html += '<div class="kpi-card"><h3>Revenue</h3><p class="kpi-value">' + escapeHtml(money(mrr)) + '</p><span class="kpi-delta is-flat">Total paid subscription revenue</span></div>';
    html += '</div>';
    html += '<div class="panel-grid">';
    html += '<section class="panel"><div class="panel-head"><div><h3>Member sign-ups</h3><small>Counts by month</small></div><div class="panel-head-actions"><span class="badge badge-amber">Live data</span></div></div>' + (signups.length ? barChart(signups) : '') + '</section>';
    html += '<section class="panel"><div class="panel-head"><div><h3>Paid subscription revenue</h3><small>Last six months</small></div><div class="panel-head-actions"><span class="badge badge-amber">Live data</span></div></div>' + (revenueSeries.length ? areaChart(revenueSeries) : '') + '<div class="chart-legend"><span><i class="legend-swatch"></i>Paid subscription revenue</span></div></section>';
    html += '</div>';
    html += '<div class="panel-grid">';
    html += '<section class="panel"><div class="panel-head"><div><h3>Needs attention</h3><small>' + escapeHtml(pendingApprovals) + ' items awaiting a decision</small></div><div class="panel-head-actions"><button type="button" class="btn btn-secondary btn-sm" data-goto="moderation">Moderation</button></div></div>';
    html += '<ul class="timeline">';
    html += '<li><span class="timeline-icon" aria-hidden="true">J</span><div class="timeline-copy"><strong>' + escapeHtml(s.pendingJobs || 0) + ' job postings</strong> waiting for approval<small>Open the Jobs section to review them</small></div></li>';
    html += '<li><span class="timeline-icon" aria-hidden="true">O</span><div class="timeline-copy"><strong>' + escapeHtml(s.pendingPermissions || 0) + ' organizations</strong> awaiting verification<small>Verify details before approving</small></div></li>';
    html += '<li><span class="timeline-icon" aria-hidden="true">M</span><div class="timeline-copy"><strong>' + escapeHtml(s.openReports || 0) + ' flagged posts</strong> in the moderation queue<small>Review for spam, privacy and accuracy</small></div></li>';
    html += '<li><span class="timeline-icon" aria-hidden="true">U</span><div class="timeline-copy"><strong>' + escapeHtml(s.newUsers7d || 0) + ' new members</strong> in the last 7 days<small>Review new accounts</small></div></li>';
    html += '</ul></section>';
    html += '<section class="panel"><div class="panel-head"><div><h3>Recent activity</h3><small>Audit trail</small></div><div class="panel-head-actions"><button type="button" class="btn btn-ghost btn-sm" data-goto="activity">View all</button></div></div>';
    if (actions.length) {
      html += '<ul class="timeline">' + actions.map((a) => '<li><span class="timeline-icon" aria-hidden="true">' + escapeHtml((a.adminName || 'A').slice(0, 2).toUpperCase()) + '</span><div class="timeline-copy"><strong>' + escapeHtml(a.action || '') + '</strong> — ' + escapeHtml((a.targetType || '') + (a.targetId ? ' #' + a.targetId : '')) + '<small>' + escapeHtml(a.adminName || '') + ' · ' + escapeHtml(formatAdminDate(a.createdAt)) + '</small></div></li>').join('') + '</ul>';
    } else {
      html += '<p class="empty-state">No recent activity.</p>';
    }
    html += '</section></div>';
    html += '<h2 class="section-gap">Roles</h2>';
    html += table(['Role', 'Count'], roles.map((r) => [escapeHtml(r.label || r.role), escapeHtml(r.count)]));
    main.innerHTML = html;
    main.querySelectorAll('[data-goto]').forEach((btn) => { btn.onclick = () => navigate(btn.dataset.goto); });
  }

  function card(label, value) { return '<div class="kpi-card"><h3>' + escapeHtml(label) + '</h3><p class="kpi-value">' + escapeHtml(value) + '</p></div>'; }

  function renderUsers(main) {
    const f = state.filters.users;
    const params = new URLSearchParams();
    if (f.search) params.set('search', f.search);
    if (f.role) params.set('role', f.role);
    if (f.status) params.set('status', f.status);
    request('/api/admin/users' + (params.toString() ? '?' + params.toString() : '')).then((d) => {
      const users = d.users || [];
      const page = state.pages.users;
      const pageUsers = pageSlice(users, page);
      let html = '<div class="toolbar">';
      html += '<label class="field"><span>Search</span><input type="search" id="userSearch" value="' + escapeHtml(f.search) + '"></label>';
      html += '<label class="field"><span>Role</span><select id="userRole">' +
        '<option value="">All roles</option>' +
        ['student','optometrist','optician','optical_technician','shop_owner','company','trainer','recruiter','professional','employer'].map((role) => '<option value="' + role + '"' + (f.role === role ? ' selected' : '') + '>' + escapeHtml(role) + '</option>').join('') +
        '</select></label>';
      html += '<label class="field"><span>Status</span><select id="userStatus">' +
        '<option value="">All</option>' +
        '<option value="active"' + (f.status === 'active' ? ' selected' : '') + '>Active</option>' +
        '<option value="blocked"' + (f.status === 'blocked' ? ' selected' : '') + '>Blocked</option>' +
        '<option value="admin"' + (f.status === 'admin' ? ' selected' : '') + '>Admin</option>' +
        '</select></label>';
      html += '<button type="button" class="btn btn-primary btn-sm" id="userFilterApply">Apply</button>';
      html += '<button type="button" class="btn btn-ghost btn-sm" id="userFilterReset">Reset</button>';
      html += '</div>';
      html += table(['Name', 'Email', 'Role', 'Status', 'Trainer', 'Verified profession', 'Posts/Jobs', 'Actions'], pageUsers.map((u) => [
        escapeHtml(u.name), escapeHtml(u.email), escapeHtml(u.roleLabel || u.role),
        (u.isAdmin ? 'Admin' : (u.isBlocked ? 'Blocked' : 'Active')),
        (u.trainerApproved ? 'Yes' : 'No'),
        escapeHtml(u.verifiedProfessionLabel || u.verifiedProfession || ''),
        escapeHtml(u.postCount + ' / ' + u.jobCount),
        (u.id === state.user.id ? '' :
          ((!u.isAdmin || u.isBlocked) ? '<button class="btn btn-secondary btn-sm" data-action="toggle-block" data-id="' + u.id + '" data-blocked="' + (u.isBlocked ? '1' : '0') + '">' + (u.isBlocked ? 'Unblock' : 'Block') + '</button> ' : '') +
          (!u.isAdmin ? '<button class="btn btn-secondary btn-sm" data-action="suspend" data-id="' + u.id + '">Suspend</button> ' : '') +
          (u.role === 'trainer' || u.role === 'recruiter' ? '<button class="btn btn-secondary btn-sm" data-action="toggle-trainer" data-id="' + u.id + '" data-approved="' + (u.trainerApproved ? '1' : '0') + '">' + (u.trainerApproved ? 'Revoke trainer' : 'Approve trainer') + '</button> ' : '') +
          '<button class="btn btn-secondary btn-sm" data-action="verify-profession" data-id="' + u.id + '">Verify profession</button> ' +
          (u.verifiedProfession ? '<button class="btn btn-secondary btn-sm" data-action="unverify-profession" data-id="' + u.id + '">Remove verification</button> ' : '') +
          (!u.isAdmin ? '<button class="btn btn-secondary btn-sm" data-action="grant-admin" data-id="' + u.id + '">Make admin</button> ' : '<button class="btn btn-secondary btn-sm" data-action="revoke-admin" data-id="' + u.id + '">Remove admin</button> ')
        )
      ]));
      html += pager('users', page, users.length, (nextPage) => { state.pages.users = nextPage; renderSection('users'); });
      main.innerHTML = html;

      $('#userFilterApply').onclick = () => {
        state.filters.users.search = $('#userSearch').value.trim();
        state.filters.users.role = $('#userRole').value;
        state.filters.users.status = $('#userStatus').value;
        state.pages.users = 1;
        renderSection('users');
      };
      $('#userFilterReset').onclick = () => {
        state.filters.users = { search: '', role: '', status: '' };
        state.pages.users = 1;
        renderSection('users');
      };

      main.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.id;
          const action = btn.dataset.action;
          try {
            if (action === 'toggle-block') {
              if (btn.dataset.blocked !== '1') {
                const user = users.find((item) => String(item.id) === String(id));
                const name = user && user.name ? ' "' + user.name + '"' : '';
                const message = 'Block' + name + '? This restricts account access. All current sessions for this user will end, and the user must log in again after unblocking.';
                if (!window.confirm(message)) return;
              }
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: btn.dataset.blocked === '1' ? 'unblock' : 'block' } });
            } else if (action === 'suspend') {
              const user = users.find((item) => String(item.id) === String(id));
              const name = user && user.name ? ' "' + user.name + '"' : '';
              const entered = window.prompt('Reason for suspension' + name + ' (optional):');
              if (entered === null) return;
              const reason = entered || '';
              const message = 'Suspend' + name + '? All sessions for this user will end, and the user will not be able to log in. The reason will be sent to the user.';
              if (!window.confirm(message)) return;
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'suspend', reason } });
            } else if (action === 'toggle-trainer') {
              const user = users.find((item) => String(item.id) === String(id));
              const name = user && user.name ? ' "' + user.name + '"' : '';
              const approve = btn.dataset.approved !== '1';
              const message = approve
                ? 'Approve trainer access for' + name + '? This allows the user to create courses and live classes.'
                : 'Revoke trainer approval from' + name + '? The user can no longer create courses or live classes. Existing content stays.';
              if (!window.confirm(message)) return;
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: approve ? 'approve_trainer' : 'revoke_trainer' } });
            } else if (action === 'verify-profession') {
              const user = users.find((item) => String(item.id) === String(id));
              const name = user && user.name ? ' "' + user.name + '"' : '';
              const entered = window.prompt('Verified profession id for' + name + ' (e.g. optometrist):');
              if (entered === null) return;
              const prof = entered.trim();
              if (!prof) return;
              const message = 'Verify profession "' + prof + '" for' + name + '? This replaces any existing verified profession.';
              if (!window.confirm(message)) return;
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'verify_profession', profession: prof } });
            } else if (action === 'unverify-profession') {
              const user = users.find((item) => String(item.id) === String(id));
              const name = user && user.name ? ' "' + user.name + '"' : '';
              const message = 'Remove profession verification from' + name + '? The user will no longer count as verified for restricted job applications.';
              if (!window.confirm(message)) return;
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'unverify_profession' } });
            } else if (action === 'grant-admin') {
              const user = users.find((item) => String(item.id) === String(id));
              const name = user && user.name ? ' "' + user.name + '"' : '';
              const message = 'Grant administrator access to' + name + '? This gives full Admin Dashboard access. All current sessions for this user will end, and the user must log in again.';
              if (!window.confirm(message)) return;
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'grant_admin' } });
            } else if (action === 'revoke-admin') {
              const user = users.find((item) => String(item.id) === String(id));
              const name = user && user.name ? ' "' + user.name + '"' : '';
              const message = 'Remove administrator access from' + name + '? This removes Admin Dashboard access. All current sessions for this user will end, and the user must log in again.';
              if (!window.confirm(message)) return;
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'revoke_admin' } });
            }
            toast('Done.');
            renderSection('users');
          } catch (e) { toast(e.message); }
        });
      });
    }).catch((e) => { main.innerHTML = '<p class="field-error">' + escapeHtml(e.message) + '</p>'; });
  }

  function orgJobAccessBadge(status) {
    const raw = status === null || status === undefined || status === '' ? 'none' : String(status);
    const key = raw.toLowerCase();
    const labels = { none: 'None', pending: 'Pending', approved: 'Approved', rejected: 'Rejected', revoked: 'Revoked', suspended: 'Suspended' };
    const classes = { none: 'badge-grey', pending: 'badge-amber', approved: 'badge-green', rejected: 'badge-red', revoked: 'badge-red', suspended: 'badge-amber' };
    return '<span class="badge ' + (classes[key] || 'badge-grey') + '">' + escapeHtml(labels[key] || raw) + '</span>';
  }

  function orgAccountBadge(isBlocked) {
    return isBlocked
      ? '<span class="badge badge-red">Blocked</span>'
      : '<span class="badge badge-green">Active</span>';
  }

  function formatAdminDate(value) {
    if (value === null || value === undefined) return 'Not set';
    const text = String(value).trim();
    if (!text) return 'Not set';
    const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(text) ? text.replace(' ', 'T') + 'Z' : text;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return text;
    try {
      return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
    } catch (e) {
      return date.toISOString();
    }
  }

  async function renderOrganizations(main) {
    const f = state.filters.organizations;
    const params = new URLSearchParams();
    if (f.search) params.set('search', f.search);
    if (f.role) params.set('role', f.role);
    request('/api/admin/organizations' + (params.toString() ? '?' + params.toString() : '')).then((d) => {
      const orgs = d.organizations || [];
      const page = state.pages.organizations;
      const pageOrgs = pageSlice(orgs, page);
      const adminId = state.user && state.user.id !== undefined && state.user.id !== null ? String(state.user.id) : '';
      const roleOptions = [['company', 'Company'], ['shop_owner', 'Optical Shop Owner'], ['trainer', 'Trainer'], ['recruiter', 'Recruiter']];
      const permissionActions = {
        none: ['approve'],
        pending: ['approve', 'reject', 'suspend', 'revoke'],
        approved: ['approve', 'reject', 'suspend', 'revoke'],
        rejected: ['approve'],
        revoked: ['approve'],
        suspended: ['approve']
      };
      const permissionLabels = {
        approve: 'Approve jobs',
        reject: 'Reject jobs',
        suspend: 'Suspend jobs',
        revoke: 'Revoke jobs'
      };
      let html = '<div class="toolbar">';
      html += '<label class="field"><span>Search</span><input type="search" id="orgSearch" value="' + escapeHtml(f.search) + '"></label>';
      html += '<label class="field"><span>Role</span><select id="orgRole">' +
        '<option value="">All organization roles</option>' +
        roleOptions.map(([role, label]) => '<option value="' + role + '"' + (f.role === role ? ' selected' : '') + '>' + escapeHtml(label) + '</option>').join('') +
        '</select></label>';
      html += '<button type="button" class="btn btn-primary btn-sm" id="orgFilterApply">Apply</button>';
      html += '<button type="button" class="btn btn-ghost btn-sm" id="orgFilterReset">Reset</button>';
      html += '</div>';
      const total = Number.isFinite(Number(d && d.total)) && Number(d.total) >= 0
        ? Number(d.total)
        : orgs.length;
      const truncated = d && d.truncated === true;
      const countLine = truncated
        ? 'Showing the first 300 of ' + escapeHtml(String(total)) + ' matching organizations.'
        : escapeHtml(String(total)) + ' matching organizations.';
      html += '<p>' + countLine + '</p>';
      html += table(['Account', 'Role', 'Organization', 'Job access', 'Account status', 'Jobs', 'Actions'], pageOrgs.map((o) => {
        const statusKey = String(o.permissionStatus || 'none').toLowerCase();
        const isSelf = adminId !== '' && String(o.id) === adminId;
        const buttons = ['<button class="btn btn-secondary btn-sm" data-action="org-details" data-id="' + o.id + '">Details</button>'];
        (permissionActions[statusKey] || []).forEach((permissionAction) => {
          buttons.push('<button class="btn btn-secondary btn-sm" data-action="perm-' + permissionAction + '" data-id="' + o.id + '">' + escapeHtml(permissionLabels[permissionAction] || permissionAction) + '</button>');
        });
        if (o.isBlocked) {
          buttons.push('<button class="btn btn-secondary btn-sm" data-action="unblock-org" data-id="' + o.id + '">Unblock</button>');
        } else if (!isSelf) {
          buttons.push('<button class="btn btn-secondary btn-sm" data-action="block-org" data-id="' + o.id + '">Block</button>');
        }
        return [
          escapeHtml(o.name || ''), escapeHtml(o.roleLabel || o.role || ''), escapeHtml(o.organizationName || ''),
          orgJobAccessBadge(o.permissionStatus), orgAccountBadge(Boolean(o.isBlocked)),
          escapeHtml((o.activeJobs || 0) + ' active / ' + (o.totalJobs || 0) + ' total'),
          buttons.join(' ')
        ];
      }));
      html += pager('organizations', page, orgs.length, (nextPage) => { state.pages.organizations = nextPage; renderSection('organizations'); });
      main.innerHTML = html;

      const applyOrgFilters = () => {
        state.filters.organizations.search = $('#orgSearch').value.trim();
        state.filters.organizations.role = $('#orgRole').value;
        state.pages.organizations = 1;
        renderSection('organizations');
      };
      $('#orgFilterApply').onclick = applyOrgFilters;
      $('#orgSearch').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          applyOrgFilters();
        }
      });
      $('#orgFilterReset').onclick = () => {
        state.filters.organizations = { search: '', role: '' };
        state.pages.organizations = 1;
        renderSection('organizations');
      };

      const successMessages = {
        'perm-approve': 'Job publishing approved.',
        'perm-reject': 'Job publishing rejected.',
        'perm-suspend': 'Job publishing suspended.',
        'perm-revoke': 'Job publishing revoked.',
        'block-org': 'Account blocked.',
        'unblock-org': 'Account unblocked.'
      };
      main.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const row = btn.closest('tr');
          const rowButtons = row ? Array.from(row.querySelectorAll('[data-action]')) : [btn];
          if (rowButtons.some((item) => item.disabled || item.dataset.busy === '1')) return;
          const id = btn.dataset.id;
          const action = btn.dataset.action;
          const org = orgs.find((item) => String(item.id) === String(id));
          if (action === 'org-details') {
            if (!org) return;
            openModal(
              '<div class="admin-modal">' +
              '<h2>Organization details</h2>' +
              table(['Field', 'Value'], [
                ['Name', escapeHtml(org.name || 'Not set')], ['Email', escapeHtml(org.email || 'Not set')],
                ['Phone', escapeHtml(org.phone || 'Not set')], ['Role', escapeHtml(org.roleLabel || org.role || 'Not set')],
                ['Organization', escapeHtml(org.organizationName || 'Not set')], ['Company size', escapeHtml(org.companySize || 'Not set')],
                ['Founded', escapeHtml(org.founded || 'Not set')], ['Website', escapeHtml(org.website || 'Not set')],
                ['Location', escapeHtml(org.location || 'Not set')],
                ['Account status', orgAccountBadge(Boolean(org.isBlocked))],
                ['Job access', orgJobAccessBadge(org.permissionStatus)],
                ['Job limit', escapeHtml(org.jobLimit === null || org.jobLimit === undefined || org.jobLimit === '' ? 'Not set' : org.jobLimit)],
                ['Job permission note', escapeHtml(org.note || 'Not set')],
                ['Permission requested', escapeHtml(formatAdminDate(org.requestedAt))],
                ['Permission reviewed', escapeHtml(formatAdminDate(org.reviewedAt))],
                ['Active jobs', escapeHtml(org.activeJobs || 0)], ['Total jobs', escapeHtml(org.totalJobs || 0)],
                ['Courses', escapeHtml(org.courseCount || 0)],
                ['Created', escapeHtml(formatAdminDate(org.createdAt))]
              ]) +
              '<div class="admin-modal-actions"><button type="button" class="btn btn-secondary" data-close-modal>Close</button></div>' +
              '</div>'
            );
            return;
          }
          if (!successMessages[action]) return;
          const orgName = org && (org.organizationName || org.name) ? ' "' + (org.organizationName || org.name) + '"' : '';
          let message = '';
          if (action === 'perm-approve') {
            const statusKey = org ? String(org.permissionStatus || 'none').toLowerCase() : 'none';
            message = 'Approve job publishing for' + orgName + '? This grants job-publishing access.' +
              (statusKey === 'none' ? ' The default active job limit is 5.' : '') +
              ' The owner will be notified.';
          } else if (action === 'perm-reject') {
            message = 'Reject job publishing for' + orgName + '? Publishing permission will be rejected. All active and pending jobs will be closed. Existing applications will remain. The owner will be notified.';
          } else if (action === 'perm-suspend') {
            message = 'Suspend job publishing for' + orgName + '? Publishing permission will be suspended. All active and pending jobs will be closed. Existing applications will remain. The owner will be notified.';
          } else if (action === 'perm-revoke') {
            message = 'Revoke job publishing for' + orgName + '? Publishing permission will be revoked. All active and pending jobs will be closed. Existing applications will remain. Approving permission again will not automatically reopen closed jobs.';
          } else if (action === 'block-org') {
            message = 'Block account' + orgName + '? This account will lose access, and all current sessions for this user will end. The owner\'s jobs will be hidden from public listings while the account is blocked. The owner will be notified.';
          } else if (action === 'unblock-org') {
            message = 'Unblock account' + orgName + '? Account access will be restored. Eligible active jobs may become visible again. The owner will be notified.';
          }
          if (!window.confirm(message)) return;
          rowButtons.forEach((item) => {
            item.disabled = true;
            item.dataset.busy = '1';
          });
          try {
            if (action.indexOf('perm-') === 0) {
              const result = await request('/api/admin/job-permissions/' + id, { method: 'PATCH', body: { action: action.slice(5) } });
              if (result && result.partial === true) {
                toast(partialMessage(result.failedSideEffects), 'warning');
                renderSection('organizations');
                return;
              }
            } else {
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: action === 'block-org' ? 'block' : 'unblock' } });
            }
            toast(successMessages[action]);
            renderSection('organizations');
          } catch (e) { toast(e.message); } finally {
            rowButtons.forEach((item) => {
              item.dataset.busy = '';
              item.disabled = false;
            });
          }
        });
      });
    }).catch((e) => { main.innerHTML = '<p class="field-error">' + escapeHtml(e.message) + '</p>'; });
  }

  async function renderJobs(main) {
    const f = state.filters.jobs;
    const params = new URLSearchParams();
    if (f.search) params.set('search', f.search);
    if (f.status) params.set('status', f.status);
    request('/api/admin/jobs' + (params.toString() ? '?' + params.toString() : '')).then((d) => {
      const jobs = d.jobs || [];
      const page = state.pages.jobs;
      const pageJobs = pageSlice(jobs, page);
      let html = '<div class="toolbar">';
      html += '<label class="field"><span>Search</span><input type="search" id="jobSearch" value="' + escapeHtml(f.search) + '"></label>';
      html += '<label class="field"><span>Status</span><select id="jobStatus">' +
        '<option value="">All</option>' +
        ['active','pending','closed','removed'].map((status) => '<option value="' + status + '"' + (f.status === status ? ' selected' : '') + '>' + escapeHtml(status) + '</option>').join('') +
        '</select></label>';
      html += '<button type="button" class="btn btn-primary btn-sm" id="jobFilterApply">Apply</button>';
      html += '<button type="button" class="btn btn-ghost btn-sm" id="jobFilterReset">Reset</button>';
      html += '</div>';
      html += table(['Title', 'Company', 'Status', 'Deadline', 'Actions'], pageJobs.map((j) => {
        const effectiveStatus = j.effectiveStatus || j.status;
        const deadline = j.deadline ? escapeHtml(j.deadline) : 'No deadline';
        const buttons = [];
        if (effectiveStatus === 'pending') {
          buttons.push('<button class="btn btn-secondary btn-sm" data-action="job-approve" data-id="' + j.id + '">Approve</button>');
          buttons.push('<button class="btn btn-secondary btn-sm" data-action="job-reject" data-id="' + j.id + '">Reject</button>');
        }
        if (effectiveStatus === 'active') {
          buttons.push('<button class="btn btn-secondary btn-sm" data-action="job-close" data-id="' + j.id + '">Close</button>');
        }
        if (effectiveStatus === 'closed' || effectiveStatus === 'removed') {
          buttons.push('<button class="btn btn-secondary btn-sm" data-action="job-restore" data-id="' + j.id + '">Restore</button>');
        }
        if (effectiveStatus === 'active' || effectiveStatus === 'pending' || effectiveStatus === 'closed') {
          buttons.push('<button class="btn btn-secondary btn-sm" data-action="job-remove" data-id="' + j.id + '">Remove</button>');
        }
        return [
          escapeHtml(j.title), escapeHtml(j.companyName || (j.author && j.author.name) || ''), escapeHtml(effectiveStatus),
          deadline + (effectiveStatus === 'expired' ? ' <strong>(expired)</strong>' : ''),
          buttons.join(' ')
        ];
      }));
      html += pager('jobs', page, jobs.length, (nextPage) => { state.pages.jobs = nextPage; renderSection('jobs'); });
      main.innerHTML = html;

      $('#jobFilterApply').onclick = () => {
        state.filters.jobs.search = $('#jobSearch').value.trim();
        state.filters.jobs.status = $('#jobStatus').value;
        state.pages.jobs = 1;
        renderSection('jobs');
      };
      $('#jobFilterReset').onclick = () => {
        state.filters.jobs = { search: '', status: '' };
        state.pages.jobs = 1;
        renderSection('jobs');
      };

      const successMessages = {
        approve: 'Job approved.',
        reject: 'Job rejected.',
        close: 'Job closed.',
        restore: 'Job restored.',
        remove: 'Job removed.'
      };
      main.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (btn.disabled || btn.dataset.busy === '1') return;
          const id = btn.dataset.id;
          const action = btn.dataset.action === 'job-approve' ? 'approve' :
            btn.dataset.action === 'job-reject' ? 'reject' :
            btn.dataset.action === 'job-close' ? 'close' :
            btn.dataset.action === 'job-remove' ? 'remove' : 'restore';
          const job = jobs.find((item) => String(item.id) === String(id));
          const title = job && job.title ? ' "' + job.title + '"' : '';
          let message = '';
          if (action === 'approve') {
            message = 'Approve job' + title + '? The job becomes active. It can appear in public listings if it is not expired, and it can accept new applications. The owner will be notified.';
          } else if (action === 'reject') {
            message = 'Reject job' + title + '? The job becomes closed and is hidden from public listings. It stops accepting new applications. Existing applications remain. The owner will be notified that it was not approved.';
          } else if (action === 'close') {
            message = 'Close job' + title + '? The job is hidden from public listings and stops accepting new applications. Existing applications remain. The owner will be notified. You can restore it later.';
          } else if (action === 'restore') {
            message = 'Restore job' + title + '? The job becomes active, not pending. It can appear in public listings if it is not expired, and it accepts new applications again. The owner will be notified.';
          } else {
            message = 'Remove job post' + title + '? It will be hidden from users and stop accepting new applications. Restoring it later will make it active, not pending.';
          }
          if (!window.confirm(message)) return;
          btn.disabled = true;
          btn.dataset.busy = '1';
          try {
            await request('/api/admin/jobs/' + id, { method: 'PATCH', body: { action } });
            toast(successMessages[action]);
            renderSection('jobs');
          } catch (e) { toast(e.message); } finally {
            btn.dataset.busy = '';
            btn.disabled = false;
          }
        });
      });
    }).catch((e) => { main.innerHTML = '<p class="field-error">' + escapeHtml(e.message) + '</p>'; });
  }

  function liveDateTimeValue(value) {
    const date = new Date(value);
    if (isNaN(date.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
      'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function openLiveClassEditModal(c) {
    if (!c) return;
    openModal(
      '<div class="admin-modal">' +
      '<h3>Edit live class</h3>' +
      '<form id="liveClassEditForm">' +
      '<label class="field"><span>Class title</span><input name="title" maxlength="140" value="' + escapeHtml(c.title || '') + '" required></label>' +
      '<label class="field"><span>Date and time</span><input type="datetime-local" name="scheduledAt" value="' + escapeHtml(liveDateTimeValue(c.scheduledAt)) + '" required></label>' +
      '<label class="field"><span>Meeting link (optional)</span><input type="url" name="meetingUrl" placeholder="Leave blank to keep the current video room"></label>' +
      '<label class="field"><span>Description</span><textarea name="description" rows="3" maxlength="3000">' + escapeHtml(c.description || '') + '</textarea></label>' +
      '<p class="field-hint">Trainer: ' + escapeHtml(c.trainer && c.trainer.name ? c.trainer.name : '') + ' \u00b7 ' + escapeHtml(c.durationMinutes || 60) + ' minutes' + (c.courseTitle ? ' \u00b7 ' + escapeHtml(c.courseTitle) : '') + '. Leave the meeting link blank to keep the current video room. Status, duration, course and existing attendance, chat and questions stay the same.</p>' +
      '<div class="admin-modal-actions">' +
      '<button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>' +
      '<button type="submit" class="btn btn-primary">Save changes</button>' +
      '</div></form></div>'
    );
    const form = $('#liveClassEditForm');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await request('/api/live-classes/' + c.id, {
          method: 'PATCH',
          body: {
            title: form.title.value.trim(),
            description: form.description.value.trim(),
            meetingUrl: form.meetingUrl.value.trim(),
            scheduledAt: new Date(form.scheduledAt.value).toISOString()
          }
        });
        closeModal();
        toast('Live class updated.');
        renderSection('live');
      } catch (err) { toast(err.message); }
    });
  }

  async function renderLive(main) {
    const d = await request('/api/admin/live-classes');
    const classes = d.classes || d.liveClasses || d.items || [];
    const page = state.pages.live;
    const pageClasses = pageSlice(classes, page);
    main.innerHTML = table(['Title', 'Trainer', 'Status', 'Scheduled', 'Actions'], pageClasses.map((c) => [
      escapeHtml(c.title), escapeHtml(c.trainer && c.trainer.name ? c.trainer.name : ''), escapeHtml(c.status || ''),
      escapeHtml(formatAdminDate(c.scheduledAt)),
      (c.status === 'scheduled' ? '<button class="btn btn-secondary btn-sm" data-action="live-edit" data-id="' + c.id + '">Edit</button> ' : '') +
      (c.status === 'live' ? '<button class="btn btn-secondary btn-sm" data-action="live-end" data-id="' + c.id + '">End</button> ' : '') +
      (c.status === 'scheduled' || c.status === 'live' ? '<button class="btn btn-secondary btn-sm" data-action="live-cancel" data-id="' + c.id + '">Cancel</button>' : '')
    ])) + pager('live', page, classes.length, (nextPage) => { state.pages.live = nextPage; renderSection('live'); });

    main.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const cls = classes.find((c) => String(c.id) === String(id));
        if (btn.dataset.action === 'live-edit') {
          openLiveClassEditModal(cls);
          return;
        }
        const action = btn.dataset.action === 'live-end' ? 'end' : 'cancel';
        const title = cls && cls.title ? ' "' + cls.title + '"' : '';
        const message = (action === 'end' ? 'End live class' : 'Cancel live class') + title + '? This is a terminal action and cannot be reversed.';
        if (!window.confirm(message)) return;
        try {
          await request('/api/admin/live-classes/' + id, { method: 'PATCH', body: { action } });
          toast('Done.');
          renderSection('live');
        } catch (e) { toast(e.message); }
      });
    });
  }

  async function renderCourses(main) {
    const d = await request('/api/admin/courses');
    const courses = d.courses || [];
    const page = state.pages.courses;
    const pageCourses = pageSlice(courses, page);
    main.innerHTML = table(['Title', 'Status', 'Actions'], pageCourses.map((c) => [
      escapeHtml(c.title), (c.isPublished ? 'Published' : 'Draft'),
      '<button class="btn btn-secondary btn-sm" data-action="course-toggle" data-id="' + c.id + '" data-published="' + (c.isPublished ? '1' : '0') + '">' + (c.isPublished ? 'Unpublish' : 'Publish') + '</button>'
    ])) + pager('courses', page, courses.length, (nextPage) => { state.pages.courses = nextPage; renderSection('courses'); });

    main.querySelectorAll('[data-action="course-toggle"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        try {
          await request('/api/admin/courses/' + id, { method: 'PATCH', body: { action: btn.dataset.published === '1' ? 'unpublish' : 'publish' } });
          toast('Done.');
          renderSection('courses');
        } catch (e) { toast(e.message); }
      });
    });
  }

  async function renderPayments(main) {
    const d = await request('/api/admin/payments');
    const payments = d.payments || [];
    const page = state.pages.payments;
    const pagePayments = pageSlice(payments, page);
    main.innerHTML = table(['User', 'Plan', 'Status', 'Actions'], pagePayments.map((p) => [
      escapeHtml(p.userName || ''), escapeHtml(p.planName || p.plan), escapeHtml(p.status),
      '<button class="btn btn-secondary btn-sm" data-action="pay-paid" data-id="' + p.id + '">Mark paid</button> ' +
      '<button class="btn btn-secondary btn-sm" data-action="pay-refund" data-id="' + p.id + '">Refund</button> ' +
      '<button class="btn btn-secondary btn-sm" data-action="pay-fail" data-id="' + p.id + '">Fail</button>'
    ])) + pager('payments', page, payments.length, (nextPage) => { state.pages.payments = nextPage; renderSection('payments'); });

    main.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const action = btn.dataset.action === 'pay-paid' ? 'mark_paid' : btn.dataset.action === 'pay-refund' ? 'refund' : 'fail';
        const payment = payments.find((p) => String(p.id) === String(id));
        const user = payment && payment.userName ? ' for "' + payment.userName + '"' : '';
        const plan = payment && (payment.planName || payment.plan) ? ' (' + (payment.planName || payment.plan) + ')' : '';
        const message = action === 'mark_paid'
          ? 'Mark payment as paid' + user + plan + '? The payment will be marked paid and an active 30-day subscription will be created or replaced.'
          : action === 'refund'
            ? 'Refund payment' + user + plan + '? The payment will be marked refunded and the matching subscription will be cancelled.'
            : 'Mark payment as failed' + user + plan + '? The payment will be marked failed. This does not change the subscription.';
        if (!window.confirm(message)) return;
        try {
          await request('/api/admin/payments/' + id, { method: 'PATCH', body: { action } });
          toast('Done.');
          renderSection('payments');
        } catch (e) { toast(e.message); }
      });
    });
  }

  async function renderSubscriptions(main) {
    const d = await request('/api/admin/subscriptions');
    const subscriptions = d.subscriptions || [];
    const page = state.pages.subscriptions;
    const pageSubs = pageSlice(subscriptions, page);
    main.innerHTML = table(['User', 'Plan', 'Status', 'Actions'], pageSubs.map((s) => [
      escapeHtml(s.userName || ''), escapeHtml(s.planName || s.plan), escapeHtml(s.status),
      '<button class="btn btn-secondary btn-sm" data-action="sub-activate" data-id="' + s.id + '">Activate</button> ' +
      '<button class="btn btn-secondary btn-sm" data-action="sub-cancel" data-id="' + s.id + '">Cancel</button>'
    ])) + pager('subscriptions', page, subscriptions.length, (nextPage) => { state.pages.subscriptions = nextPage; renderSection('subscriptions'); });

    main.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const subscription = subscriptions.find((s) => String(s.id) === String(id));
        const user = subscription && subscription.userName ? ' for "' + subscription.userName + '"' : '';
        const plan = subscription && (subscription.planName || subscription.plan) ? ' (' + (subscription.planName || subscription.plan) + ')' : '';
        const activate = btn.dataset.action === 'sub-activate';
        const message = activate
          ? 'Activate subscription' + user + plan + '? Activation starts a new 30-day period from the current date and replaces the existing subscription period.'
          : 'Cancel subscription' + user + plan + '? The subscription will be cancelled and the user will be notified.';
        if (!window.confirm(message)) return;
        try {
          await request('/api/admin/subscriptions/' + id, { method: 'PATCH', body: { action: activate ? 'activate' : 'cancel' } });
          toast('Done.');
          renderSection('subscriptions');
        } catch (e) { toast(e.message); }
      });
    });
  }

  async function renderModeration(main) {
    const d = await request('/api/admin/reports');
    const reports = d.reports || [];
    const page = state.pages.moderation;
    const pageReports = pageSlice(reports, page);
    main.innerHTML = table(['Reason', 'Status', 'Reporter', 'Actions'], pageReports.map((r) => [
      escapeHtml(r.reason || ''), escapeHtml(r.status || ''), escapeHtml(r.reporterName || ''),
      '<button class="btn btn-secondary btn-sm" data-action="report-resolve" data-id="' + r.id + '">Resolve</button> ' +
      '<button class="btn btn-secondary btn-sm" data-action="report-dismiss" data-id="' + r.id + '">Dismiss</button>'
    ])) + pager('moderation', page, reports.length, (nextPage) => { state.pages.moderation = nextPage; renderSection('moderation'); });

    main.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        try {
          await request('/api/admin/reports/' + id, { method: 'PATCH', body: { action: btn.dataset.action === 'report-resolve' ? 'resolve' : 'dismiss' } });
          toast('Done.');
          renderSection('moderation');
        } catch (e) { toast(e.message); }
      });
    });
  }

  async function renderReports(main) { return renderModeration(main); }

  async function renderActivity(main) {
    const page = state.pages.activity;
    request('/api/admin/actions').then((d) => {
      const actions = d.actions || [];
      const pageActions = pageSlice(actions, page);
      let html = table(['When', 'Admin user', 'Action', 'Target', 'Details'], pageActions.map((a) => [
        escapeHtml(formatAdminDate(a.createdAt)),
        escapeHtml(a.adminName || ''),
        escapeHtml(a.action || ''),
        escapeHtml((a.targetType || '') + (a.targetId ? ' #' + a.targetId : '')),
        escapeHtml(a.details || '')
      ]));
      html += pager('activity', page, actions.length, (nextPage) => { state.pages.activity = nextPage; renderSection('activity'); });
      main.innerHTML = html;
    }).catch((e) => { main.innerHTML = '<p class="field-error">' + escapeHtml(e.message) + '</p>'; });
  }

  let professionOptions = null;
  async function loadProfessionOptions() {
    if (!professionOptions) {
      professionOptions = await request('/api/admin/registration-options');
    }
    return professionOptions;
  }

  async function saveProfessionOptions(options) {
    professionOptions = await request('/api/admin/registration-options', { method: 'PUT', body: options });
    toast('Profession options saved.');
  }

  async function renderProfessions(main) {
    let options;
    try { options = await loadProfessionOptions(); }
    catch (e) { main.innerHTML = '<p class="field-error">' + escapeHtml(e.message) + '</p>'; return; }
    const professions = (options && options.professions) || [];
    let html = '<div class="page-head"><div><h2>Profession options</h2><p>Add or edit professions and their qualification (subcategory) options. Changes take effect for new registrations immediately.</p></div>';
    html += '<div class="page-head-actions"><button type="button" class="btn btn-primary btn-sm" id="addProfession">Add profession</button></div></div>';
    html += table(['ID', 'Label', 'Role', 'Qualifications', 'Actions'], professions.map((p) => [
      escapeHtml(p.id), escapeHtml(p.label), escapeHtml(p.role),
      escapeHtml((p.qualifications || []).join(', ')),
      '<button class="btn btn-secondary btn-sm" data-action="edit-prof" data-id="' + escapeHtml(p.id) + '">Edit</button> ' +
      '<button class="btn btn-danger btn-sm" data-action="del-prof" data-id="' + escapeHtml(p.id) + '">Delete</button>'
    ]));
    main.innerHTML = html;

    $('#addProfession').onclick = () => openProfessionModal(null);
    main.querySelectorAll('[data-action="edit-prof"]').forEach((btn) => {
      btn.onclick = () => {
        const prof = professions.find((p) => p.id === btn.dataset.id);
        openProfessionModal(prof);
      };
    });
    main.querySelectorAll('[data-action="del-prof"]').forEach((btn) => {
      btn.onclick = async () => {
        if (!window.confirm('Delete this profession?')) return;
        const next = professions.filter((p) => p.id !== btn.dataset.id);
        await saveProfessionOptions({ professions: next, workplaceTypes: options.workplaceTypes, experienceLevels: options.experienceLevels, states: options.states });
        professionOptions = null;
        renderSection('professions');
      };
    });
  }

  function openProfessionModal(prof) {
    const isNew = !prof;
    openModal(
      '<div class="admin-modal">' +
      '<h3>' + (isNew ? 'Add profession' : 'Edit profession') + '</h3>' +
      '<form id="profForm">' +
      '<label class="field"><span>ID (slug)</span><input name="id" value="' + escapeHtml(prof ? prof.id : '') + '" ' + (isNew ? '' : 'readonly') + ' required></label>' +
      '<label class="field"><span>Label</span><input name="label" value="' + escapeHtml(prof ? prof.label : '') + '" required></label>' +
      '<label class="field"><span>Role</span><input name="role" value="' + escapeHtml(prof ? prof.role : 'professional') + '" required></label>' +
      '<label class="field"><span>Qualifications (one per line)</span><textarea name="quals" rows="6">' + escapeHtml((prof ? (prof.qualifications || []) : []).join('\n')) + '</textarea></label>' +
      '<div class="admin-modal-actions">' +
      '<button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>' +
      '<button type="submit" class="btn btn-primary">Save</button>' +
      '</div></form></div>'
    );
    const form = $('#profForm');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const opts = await loadProfessionOptions();
      const list = (opts.professions || []).slice();
      const id = form.id.value.trim();
      const entry = {
        id,
        label: form.label.value.trim(),
        role: form.role.value.trim(),
        qualifications: form.quals.value.split('\n').map((s) => s.trim()).filter(Boolean)
      };
      const idx = list.findIndex((p) => p.id === id);
      if (idx >= 0) list[idx] = entry; else list.push(entry);
      await saveProfessionOptions({ professions: list, workplaceTypes: opts.workplaceTypes, experienceLevels: opts.experienceLevels, states: opts.states });
      professionOptions = null;
      closeModal();
      renderSection('professions');
    });
  }

  async function renderSettings(main) {
    let currentEmail = '';
    try {
      const me = await request('/api/me');
      currentEmail = (me && me.user && me.user.email) || '';
    } catch (e) { currentEmail = ''; }
    main.innerHTML = '<section class="panel"><h2>Administrator credentials</h2>' +
      '<form id="adminCredForm">' +
      '<label class="field"><span>Current password</span><input type="password" name="currentPassword" autocomplete="current-password" required></label>' +
      '<label class="field"><span>New email</span><input type="email" name="email" value="' + escapeHtml(currentEmail) + '" required></label>' +
      '<label class="field"><span>New password (optional)</span><input type="password" name="newPassword" autocomplete="new-password" minlength="8"></label>' +
      '<label class="field"><span>Confirm new password</span><input type="password" name="confirmPassword" autocomplete="new-password" minlength="8"></label>' +
      '<button class="btn btn-primary" type="submit">Update credentials</button>' +
      '<p id="adminCredErr" class="field-error" hidden></p></form></section>';
    $('#adminCredForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const err = $('#adminCredErr');
      err.hidden = true;
      try {
        await request('/api/admin/credentials', { method: 'POST', body: {
          currentPassword: f.currentPassword.value,
          email: f.email.value.trim(),
          newPassword: f.newPassword.value,
          confirmPassword: f.confirmPassword.value
        } });
        f.newPassword.value = '';
        f.confirmPassword.value = '';
        toast('Credentials updated.');
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        if (ex.fields) {
          const first = Object.values(ex.fields)[0];
          if (first) err.textContent = first;
        }
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const loginForm = $('#loginForm');
    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = loginForm.email.value.trim();
        const password = loginForm.password.value;
        const err = $('#loginError');
        err.hidden = true;
        try {
          await doLogin(email, password);
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
        }
      });
    }
    $all('.admin-nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        navigate(btn.dataset.section);
        const shell = $('#adminShell');
        if (shell) shell.classList.remove('nav-open');
        document.body.classList.remove('nav-locked');
      });
    });

    const menuBtn = document.querySelector('[data-admin-menu]');
    const scrim = document.querySelector('[data-admin-scrim]');
    const shell = $('#adminShell');
    function closeNav() {
      if (shell) shell.classList.remove('nav-open');
      document.body.classList.remove('nav-locked');
    }
    function openNav() {
      if (shell) shell.classList.add('nav-open');
      document.body.classList.add('nav-locked');
    }
    if (menuBtn) {
      menuBtn.addEventListener('click', () => {
        if (shell && shell.classList.contains('nav-open')) closeNav(); else openNav();
      });
    }
    if (scrim) scrim.addEventListener('click', closeNav);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeNav();
    });
    const logout = document.querySelector('[data-admin-logout]');
    if (logout) logout.addEventListener('click', async () => {
      try { await request('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
      clearAdminToken();
      state.user = null;
      showLogin();
    });
    request('/api/me').then((d) => {
      if (d && d.user && d.user.isAdmin) { state.user = d.user; showShell(); loadSidebarCounts(); navigate('dashboard'); }
      else { clearAdminToken(); showLogin(); }
    }).catch(() => { clearAdminToken(); showLogin(); });
  });
})();
