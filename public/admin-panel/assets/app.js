/* Real admin panel — backed by the Optical Community API. */
(function () {
  'use strict';

  const cfg = window.ADMIN_PANEL_CONFIG || {};
  const API_BASE = (cfg.API_BASE_URL || '').replace(/\/+$/, '');
  const api = (path) => API_BASE + path;

  const PAGE_SIZE = 15;
  const state = {
    user: null,
    section: 'dashboard',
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
      err.fields = json && json.fields ? json.fields : null;
      throw err;
    }
    return json;
  }

  function toast(msg) {
    const root = $('#adminToasts');
    if (!root) return;
    const t = document.createElement('div');
    t.textContent = msg;
    t.className = 'admin-toast';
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

  function escapeHtml(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function table(headers, rows) {
    return '<table class="admin-table"><thead><tr>' +
      headers.map((h) => '<th>' + escapeHtml(h) + '</th>').join('') +
      '</tr></thead><tbody>' +
      (rows.length ? rows.map((r) => '<tr>' + r.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') : '<tr><td colspan="' + headers.length + '">No records found.</td></tr>') +
      '</tbody></table>';
  }

  function pageSlice(items, page) {
    const start = (page - 1) * PAGE_SIZE;
    return items.slice(start, start + PAGE_SIZE);
  }

  function pager(sectionKey, page, total, onChange) {
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (pages <= 1) return '';
    let html = '<div class="admin-pager admin-filter-row">';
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

  async function renderDashboard(main) {
    const d = await request('/api/admin/stats');
    const s = (d && d.stats) || {};
    const roles = (d && d.roles) || [];
    const actions = (d && d.recentActions) || [];
    const cards = [
      ['Users', s.users], ['Active', s.activeUsers], ['Blocked', s.blockedUsers], ['Admins', s.admins],
      ['Posts', s.posts], ['Comments', s.comments], ['Jobs', s.jobs], ['Active jobs', s.activeJobs],
      ['Pending jobs', s.pendingJobs], ['Pending permissions', s.pendingPermissions], ['Recruiters', s.recruiters],
      ['Trainers', s.trainingInstitutes], ['Companies', s.companies], ['Connections', s.connections],
      ['New users (7d)', s.newUsers7d], ['Posts (7d)', s.posts7d], ['Applications', s.applications],
      ['Conversations', s.conversations], ['Messages', s.messages], ['Courses', s.courses],
      ['Published courses', s.publishedCourses], ['Enrollments', s.enrollments], ['Certificates', s.certificates],
      ['Live classes', s.liveClasses], ['Upcoming classes', s.upcomingClasses],
      ['Active subscriptions', s.activeSubscriptions], ['Pending payments', s.pendingPayments],
      ['Revenue', s.revenue]
    ];
    let html = '<div class="admin-cards">' + cards.map(([label, value]) => card(label, value)).join('') + '</div>';
    html += '<h2 class="admin-section-gap">Roles</h2>';
    html += table(['Role', 'Count'], roles.map((r) => [escapeHtml(r.label || r.role), escapeHtml(r.count)]));
    html += '<h2 class="admin-section-gap">Recent admin actions</h2>';
    html += table(['When', 'Admin', 'Action', 'Target', 'Details'], actions.map((a) => [
      escapeHtml(a.createdAt || ''), escapeHtml(a.adminName || ''), escapeHtml(a.action || ''),
      escapeHtml((a.targetType || '') + (a.targetId ? ' #' + a.targetId : '')), escapeHtml(a.details || '')
    ]));
    main.innerHTML = html;
  }

  function card(label, value) { return '<div class="side-card rail-card"><h3>' + escapeHtml(label) + '</h3><p class="admin-stat-value">' + escapeHtml(value) + '</p></div>'; }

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
      let html = '<div class="admin-filter-row">';
      html += '<label class="field admin-filter-wide"><span>Search</span><input type="search" id="userSearch" value="' + escapeHtml(f.search) + '"></label>';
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
          '<button data-action="toggle-block" data-id="' + u.id + '" data-blocked="' + (u.isBlocked ? '1' : '0') + '">' + (u.isBlocked ? 'Unblock' : 'Block') + '</button> ' +
          '<button data-action="suspend" data-id="' + u.id + '">Suspend</button> ' +
          (u.role === 'trainer' || u.role === 'recruiter' ? '<button data-action="toggle-trainer" data-id="' + u.id + '" data-approved="' + (u.trainerApproved ? '1' : '0') + '">' + (u.trainerApproved ? 'Revoke trainer' : 'Approve trainer') + '</button> ' : '') +
          '<button data-action="verify-profession" data-id="' + u.id + '">Verify profession</button> ' +
          (u.verifiedProfession ? '<button data-action="unverify-profession" data-id="' + u.id + '">Remove verification</button> ' : '') +
          (!u.isAdmin ? '<button data-action="grant-admin" data-id="' + u.id + '">Make admin</button> ' : '<button data-action="revoke-admin" data-id="' + u.id + '">Remove admin</button> ')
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
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: btn.dataset.blocked === '1' ? 'unblock' : 'block' } });
            } else if (action === 'suspend') {
              const reason = window.prompt('Reason for suspension (optional):') || '';
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'suspend', reason } });
            } else if (action === 'toggle-trainer') {
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: btn.dataset.approved === '1' ? 'revoke_trainer' : 'approve_trainer' } });
            } else if (action === 'verify-profession') {
              const prof = window.prompt('Verified profession id (e.g. optometrist):');
              if (!prof) return;
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'verify_profession', profession: prof } });
            } else if (action === 'unverify-profession') {
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'unverify_profession' } });
            } else if (action === 'grant-admin') {
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'grant_admin' } });
            } else if (action === 'revoke-admin') {
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'revoke_admin' } });
            }
            toast('Done.');
            renderSection('users');
          } catch (e) { toast(e.message); }
        });
      });
    }).catch((e) => { main.innerHTML = '<p class="field-error">' + escapeHtml(e.message) + '</p>'; });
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
      let html = '<div class="admin-filter-row">';
      html += '<label class="field admin-filter-wide"><span>Search</span><input type="search" id="orgSearch" value="' + escapeHtml(f.search) + '"></label>';
      html += '<label class="field"><span>Role</span><select id="orgRole">' +
        '<option value="">All organization roles</option>' +
        ['company','trainer','recruiter'].map((role) => '<option value="' + role + '"' + (f.role === role ? ' selected' : '') + '>' + escapeHtml(role) + '</option>').join('') +
        '</select></label>';
      html += '<button type="button" class="btn btn-primary btn-sm" id="orgFilterApply">Apply</button>';
      html += '<button type="button" class="btn btn-ghost btn-sm" id="orgFilterReset">Reset</button>';
      html += '</div>';
      html += table(['Account', 'Role', 'Organization', 'Job access', 'Jobs', 'Actions'], pageOrgs.map((o) => [
        escapeHtml(o.name || ''), escapeHtml(o.roleLabel || o.role), escapeHtml(o.organizationName || ''),
        escapeHtml(o.permissionStatus || 'none'), escapeHtml((o.activeJobs || 0) + ' active / ' + (o.totalJobs || 0) + ' total'),
        '<button data-action="org-details" data-id="' + o.id + '">Details</button> ' +
        '<button data-action="perm-approve" data-id="' + o.id + '">Approve jobs</button> ' +
        '<button data-action="perm-revoke" data-id="' + o.id + '">Revoke jobs</button> ' +
        (o.isBlocked ? '<button data-action="unblock-org" data-id="' + o.id + '">Unblock</button>' : '<button data-action="block-org" data-id="' + o.id + '">Block</button>')
      ]));
      html += pager('organizations', page, orgs.length, (nextPage) => { state.pages.organizations = nextPage; renderSection('organizations'); });
      main.innerHTML = html;

      $('#orgFilterApply').onclick = () => {
        state.filters.organizations.search = $('#orgSearch').value.trim();
        state.filters.organizations.role = $('#orgRole').value;
        state.pages.organizations = 1;
        renderSection('organizations');
      };
      $('#orgFilterReset').onclick = () => {
        state.filters.organizations = { search: '', role: '' };
        state.pages.organizations = 1;
        renderSection('organizations');
      };

      main.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.id;
          const action = btn.dataset.action;
          try {
            if (action === 'org-details') {
              const org = orgs.find((item) => String(item.id) === String(id));
              if (!org) return;
              openModal(
                '<div class="side-card rail-card admin-modal-card">' +
                '<h2>Organization details</h2>' +
                table(['Field', 'Value'], [
                  ['Name', escapeHtml(org.name)], ['Email', escapeHtml(org.email)], ['Role', escapeHtml(org.roleLabel || org.role)],
                  ['Organization', escapeHtml(org.organizationName || '')], ['Company size', escapeHtml(org.companySize || '')],
                  ['Founded', escapeHtml(org.founded || '')], ['Website', escapeHtml(org.website || '')],
                  ['Location', escapeHtml(org.location || '')], ['Job access', escapeHtml(org.permissionStatus || 'none')],
                  ['Active jobs', escapeHtml(org.activeJobs || 0)], ['Total jobs', escapeHtml(org.totalJobs || 0)],
                  ['Courses', escapeHtml(org.courseCount || 0)], ['Created', escapeHtml(org.createdAt || '')]
                ]) +
                '<div class="admin-modal-actions"><button type="button" class="btn btn-secondary" data-close-modal>Close</button></div>' +
                '</div>'
              );
            } else if (action === 'perm-approve') {
              await request('/api/admin/job-permissions/' + id, { method: 'PATCH', body: { action: 'approve' } });
            } else if (action === 'perm-revoke') {
              await request('/api/admin/job-permissions/' + id, { method: 'PATCH', body: { action: 'revoke' } });
            } else if (action === 'block-org') {
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'block' } });
            } else if (action === 'unblock-org') {
              await request('/api/admin/users/' + id, { method: 'PATCH', body: { action: 'unblock' } });
            }
            if (action !== 'org-details') {
              toast('Done.');
              renderSection('organizations');
            }
          } catch (e) { toast(e.message); }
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
      let html = '<div class="admin-filter-row">';
      html += '<label class="field admin-filter-wide"><span>Search</span><input type="search" id="jobSearch" value="' + escapeHtml(f.search) + '"></label>';
      html += '<label class="field"><span>Status</span><select id="jobStatus">' +
        '<option value="">All</option>' +
        ['active','pending','closed','removed'].map((status) => '<option value="' + status + '"' + (f.status === status ? ' selected' : '') + '>' + escapeHtml(status) + '</option>').join('') +
        '</select></label>';
      html += '<button type="button" class="btn btn-primary btn-sm" id="jobFilterApply">Apply</button>';
      html += '<button type="button" class="btn btn-ghost btn-sm" id="jobFilterReset">Reset</button>';
      html += '</div>';
      html += table(['Title', 'Company', 'Status', 'Actions'], pageJobs.map((j) => [
        escapeHtml(j.title), escapeHtml(j.companyName || (j.author && j.author.name) || ''), escapeHtml(j.effectiveStatus || j.status),
        '<button data-action="job-approve" data-id="' + j.id + '">Approve</button> ' +
        '<button data-action="job-reject" data-id="' + j.id + '">Reject</button> ' +
        '<button data-action="job-close" data-id="' + j.id + '">Close</button> ' +
        '<button data-action="job-remove" data-id="' + j.id + '">Remove</button> ' +
        '<button data-action="job-restore" data-id="' + j.id + '">Restore</button>'
      ]));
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

      main.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.id;
          const action = btn.dataset.action === 'job-approve' ? 'approve' :
            btn.dataset.action === 'job-reject' ? 'reject' :
            btn.dataset.action === 'job-close' ? 'close' :
            btn.dataset.action === 'job-remove' ? 'remove' : 'restore';
          try {
            await request('/api/admin/jobs/' + id, { method: 'PATCH', body: { action } });
            toast('Done.');
            renderSection('jobs');
          } catch (e) { toast(e.message); }
        });
      });
    }).catch((e) => { main.innerHTML = '<p class="field-error">' + escapeHtml(e.message) + '</p>'; });
  }

  async function renderLive(main) {
    const d = await request('/api/admin/live-classes');
    const classes = d.classes || d.liveClasses || d.items || [];
    const page = state.pages.live;
    const pageClasses = pageSlice(classes, page);
    main.innerHTML = table(['Title', 'Trainer', 'Status', 'Scheduled', 'Actions'], pageClasses.map((c) => [
      escapeHtml(c.title), escapeHtml(c.trainer && c.trainer.name ? c.trainer.name : ''), escapeHtml(c.status || ''),
      escapeHtml(c.scheduledAt || ''),
      '<button data-action="live-end" data-id="' + c.id + '">End</button> ' +
      '<button data-action="live-cancel" data-id="' + c.id + '">Cancel</button>'
    ])) + pager('live', page, classes.length, (nextPage) => { state.pages.live = nextPage; renderSection('live'); });

    main.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const action = btn.dataset.action === 'live-end' ? 'end' : 'cancel';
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
      '<button data-action="course-toggle" data-id="' + c.id + '" data-published="' + (c.isPublished ? '1' : '0') + '">' + (c.isPublished ? 'Unpublish' : 'Publish') + '</button>'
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
      '<button data-action="pay-paid" data-id="' + p.id + '">Mark paid</button> ' +
      '<button data-action="pay-refund" data-id="' + p.id + '">Refund</button> ' +
      '<button data-action="pay-fail" data-id="' + p.id + '">Fail</button>'
    ])) + pager('payments', page, payments.length, (nextPage) => { state.pages.payments = nextPage; renderSection('payments'); });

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
    const subscriptions = d.subscriptions || [];
    const page = state.pages.subscriptions;
    const pageSubs = pageSlice(subscriptions, page);
    main.innerHTML = table(['User', 'Plan', 'Status', 'Actions'], pageSubs.map((s) => [
      escapeHtml(s.userName || ''), escapeHtml(s.planName || s.plan), escapeHtml(s.status),
      '<button data-action="sub-activate" data-id="' + s.id + '">Activate</button> ' +
      '<button data-action="sub-cancel" data-id="' + s.id + '">Cancel</button>'
    ])) + pager('subscriptions', page, subscriptions.length, (nextPage) => { state.pages.subscriptions = nextPage; renderSection('subscriptions'); });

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
    const reports = d.reports || [];
    const page = state.pages.moderation;
    const pageReports = pageSlice(reports, page);
    main.innerHTML = table(['Reason', 'Status', 'Reporter', 'Actions'], pageReports.map((r) => [
      escapeHtml(r.reason || ''), escapeHtml(r.status || ''), escapeHtml(r.reporterName || ''),
      '<button data-action="report-resolve" data-id="' + r.id + '">Resolve</button> ' +
      '<button data-action="report-dismiss" data-id="' + r.id + '">Dismiss</button>'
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
    const f = state.filters.activity;
    const params = new URLSearchParams();
    if (f.action) params.set('action', f.action);
    if (f.targetType) params.set('targetType', f.targetType);
    if (f.userId) params.set('userId', f.userId);
    params.set('limit', '100');
    request('/api/admin/activity?' + params.toString()).then((d) => {
      const events = d.events || d.activity || d.items || [];
      const page = state.pages.activity;
      const pageEvents = pageSlice(events, page);
      let html = '<div class="admin-filter-row">';
      html += '<label class="field"><span>Action</span><input type="text" id="activityAction" value="' + escapeHtml(f.action) + '" placeholder="user.block"></label>';
      html += '<label class="field"><span>Target type</span><input type="text" id="activityTarget" value="' + escapeHtml(f.targetType) + '" placeholder="user"></label>';
      html += '<label class="field"><span>User ID</span><input type="number" id="activityUser" value="' + escapeHtml(f.userId) + '"></label>';
      html += '<button type="button" class="btn btn-primary btn-sm" id="activityApply">Apply</button>';
      html += '<button type="button" class="btn btn-ghost btn-sm" id="activityReset">Reset</button>';
      html += '</div>';
      html += table(['When', 'Admin user', 'Action', 'Target', 'Details'], pageEvents.map((a) => [
        escapeHtml(a.createdAt || ''), escapeHtml(a.user && a.user.name ? a.user.name : ''),
        escapeHtml(a.action || ''), escapeHtml((a.targetType || '') + (a.targetId ? ' #' + a.targetId : '')),
        escapeHtml(a.details || '')
      ]));
      html += pager('activity', page, events.length, (nextPage) => { state.pages.activity = nextPage; renderSection('activity'); });
      main.innerHTML = html;

      $('#activityApply').onclick = () => {
        state.filters.activity.action = $('#activityAction').value.trim();
        state.filters.activity.targetType = $('#activityTarget').value.trim();
        state.filters.activity.userId = $('#activityUser').value.trim();
        state.pages.activity = 1;
        renderSection('activity');
      };
      $('#activityReset').onclick = () => {
        state.filters.activity = { action: '', targetType: '', userId: '' };
        state.pages.activity = 1;
        renderSection('activity');
      };
    }).catch((e) => { main.innerHTML = '<p class="field-error">' + escapeHtml(e.message) + '</p>'; });
  }

  async function renderSettings(main) {
    let currentEmail = '';
    try {
      const me = await request('/api/me');
      currentEmail = (me && me.user && me.user.email) || '';
    } catch (e) { currentEmail = ''; }
    main.innerHTML = '<section class="side-card rail-card"><h2>Administrator credentials</h2>' +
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
      btn.addEventListener('click', () => navigate(btn.dataset.section));
    });
    const logout = document.querySelector('[data-admin-logout]');
    if (logout) logout.addEventListener('click', async () => {
      try { await request('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
      state.user = null;
      showLogin();
    });
    request('/api/me').then((d) => {
      if (d && d.user && d.user.isAdmin) { state.user = d.user; showShell(); navigate('dashboard'); }
      else showLogin();
    }).catch(() => showLogin());
  });
})();
