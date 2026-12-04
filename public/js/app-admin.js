'use strict';

/* Admin dashboard — real database statistics, moderation and access control. */

(function () {
  const App = window.OCApp;
  if (!App) return;

  const TABS = [
    { id: 'overview', label: 'Overview' },
    { id: 'users', label: 'People' },
    { id: 'access', label: 'Publisher access' },
    { id: 'jobs', label: 'Jobs' },
    { id: 'reports', label: 'Reports' },
    { id: 'actions', label: 'Audit log' }
  ];

  const ROLE_LABELS = App.ROLE_LABELS;

  function adminShell(activeTab, content) {
    return `<div class="admin-layout">
      <aside class="admin-side">
        <div class="admin-side-head">
          <span class="admin-shield" aria-hidden="true">◆</span>
          <div><strong>Admin Dashboard</strong><span>Optical Community</span></div>
        </div>
        <nav class="admin-tabs" aria-label="Admin sections">
          ${TABS.map(
            (tab) =>
              `<a class="${activeTab === tab.id ? 'is-active' : ''}" href="/admin?tab=${tab.id}">${App.esc(tab.label)}</a>`
          ).join('')}
        </nav>
        <a class="admin-back" href="/home">← Back to community</a>
      </aside>
      <div class="admin-content">${content}</div>
    </div>`;
  }

  function pageHead(title, text, actions = '') {
    return `<div class="admin-page-head">
      <div><h1>${App.esc(title)}</h1><p>${App.esc(text)}</p></div>
      ${actions ? `<div class="admin-page-actions">${actions}</div>` : ''}
    </div>`;
  }

  function statCard(label, value, hint = '') {
    return `<div class="stat-card">
      <span>${App.esc(label)}</span>
      <strong>${App.esc(value)}</strong>
      ${hint ? `<small>${App.esc(hint)}</small>` : ''}
    </div>`;
  }

  function statusBadge(status) {
    const labels = {
      active: 'Active',
      blocked: 'Blocked',
      pending: 'Pending',
      approved: 'Approved',
      rejected: 'Rejected',
      revoked: 'Revoked',
      suspended: 'Suspended',
      open: 'Open',
      reviewed: 'Resolved',
      dismissed: 'Dismissed',
      closed: 'Closed',
      removed: 'Removed',
      expired: 'Expired',
      none: 'Not requested'
    };
    return `<span class="status-badge status-${App.escAttr(status)}">${App.esc(labels[status] || status)}</span>`;
  }

  function formatLimit(limit) {
    return limit === null || limit === undefined ? 'Unlimited' : String(limit);
  }

  // ---------------------------------------------------------------------------
  // Overview
  // ---------------------------------------------------------------------------

  async function renderOverview() {
    const data = await App.api('/api/admin/stats');
    const stats = data.stats;
    const roles = data.roles || [];
    const actions = data.recentActions || [];
    const maxRole = Math.max(1, ...roles.map((role) => role.count));

    return adminShell(
      'overview',
      `${pageHead('Platform overview', 'Live statistics from the Optical Community database.')}
      <div class="stat-grid">
        ${statCard('Members', stats.users, `${stats.activeUsers} active · ${stats.blockedUsers} blocked`)}
        ${statCard('New members (7 days)', stats.newUsers7d)}
        ${statCard('Posts', stats.posts, `${stats.posts7d} in the last 7 days`)}
        ${statCard('Comments', stats.comments)}
        ${statCard('Active jobs', stats.activeJobs, `${stats.jobs} total listings`)}
        ${statCard('Approved publishers', stats.approvedPublishers)}
        ${statCard('Pending publisher requests', stats.pendingPermissions)}
        ${statCard('Open reports', stats.openReports)}
        ${statCard('Connections', stats.connections)}
        ${statCard('Administrators', stats.admins)}
      </div>
      <div class="admin-columns">
        <section class="admin-card">
          <h2>Members by role</h2>
          ${roles.length
            ? `<ul class="role-bars">${roles
                .map(
                  (role) => `<li>
                    <span>${App.esc(role.label)}</span>
                    <span class="role-bar"><i style="width:${Math.round((role.count / maxRole) * 100)}%"></i></span>
                    <b>${role.count}</b>
                  </li>`
                )
                .join('')}</ul>`
            : '<p class="admin-muted">No members yet.</p>'}
        </section>
        <section class="admin-card">
          <h2>Recent admin activity</h2>
          ${actions.length
            ? `<ul class="action-feed">${actions
                .map(
                  (action) => `<li>
                    <strong>${App.esc(action.action)}</strong>
                    <span>${App.esc(action.details || '')}</span>
                    <small>${App.esc(action.admin_name || 'System')} · ${App.esc(App.timeAgo(action.created_at))}</small>
                  </li>`
                )
                .join('')}</ul>`
            : '<p class="admin-muted">No admin actions recorded yet.</p>'}
        </section>
      </div>
      <div class="admin-quick">
        <a href="/admin?tab=users">Manage people</a>
        <a href="/admin?tab=access">Review publisher access</a>
        <a href="/admin?tab=jobs">Moderate jobs</a>
        <a href="/admin?tab=reports">Handle reports</a>
      </div>`
    );
  }

  // ---------------------------------------------------------------------------
  // Users
  // ---------------------------------------------------------------------------

  function userTableRows(users) {
    return users
      .map(
        (user) => `<tr data-user-row="${user.id}">
          <td>
            <div class="admin-person">
              ${App.avatar(user, 'app-avatar-sm')}
              <span><strong>${App.esc(user.name)}</strong><small>${App.esc(user.email)}</small></span>
            </div>
          </td>
          <td><span class="role-chip">${App.esc(user.roleLabel)}</span></td>
          <td><div class="admin-badges">
            ${statusBadge(user.isBlocked ? 'blocked' : 'active')}
            ${user.isAdmin ? '<span class="status-badge status-approved">Admin</span>' : ''}
            ${user.permissionStatus !== 'none' ? statusBadge(user.permissionStatus) : ''}
          </div></td>
          <td class="num">${user.postCount}</td>
          <td class="num">${user.jobCount}</td>
          <td class="admin-actions-cell">
            ${
              user.isBlocked
                ? `<button class="btn btn-ghost btn-xs" data-admin-user="unblock" data-id="${user.id}">Unblock</button>`
                : `<button class="btn btn-ghost btn-xs danger-text" data-admin-user="block" data-id="${user.id}">Block</button>`
            }
            ${
              user.isAdmin
                ? `<button class="btn btn-ghost btn-xs" data-admin-user="revoke_admin" data-id="${user.id}">Revoke admin</button>`
                : `<button class="btn btn-ghost btn-xs" data-admin-user="grant_admin" data-id="${user.id}">Make admin</button>`
            }
            <a class="btn btn-ghost btn-xs" href="/profile/${user.id}">View</a>
          </td>
        </tr>`
      )
      .join('');
  }

  async function renderUsers(query) {
    const search = query.get('search') || '';
    const role = query.get('role') || '';
    const status = query.get('status') || '';
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (role) params.set('role', role);
    if (status) params.set('status', status);
    const data = await App.api(`/api/admin/users?${params}`);
    const users = data.users || [];

    return adminShell(
      'users',
      `${pageHead('People', `${users.length} member${users.length === 1 ? '' : 's'} shown. Block, restore or manage administrator access.`)}
      <section class="admin-card">
        <form class="admin-filters" method="get" action="/admin">
          <input type="hidden" name="tab" value="users">
          <input type="search" name="search" value="${App.escAttr(search)}" placeholder="Search name, email or organization" aria-label="Search members">
          <select name="role" aria-label="Filter by role">
            <option value="">All roles</option>
            ${App.ROLE_OPTIONS.map(
              (option) =>
                `<option value="${option}"${role === option ? ' selected' : ''}>${App.esc(ROLE_LABELS[option])}</option>`
            ).join('')}
          </select>
          <select name="status" aria-label="Filter by status">
            <option value="">Any status</option>
            <option value="active"${status === 'active' ? ' selected' : ''}>Active</option>
            <option value="blocked"${status === 'blocked' ? ' selected' : ''}>Blocked</option>
            <option value="admin"${status === 'admin' ? ' selected' : ''}>Administrators</option>
          </select>
          <button class="btn btn-primary btn-sm" type="submit">Filter</button>
        </form>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Member</th><th>Role</th><th>Status</th><th class="num">Posts</th><th class="num">Jobs</th><th>Actions</th></tr></thead>
            <tbody>
              ${users.length ? userTableRows(users) : '<tr><td colspan="6" class="admin-empty">No members match these filters.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>`
    );
  }

  async function adminUserAction(action, id, button) {
    const labels = {
      block: 'Block this member? They will be signed out and unable to log in.',
      unblock: 'Restore this member’s access?',
      grant_admin: 'Give this member full administrator access? Administrators can manage every member and job.',
      revoke_admin: 'Remove administrator access from this member?'
    };
    const confirmed = await App.confirm(labels[action] || 'Apply this action?', {
      title: 'Confirm action',
      confirmLabel: action === 'unblock' ? 'Restore' : 'Confirm'
    });
    if (!confirmed) return;
    button.disabled = true;
    try {
      await App.api(`/api/admin/users/${id}`, { method: 'PATCH', body: { action } });
      App.toast('Member updated.');
      App.reloadRoute();
    } catch (error) {
      App.toast(error.message, 'error');
      button.disabled = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Publisher access
  // ---------------------------------------------------------------------------

  async function renderAccess(query) {
    const status = query.get('status') || '';
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    const data = await App.api(`/api/admin/job-permissions?${params}`);
    const requests = data.requests || [];

    return adminShell(
      'access',
      `${pageHead('Publisher access', 'Approve, limit, suspend or revoke job publishing for optical organizations.')}
      <section class="admin-card">
        <div class="admin-filter-tabs">
          ${['', 'pending', 'approved', 'rejected', 'revoked', 'suspended']
            .map(
              (value) =>
                `<a class="${status === value ? 'is-active' : ''}" href="/admin?tab=access${value ? `&status=${value}` : ''}">${
                  value ? value[0].toUpperCase() + value.slice(1) : 'All'
                }</a>`
            )
            .join('')}
        </div>
        ${requests.length
          ? `<div class="access-list">${requests
              .map(
                (request) => `<article class="access-card" data-access-row="${request.userId}">
                  <div class="access-person">
                    ${App.avatar({ name: request.name }, 'app-avatar-sm')}
                    <div>
                      <strong>${App.esc(request.name)}</strong>
                      <span>${App.esc(request.email)}</span>
                      <span class="role-chip">${App.esc(request.roleLabel)}</span>
                    </div>
                    <div class="access-status">${statusBadge(request.status)}</div>
                  </div>
                  <dl class="access-meta">
                    <div><dt>Active jobs</dt><dd>${request.activeCount}</dd></div>
                    <div><dt>Post limit</dt><dd>${formatLimit(request.jobLimit)}</dd></div>
                    <div><dt>Requested</dt><dd>${App.esc(App.timeAgo(request.requestedAt))}</dd></div>
                    <div><dt>Reviewed by</dt><dd>${App.esc(request.reviewerName || '—')}</dd></div>
                  </dl>
                  ${request.note ? `<p class="access-note">“${App.esc(request.note)}”</p>` : ''}
                  <div class="access-actions">
                    <label class="limit-input">Limit
                      <input type="number" min="0" step="1" placeholder="Unlimited" value="${request.jobLimit === null ? '' : request.jobLimit}" data-limit-input aria-label="Active job posting limit">
                    </label>
                    <button class="btn btn-primary btn-xs" data-access-action="approve" data-id="${request.userId}">Approve / save limit</button>
                    <button class="btn btn-ghost btn-xs" data-access-action="reject" data-id="${request.userId}">Reject</button>
                    <button class="btn btn-ghost btn-xs" data-access-action="suspend" data-id="${request.userId}">Suspend</button>
                    <button class="btn btn-ghost btn-xs danger-text" data-access-action="revoke" data-id="${request.userId}">Revoke</button>
                  </div>
                  <p class="form-help">Leave the limit blank for unlimited active job posts. Approving with 0 blocks new posts without revoking access.</p>
                </article>`
              )
              .join('')}</div>`
          : '<p class="admin-empty">No publisher access records for this filter.</p>'}
      </section>`
    );
  }

  async function setAccess(action, id, button) {
    let jobLimit;
    if (action === 'approve') {
      const row = button.closest('[data-access-row]');
      const input = row.querySelector('[data-limit-input]');
      const raw = input.value.trim();
      if (raw !== '') {
        const parsed = Number.parseInt(raw, 10);
        if (!Number.isFinite(parsed) || parsed < 0) {
          App.toast('Enter a valid active job limit, or leave it blank for unlimited.', 'error');
          return;
        }
        jobLimit = parsed;
      } else {
        jobLimit = null;
      }
    } else {
      const labels = {
        reject: 'Reject this publisher request?',
        suspend: 'Suspend this organization’s publishing access? Its active jobs will be closed.',
        revoke: 'Revoke this organization’s publishing access? Its active jobs will be closed.'
      };
      const confirmed = await App.confirm(labels[action], {
        title: 'Publisher access',
        confirmLabel: action[0].toUpperCase() + action.slice(1)
      });
      if (!confirmed) return;
    }
    button.disabled = true;
    try {
      await App.api(`/api/admin/job-permissions/${id}`, {
        method: 'PATCH',
        body: jobLimit === undefined ? { action } : { action, jobLimit }
      });
      App.toast('Publisher access updated.');
      App.reloadRoute();
    } catch (error) {
      App.toast(error.message, 'error');
      button.disabled = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Jobs moderation
  // ---------------------------------------------------------------------------

  async function renderJobs(query) {
    const search = query.get('search') || '';
    const status = query.get('status') || '';
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (status) params.set('status', status);
    const data = await App.api(`/api/admin/jobs?${params}`);
    const jobs = data.jobs || [];

    return adminShell(
      'jobs',
      `${pageHead('Job moderation', `${jobs.length} listing${jobs.length === 1 ? '' : 's'} shown. Close, remove or restore any job.`)}
      <section class="admin-card">
        <form class="admin-filters" method="get" action="/admin">
          <input type="hidden" name="tab" value="jobs">
          <input type="search" name="search" value="${App.escAttr(search)}" placeholder="Search job title or organization" aria-label="Search jobs">
          <select name="status" aria-label="Filter job status">
            <option value="">Any status</option>
            ${['active', 'closed', 'removed']
              .map(
                (value) =>
                  `<option value="${value}"${status === value ? ' selected' : ''}>${value[0].toUpperCase() + value.slice(1)}</option>`
              )
              .join('')}
          </select>
          <button class="btn btn-primary btn-sm" type="submit">Filter</button>
        </form>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Role</th><th>Organization</th><th>Status</th><th>Posted</th><th>Actions</th></tr></thead>
            <tbody>
              ${jobs.length
                ? jobs
                    .map(
                      (job) => `<tr>
                        <td><a class="admin-job-title" href="/jobs/${job.id}">${App.esc(job.title)}</a><small>${App.esc(job.location)} · ${App.esc(job.employmentType)}</small></td>
                        <td>${App.esc(job.companyName)}</td>
                        <td>${statusBadge(job.effectiveStatus || job.status)}${job.isVerified ? '' : ' <span class="status-badge status-pending">Unverified</span>'}</td>
                        <td>${App.esc(App.fullDate(job.createdAt))}</td>
                        <td class="admin-actions-cell">
                          ${job.status === 'removed' ? `<button class="btn btn-ghost btn-xs" data-admin-job="restore" data-id="${job.id}">Restore</button>` : `<button class="btn btn-ghost btn-xs" data-admin-job="close" data-id="${job.id}">Close</button>`}
                          ${job.status === 'removed' ? '' : `<button class="btn btn-ghost btn-xs danger-text" data-admin-job="remove" data-id="${job.id}">Remove</button>`}
                        </td>
                      </tr>`
                    )
                    .join('')
                : '<tr><td colspan="5" class="admin-empty">No job listings match these filters.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>`
    );
  }

  // ---------------------------------------------------------------------------
  // Reports
  // ---------------------------------------------------------------------------

  function reportTarget(report) {
    if (report.targetType === 'user') return `/profile/${report.targetId}`;
    if (report.targetType === 'job') return `/jobs/${report.targetId}`;
    if (report.targetType === 'post') return `/home#post-${report.targetId}`;
    return '/home';
  }

  async function renderReports(query) {
    const status = query.get('status') || 'open';
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    const data = await App.api(`/api/admin/reports?${params}`);
    const reports = data.reports || [];

    return adminShell(
      'reports',
      `${pageHead('Community reports', 'Review reports about posts, comments, members and job listings.')}
      <section class="admin-card">
        <div class="admin-filter-tabs">
          ${['open', 'reviewed', 'dismissed', '']
            .map(
              (value) =>
                `<a class="${status === value ? 'is-active' : ''}" href="/admin?tab=reports${value ? `&status=${value}` : ''}">${
                  value ? value[0].toUpperCase() + value.slice(1) : 'All'
                }</a>`
            )
            .join('')}
        </div>
        ${reports.length
          ? `<div class="report-list">${reports
              .map(
                (report) => `<article class="report-card">
                  <div class="report-head">
                    <span class="report-type">${App.esc(report.targetType)}</span>
                    ${statusBadge(report.status)}
                  </div>
                  <p class="report-reason">${App.esc(report.reason)}</p>
                  <p class="report-meta">Reported by ${App.esc(report.reporterName)} (${App.esc(report.reporterEmail)}) · ${App.esc(App.timeAgo(report.createdAt))}</p>
                  <div class="report-actions">
                    <a class="btn btn-ghost btn-xs" href="${reportTarget(report)}" target="_blank" rel="noopener">View item</a>
                    ${report.status === 'open' ? `<button class="btn btn-ghost btn-xs danger-text" data-admin-report="resolve" data-id="${report.id}">Mark resolved</button>
                    <button class="btn btn-ghost btn-xs" data-admin-report="dismiss" data-id="${report.id}">Dismiss</button>` : `<span class="admin-muted">Reviewed by ${App.esc(report.reviewerName || 'admin')}</span>`}
                  </div>
                </article>`
              )
              .join('')}</div>`
          : '<p class="admin-empty">No reports for this filter.</p>'}
      </section>`
    );
  }

  // ---------------------------------------------------------------------------
  // Audit log
  // ---------------------------------------------------------------------------

  async function renderActions() {
    const data = await App.api('/api/admin/actions');
    const actions = data.actions || [];
    return adminShell(
      'actions',
      `${pageHead('Audit log', 'A record of administrator actions on the platform.')}
      <section class="admin-card">
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Action</th><th>Target</th><th>Details</th><th>Administrator</th><th>When</th></tr></thead>
            <tbody>
              ${actions.length
                ? actions
                    .map(
                      (action) => `<tr>
                        <td><code>${App.esc(action.action)}</code></td>
                        <td>${App.esc(action.targetType)}${action.targetId ? ` #${action.targetId}` : ''}</td>
                        <td>${App.esc(action.details || '—')}</td>
                        <td>${App.esc(action.adminName)}</td>
                        <td>${App.esc(App.timeAgo(action.createdAt))}</td>
                      </tr>`
                    )
                    .join('')
                : '<tr><td colspan="5" class="admin-empty">No admin actions recorded yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>`
    );
  }

  // ---------------------------------------------------------------------------
  // Page entry
  // ---------------------------------------------------------------------------

  App.pages.admin = async function admin({ params, query }) {
    if (!App.state.user || !App.state.user.isAdmin) {
      App.render(
        `<div class="state-card"><div class="state-icon state-icon-error" aria-hidden="true">◆</div>
          <h2>Administrator access required</h2>
          <p>This dashboard is only available to platform administrators.</p>
          <a class="btn btn-primary" href="/home">Back to community</a></div>`
      );
      return;
    }

    const tab = TABS.some((item) => item.id === params.tab) ? params.tab : 'overview';
    App.loading('Loading admin dashboard…');
    let html;
    try {
      if (tab === 'users') html = await renderUsers(query);
      else if (tab === 'access') html = await renderAccess(query);
      else if (tab === 'jobs') html = await renderJobs(query);
      else if (tab === 'reports') html = await renderReports(query);
      else if (tab === 'actions') html = await renderActions();
      else html = await renderOverview();
    } catch (error) {
      App.error(error.message, () => App.pages.admin({ params, query }));
      return;
    }
    App.render(html);
    document.title = 'Admin Dashboard — Optical Community';
  };

  // Delegated admin actions.
  document.addEventListener('click', async (event) => {
    const userButton = event.target.closest('[data-admin-user]');
    if (userButton) {
      await adminUserAction(userButton.dataset.adminUser, userButton.dataset.id, userButton);
      return;
    }

    const accessButton = event.target.closest('[data-access-action]');
    if (accessButton) {
      await setAccess(accessButton.dataset.accessAction, accessButton.dataset.id, accessButton);
      return;
    }

    const jobButton = event.target.closest('[data-admin-job]');
    if (jobButton) {
      const action = jobButton.dataset.adminJob;
      const labels = {
        close: 'Close this job listing? It will stop accepting applications.',
        remove: 'Remove this job listing from the platform?',
        restore: 'Restore this job listing as active?'
      };
      const confirmed = await App.confirm(labels[action], {
        title: 'Moderate job',
        confirmLabel: action[0].toUpperCase() + action.slice(1)
      });
      if (!confirmed) return;
      jobButton.disabled = true;
      try {
        await App.api(`/api/admin/jobs/${jobButton.dataset.id}`, {
          method: 'PATCH',
          body: { action }
        });
        App.toast('Job listing updated.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
        jobButton.disabled = false;
      }
      return;
    }

    const reportButton = event.target.closest('[data-admin-report]');
    if (reportButton) {
      reportButton.disabled = true;
      try {
        await App.api(`/api/admin/reports/${reportButton.dataset.id}`, {
          method: 'PATCH',
          body: { action: reportButton.dataset.adminReport }
        });
        App.toast('Report updated.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
        reportButton.disabled = false;
      }
    }
  });
})();
