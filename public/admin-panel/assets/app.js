/* Real admin panel — backed by the Optical Community API. */
(function () {
  'use strict';

  const cfg = window.ADMIN_PANEL_CONFIG || {};
  const API_BASE = (cfg.API_BASE_URL || '').replace(/\/+$/, '');
  const api = (path) => API_BASE + path;

  const state = { user: null, section: 'dashboard' };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }

  async function request(path, opts) {
    opts = opts || {};
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    const res = await fetch(api(path), {
      method: opts.method || 'GET',
      headers,
      credentials: 'include',
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* non-json */ }
    if (!res.ok) {
      const err = new Error((json && (json.error || json.message)) || text || res.statusText);
      err.status = res.status;
      throw err;
    }
    return json;
  }

  function toast(msg) {
    const root = $('#adminToasts');
    if (!root) return;
    const t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = 'background:#0f172a;color:#fff;padding:8px 12px;border-radius:8px;margin:6px 0;font-size:13px;';
    root.appendChild(t);
    setTimeout(() => t.remove(), 3000);
  }

  function showLogin() {
    $('#loginView').hidden = false;
    $('#adminShell').hidden = true;
  }

  function showShell() {
    $('#loginView').hidden = true;
    $('#adminShell').hidden = false;
  }

  async function doLogin(email, password) {
    const data = await request('/api/login', { method: 'POST', body: { email, password } });
    if (!data || !data.user || !data.user.isAdmin) {
      // log out to be safe
      try { await request('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
      throw new Error('This account is not an administrator.');
    }
    state.user = data.user;
    showShell();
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
        default: main.innerHTML = '<p>Unknown section.</p>';
      }
    } catch (e) {
      main.innerHTML = '<p class="field-error">' + escapeHtml(e.message) + '</p>';
    }
  }

  function escapeHtml(s) { return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function table(headers, rows) {
    return '<table class="admin-table"><thead><tr>' +
      headers.map((h) => '<th>' + escapeHtml(h) + '</th>').join('') +
      '</tr></thead><tbody>' +
      rows.map((r) => '<tr>' + r.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') +
      '</tbody></table>';
  }

  async function renderDashboard(main) {
    const d = await request('/api/admin/stats');
    const s = d.stats || d;
    main.innerHTML = '<div class="admin-cards">' +
      card('Users', s.users) + card('Active', s.activeUsers) + card('Blocked', s.blockedUsers) +
      card('Admins', s.admins) + card('Posts', s.posts) + card('Jobs', s.jobs) +
      card('Active jobs', s.activeJobs) + card('Pending jobs', s.pendingJobs) +
      card('Pending permissions', s.pendingPermissions) + card('Recruiters', s.recruiters) +
      card('Trainers', s.trainingInstitutes) + '</div>';
  }
  function card(label, value) { return '<div class="side-card rail-card"><h3>' + escapeHtml(label) + '</h3><p style="font-size:24px;font-weight:700;">' + escapeHtml(value) + '</p></div>'; }

  async function renderUsers(main) {
    const d = await request('/api/admin/users');
    const rows = (d.users || []).map((u) => [
      escapeHtml(u.name), escapeHtml(u.email), escapeHtml(u.role),
      u.isAdmin ? 'Admin' : (u.isBlocked ? 'Blocked' : 'Active'),
      u.trainerApproved ? 'Yes' : 'No',
      (u.isAdmin ? '' :
        '<button data-action="toggle-block" data-id="' + u.id + '" data-blocked="' + (u.isBlocked ? '1' : '0') + '">' + (u.isBlocked ? 'Unblock' : 'Block') + '</button> ' +
        (u.role === 'trainer' ? '<button data-action="toggle-trainer" data-id="' + u.id + '" data-approved="' + (u.trainerApproved ? '1' : '0') + '">' + (u.trainerApproved ? 'Revoke trainer' : 'Approve trainer') + '</button> ' : '') +
        '<button data-action="verify-profession" data-id="' + u.id + '">Verify profession</button>'
      )
    ]);
    main.innerHTML = table(['Name', 'Email', 'Role', 'Status', 'Trainer', 'Actions'], rows);
    main.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const action = btn.dataset.action;
        try {
          if (action === 'toggle-block') {
            await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: btn.dataset.blocked === '1' ? 'unblock' : 'block' } });
          } else if (action === 'toggle-trainer') {
            await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: btn.dataset.approved === '1' ? 'revoke_trainer' : 'approve_trainer' } });
          } else if (action === 'verify-profession') {
            const prof = prompt('Verified profession id (e.g. optometrist):');
            if (!prof) return;
            await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'verify_profession', profession: prof } });
          }
          toast('Done.');
          renderSection('users');
        } catch (e) { toast(e.message); }
      });
    });
  }

  async function renderOrganizations(main) {
    const d = await request('/api/admin/organizations');
    const rows = (d.organizations || []).map((o) => [
      escapeHtml(o.name || o.organizationName || ''), escapeHtml(o.role),
      escapeHtml(o.organizationName || ''), escapeHtml(o.permissionStatus || 'none'),
      '<button data-action="perm-approve" data-id="' + o.id + '">Approve jobs</button> ' +
      '<button data-action="perm-revoke" data-id="' + o.id + '">Revoke jobs</button>'
    ]);
    main.innerHTML = table(['Account', 'Role', 'Organization', 'Job access', 'Actions'], rows);
    main.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        try {
          await request('/api/admin/job-permissions/' + id, {
            method: 'PATCH',
            body: { action: btn.dataset.action === 'perm-approve' ? 'approve' : 'revoke' }
          });
          toast('Done.');
          renderSection('organizations');
        } catch (e) { toast(e.message); }
      });
    });
  }

  async function renderJobs(main) {
    const d = await request('/api/admin/jobs');
    const rows = (d.jobs || []).map((j) => [
      escapeHtml(j.title), escapeHtml(j.companyName || (j.author && j.author.name) || ''),
      escapeHtml(j.effectiveStatus || j.status),
      '<button data-action="job-approve" data-id="' + j.id + '">Approve</button> ' +
      '<button data-action="job-reject" data-id="' + j.id + '">Reject</button>'
    ]);
    main.innerHTML = table(['Title', 'Company', 'Status', 'Actions'], rows);
    main.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        try {
          await request('/api/admin/jobs/' + id, { method: 'PATCH', body: { action: btn.dataset.action === 'job-approve' ? 'approve' : 'reject' } });
          toast('Done.');
          renderSection('jobs');
        } catch (e) { toast(e.message); }
      });
    });
  }

  async function renderLive(main) {
    const d = await request('/api/admin/live-classes');
    const rows = (d.classes || d.liveClasses || d.items || []).map((c) => [
      escapeHtml(c.title), escapeHtml(c.status || ''), escapeHtml(c.scheduledAt || '')
    ]);
    main.innerHTML = table(['Title', 'Status', 'Scheduled'], rows);
  }

  async function renderCourses(main) {
    const d = await request('/api/admin/courses');
    const rows = (d.courses || []).map((c) => [
      escapeHtml(c.title), (c.isPublished ? 'Published' : 'Draft'),
      '<button data-action="course-toggle" data-id="' + c.id + '" data-published="' + (c.isPublished ? '1' : '0') + '">' + (c.isPublished ? 'Unpublish' : 'Publish') + '</button>'
    ]);
    main.innerHTML = table(['Title', 'Status', 'Actions'], rows);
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
    const rows = (d.payments || []).map((p) => [
      escapeHtml(p.userName || ''), escapeHtml(p.planName || p.plan), escapeHtml(p.status),
      '<button data-action="pay-paid" data-id="' + p.id + '">Mark paid</button> ' +
      '<button data-action="pay-refund" data-id="' + p.id + '">Refund</button> ' +
      '<button data-action="pay-fail" data-id="' + p.id + '">Fail</button>'
    ]);
    main.innerHTML = table(['User', 'Plan', 'Status', 'Actions'], rows);
    main.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const action = btn.dataset.action === 'pay-paid' ? 'mark_paid' : btn.dataset.action === 'pay-refund' ? 'refund' : 'fail';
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
    const rows = (d.subscriptions || []).map((s) => [
      escapeHtml(s.userName || ''), escapeHtml(s.planName || s.plan), escapeHtml(s.status),
      '<button data-action="sub-activate" data-id="' + s.id + '">Activate</button> ' +
      '<button data-action="sub-cancel" data-id="' + s.id + '">Cancel</button>'
    ]);
    main.innerHTML = table(['User', 'Plan', 'Status', 'Actions'], rows);
    main.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        try {
          await request('/api/admin/subscriptions/' + id, { method: 'PATCH', body: { action: btn.dataset.action === 'sub-activate' ? 'activate' : 'cancel' } });
          toast('Done.');
          renderSection('subscriptions');
        } catch (e) { toast(e.message); }
      });
    });
  }

  async function renderModeration(main) {
    const d = await request('/api/admin/reports');
    const rows = (d.reports || []).map((r) => [
      escapeHtml(r.reason || ''), escapeHtml(r.status || ''),
      '<button data-action="report-resolve" data-id="' + r.id + '">Resolve</button>'
    ]);
    main.innerHTML = table(['Reason', 'Status', 'Actions'], rows);
    main.querySelectorAll('[data-action="report-resolve"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        try {
          await request('/api/admin/reports/' + id, { method: 'PATCH', body: { action: 'resolve' } });
          toast('Done.');
          renderSection('moderation');
        } catch (e) { toast(e.message); }
      });
    });
  }

  async function renderReports(main) { return renderModeration(main); }

  async function renderActivity(main) {
    const d = await request('/api/admin/activity');
    const rows = (d.events || d.activity || d.items || []).map((a) => [
      escapeHtml(a.action || ''), escapeHtml(a.targetType || ''), escapeHtml(a.createdAt || '')
    ]);
    main.innerHTML = table(['Action', 'Target', 'When'], rows);
  }

  async function renderSettings(main) {
    main.innerHTML = '<section class="side-card rail-card"><h2>Change admin password</h2>' +
      '<form id="adminPwForm"><label class="field"><span>Current password</span><input type="password" name="currentPassword" required></label>' +
      '<label class="field"><span>New password</span><input type="password" name="newPassword" minlength="8" required></label>' +
      '<label class="field"><span>Confirm</span><input type="password" name="confirmPassword" minlength="8" required></label>' +
      '<button class="btn btn-primary" type="submit">Update</button><p id="adminPwErr" class="field-error" hidden></p></form></section>';
    $('#adminPwForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const err = $('#adminPwErr');
      err.hidden = true;
      try {
        await request('/api/profile/password', { method: 'POST', body: {
          currentPassword: f.currentPassword.value,
          newPassword: f.newPassword.value,
          confirmPassword: f.confirmPassword.value
        } });
        f.reset();
        toast('Password updated.');
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  }

  // Wire up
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
      btn.addEventListener('click', () => navigate(btn.dataset.section));
    });
    const logout = document.querySelector('[data-admin-logout]');
    if (logout) logout.addEventListener('click', async () => {
      try { await request('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
      state.user = null;
      showLogin();
    });
    // Try existing session
    request('/api/me').then((d) => {
      if (d && d.user && d.user.isAdmin) { state.user = d.user; showShell(); navigate('dashboard'); }
      else showLogin();
    }).catch(() => showLogin());
  });
})();
