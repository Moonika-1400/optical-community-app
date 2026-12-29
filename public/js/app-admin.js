'use strict';

/* Admin dashboard — real database statistics, moderation and access control. */

(function () {
  const App = window.OCApp;
  if (!App) return;

  const TABS = [
    { id: 'overview', label: 'Overview' },
    { id: 'users', label: 'People' },
    { id: 'organizations', label: 'Organizations' },
    { id: 'access', label: 'Publisher access' },
    { id: 'jobs', label: 'Jobs' },
    { id: 'courses', label: 'Courses' },
    { id: 'live', label: 'Live classes' },
    { id: 'payments', label: 'Payments' },
    { id: 'reports', label: 'Reports' },
    { id: 'actions', label: 'Audit log' },
    { id: 'security', label: 'Security' }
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
      none: 'Not requested',
      live: 'Live now',
      ended: 'Ended',
      cancelled: 'Cancelled',
      paid: 'Paid',
      refunded: 'Refunded',
      failed: 'Failed',
      submitted: 'Received',
      shortlisted: 'Shortlisted',
      accepted: 'Accepted'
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
        ${statCard('Companies', stats.companies)}
        ${statCard('Recruiters', stats.recruiters)}
        ${statCard('Training institutes', stats.trainingInstitutes)}
        ${statCard('Pending approvals', stats.pendingApprovals, `${stats.pendingPermissions} publisher · ${stats.pendingJobs} job · ${stats.openReports} report`)}
        ${statCard('New members (7 days)', stats.newUsers7d)}
        ${statCard('Posts', stats.posts, `${stats.posts7d} in the last 7 days`)}
        ${statCard('Comments', stats.comments)}
        ${statCard('Active jobs', stats.activeJobs, `${stats.jobs} total listings`)}
        ${statCard('Approved publishers', stats.approvedPublishers)}
        ${statCard('Pending publisher requests', stats.pendingPermissions)}
        ${statCard('Open reports', stats.openReports)}
        ${statCard('Connections', stats.connections)}
        ${statCard('Administrators', stats.admins)}
        ${statCard('Job applications', stats.applications)}
        ${statCard('Courses', stats.publishedCourses, `${stats.courses} total · ${stats.enrollments} enrolments`)}
        ${statCard('Certificates issued', stats.certificates)}
        ${statCard('Live classes', stats.upcomingClasses, `${stats.liveClasses} total`)}
        ${statCard('Chat messages', stats.messages, `${stats.conversations} conversations`)}
        ${statCard('Active subscriptions', stats.activeSubscriptions)}
        ${statCard('Pending payments', stats.pendingPayments)}
        ${statCard('Confirmed revenue', (Number(stats.revenue || 0) / 100).toFixed(2))}
      </div>
      <div class="admin-columns">
        <section class="admin-card">
          <h2>Members by role</h2>
          ${roles.length
            ? `<ul class="role-bars">${roles
                .map(
                  (role) => `<li>
                    <span>${App.esc(role.label)}</span>
                    <span class="role-bar"><i class="w-${Math.round((role.count / maxRole) * 100)}"></i></span>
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
        <a href="/admin?tab=organizations">Review organizations</a>
        <a href="/admin?tab=access">Review publisher access</a>
        <a href="/admin?tab=jobs">Moderate jobs</a>
        <a href="/admin?tab=courses">Manage courses</a>
        <a href="/admin?tab=live">Manage live classes</a>
        <a href="/admin?tab=payments">Payments and subscriptions</a>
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
          <td>
            <span class="role-chip">${App.esc(user.roleLabel)}</span>
            ${user.verifiedProfession ? `<small class="admin-muted">Verified: ${App.esc(user.verifiedProfessionLabel)}</small>` : ''}
            ${user.trainerApproved ? '<small class="admin-muted">Trainer approved</small>' : ''}
          </td>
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
                : user.isAdmin
                  ? ''
                  : `<button class="btn btn-ghost btn-xs danger-text" data-admin-user="block" data-id="${user.id}">Block</button>`
            }
            ${
              user.verifiedProfession
                ? `<button class="btn btn-ghost btn-xs" data-admin-user="unverify_profession" data-id="${user.id}">Remove profession verification</button>`
                : `<button class="btn btn-ghost btn-xs" data-admin-user="verify_profession" data-id="${user.id}">Verify profession</button>`
            }
            ${
              user.role === 'trainer' || user.role === 'recruiter'
                ? user.trainerApproved
                  ? `<button class="btn btn-ghost btn-xs danger-text" data-admin-user="revoke_trainer" data-id="${user.id}">Revoke course and live-class access</button>`
                  : `<button class="btn btn-ghost btn-xs" data-admin-user="approve_trainer" data-id="${user.id}">Approve course and live-class access</button>`
                : ''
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
      revoke_admin: 'Remove administrator access from this member?',
      verify_profession:
        'Verify this member’s profession? The verified profession is used for restricted job applications.',
      unverify_profession: 'Remove this member’s profession verification?',
      approve_trainer:
        'Approve trainer privileges? This member can then create courses and live classes.',
      revoke_trainer: 'Remove trainer privileges from this member?'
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
  // Organizations (companies, recruiters and training institutes)
  // ---------------------------------------------------------------------------

  function organizationRows(organizations) {
    return organizations
      .map(
        (org) => `<tr data-access-row>
          <td>
            <div class="admin-person">
              ${App.avatar(org, 'app-avatar-sm')}
              <span>
                <strong>${App.esc(org.organizationName || org.name)}</strong>
                <small>${App.esc(org.name)} · ${App.esc(org.location || 'Location not set')}</small>
              </span>
            </div>
          </td>
          <td>${App.esc(org.roleLabel)}</td>
          <td>
            <a href="mailto:${App.escAttr(org.email)}">${App.esc(org.email)}</a>
            ${org.website ? `<small><a href="${App.escAttr(org.website)}" target="_blank" rel="noopener noreferrer">Website</a></small>` : ''}
          </td>
          <td>
            ${statusBadge(org.isBlocked ? 'blocked' : org.permissionStatus)}
            ${org.companySize ? `<small>${App.esc(org.companySize)}</small>` : ''}
          </td>
          <td class="num">${org.activeJobs}<small>${org.totalJobs} total</small></td>
          <td class="admin-actions-cell">
            ${org.permissionStatus === 'approved'
              ? `<button class="btn btn-ghost btn-xs danger-text" data-access-action="revoke" data-id="${org.id}">Revoke access</button>`
              : `<button class="btn btn-ghost btn-xs" data-access-action="approve" data-id="${org.id}">Approve publishing</button>`}
            ${org.permissionStatus === 'pending'
              ? `<button class="btn btn-ghost btn-xs danger-text" data-access-action="reject" data-id="${org.id}">Reject</button>`
              : ''}
            ${org.isBlocked
              ? `<button class="btn btn-ghost btn-xs" data-admin-user="unblock" data-id="${org.id}">Unblock</button>`
              : `<button class="btn btn-ghost btn-xs danger-text" data-admin-user="block" data-id="${org.id}">Block</button>`}
          </td>
        </tr>`
      )
      .join('');
  }

  async function renderOrganizations(query) {
    const search = query.get('search') || '';
    const role = query.get('role') || '';
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (role) params.set('role', role);
    const data = await App.api(`/api/admin/organizations?${params}`);
    const organizations = data.organizations || [];

    return adminShell(
      'organizations',
      `${pageHead('Organizations', `${organizations.length} compan${organizations.length === 1 ? 'y' : 'ies'}, recruiter or training institute account${organizations.length === 1 ? '' : 's'} shown. Review details and manage publishing approval.`)}
      <section class="admin-card">
        <form class="admin-filters" method="get" action="/admin">
          <input type="hidden" name="tab" value="organizations">
          <input type="search" name="search" value="${App.escAttr(search)}" placeholder="Search name, email or organization" aria-label="Search organizations">
          <select name="role" aria-label="Filter by organization type">
            <option value="">All organizations</option>
            <option value="company"${role === 'company' ? ' selected' : ''}>Companies</option>
            <option value="recruiter"${role === 'recruiter' ? ' selected' : ''}>Recruiters</option>
            <option value="trainer"${role === 'trainer' ? ' selected' : ''}>Training institutes</option>
          </select>
          <button class="btn btn-primary btn-sm" type="submit">Filter</button>
        </form>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Organization</th><th>Type</th><th>Contact</th><th>Status</th><th class="num">Jobs</th><th>Actions</th></tr></thead>
            <tbody>
              ${organizations.length ? organizationRows(organizations) : '<tr><td colspan="6" class="admin-empty">No organizations match these filters.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>`
    );
  }

  // ---------------------------------------------------------------------------
  // Publisher access
  // ---------------------------------------------------------------------------

  // Permitted decisions for each current permission status. These mirror the
  // backend transitions, so the panel never offers a decision that returns 400.
  const ACCESS_ACTIONS = {
    none: ['approve'],
    pending: ['approve', 'reject', 'suspend', 'revoke'],
    approved: ['approve', 'reject', 'suspend', 'revoke'],
    rejected: ['approve'],
    revoked: ['approve'],
    suspended: ['approve']
  };

  const ACCESS_ACTION_LABELS = {
    approve: 'Approve / save limit',
    reject: 'Reject',
    suspend: 'Suspend',
    revoke: 'Revoke'
  };

  const SIDE_EFFECT_LABELS = {
    job_closure: 'closing active job posts',
    notification: 'sending the owner notification'
  };

  function sideEffectNames(failedSideEffects) {
    const list = Array.isArray(failedSideEffects) ? failedSideEffects : [];
    return list.map((name) => SIDE_EFFECT_LABELS[name] || String(name).replace(/_/g, ' '));
  }

  function accessActionButtons(request) {
    const status = String(request.status || 'none').toLowerCase();
    const actions = ACCESS_ACTIONS[status] || [];
    return actions
      .map((action) => {
        const style = action === 'approve' ? 'btn-primary' : 'btn-ghost';
        const danger = action === 'revoke' ? ' danger-text' : '';
        return `<button class="btn ${style} btn-xs${danger}" data-access-action="${action}" data-id="${request.userId}">${ACCESS_ACTION_LABELS[action]}</button>`;
      })
      .join('');
  }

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
                    ${accessActionButtons(request)}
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
      const input = row ? row.querySelector('[data-limit-input]') : null;
      const raw = input ? input.value.trim() : '';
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
        reject:
          'Reject job publishing for this organization? Active and pending job posts will be closed. Existing applications will stay. The owner will be notified.',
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
      const data = await App.api(`/api/admin/job-permissions/${id}`, {
        method: 'PATCH',
        body: jobLimit === undefined ? { action } : { action, jobLimit }
      });
      if (data && data.partial === true) {
        const names = sideEffectNames(data.failedSideEffects);
        App.toast(
          `Publisher access was saved, but these follow-up steps failed: ${
            names.length ? names.join(', ') : 'an unnamed step'
          }.`,
          'error'
        );
      } else {
        App.toast('Publisher access updated.');
      }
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
      `${pageHead('Job moderation', `${jobs.length} listing${jobs.length === 1 ? '' : 's'} shown. Approve pending posts, close, remove or restore any job.`)}
      <section class="admin-card">
        <form class="admin-filters" method="get" action="/admin">
          <input type="hidden" name="tab" value="jobs">
          <input type="search" name="search" value="${App.escAttr(search)}" placeholder="Search job title or organization" aria-label="Search jobs">
          <select name="status" aria-label="Filter job status">
            <option value="">Any status</option>
            ${['pending', 'active', 'closed', 'removed']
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
                          ${job.status === 'pending'
                            ? `<button class="btn btn-primary btn-xs" data-admin-job="approve" data-id="${job.id}">Approve</button>
                               <button class="btn btn-ghost btn-xs danger-text" data-admin-job="reject" data-id="${job.id}">Reject</button>`
                            : job.status === 'removed'
                              ? `<button class="btn btn-ghost btn-xs" data-admin-job="restore" data-id="${job.id}">Restore</button>`
                              : `<button class="btn btn-ghost btn-xs" data-admin-job="close" data-id="${job.id}">Close</button>`}
                          ${job.status === 'removed' || job.status === 'pending' ? '' : `<button class="btn btn-ghost btn-xs danger-text" data-admin-job="remove" data-id="${job.id}">Remove</button>`}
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
  // Courses
  // ---------------------------------------------------------------------------

  async function renderCourses(query) {
    const search = query.get('search') || '';
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    const data = await App.api(`/api/admin/courses?${params}`);
    const courses = data.courses || [];
    return adminShell(
      'courses',
      `${pageHead('Course management', `${courses.length} course${courses.length === 1 ? '' : 's'}. Publish or unpublish courses created by trainers.`)}
      <section class="admin-card">
        <form class="admin-filters" method="get" action="/admin">
          <input type="hidden" name="tab" value="courses">
          <input type="search" name="search" value="${App.escAttr(search)}" placeholder="Search course or category" aria-label="Search courses">
          <button class="btn btn-primary btn-sm" type="submit">Search</button>
        </form>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Course</th><th>Trainer</th><th>Lessons</th><th>Enrolled</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${courses.length
                ? courses
                    .map(
                      (course) => `<tr>
                        <td><a class="admin-job-title" href="/learning/${course.id}">${App.esc(course.title)}</a><small>${App.esc(course.category)} · ${App.esc(course.level)}</small></td>
                        <td>${App.esc(course.instructor.name)}</td>
                        <td class="num">${course.lessonCount}</td>
                        <td class="num">${course.enrollmentCount}</td>
                        <td>${statusBadge(course.isPublished ? 'active' : 'pending')}</td>
                        <td class="admin-actions-cell">
                          <button class="btn btn-ghost btn-xs" data-admin-course="${course.isPublished ? 'unpublish' : 'publish'}" data-id="${course.id}">${course.isPublished ? 'Unpublish' : 'Publish'}</button>
                          <a class="btn btn-ghost btn-xs" href="/learning/${course.id}">View</a>
                        </td>
                      </tr>`
                    )
                    .join('')
                : '<tr><td colspan="6" class="admin-empty">No courses yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>`
    );
  }

  // ---------------------------------------------------------------------------
  // Live classes
  // ---------------------------------------------------------------------------

  let adminLiveClasses = [];

  function adminLiveDateTimeValue(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (number) => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
      date.getHours()
    )}:${pad(date.getMinutes())}`;
  }

  function openLiveClassEditModal(item) {
    const dialog = App.modal(`
      <div class="oc-modal-head">
        <h2>Edit live class</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <form data-admin-live-edit-form>
        <label class="field"><span class="field-label">Class title</span>
          <input name="title" maxlength="140" required value="${App.escAttr(item.title)}">
        </label>
        <label class="field"><span class="field-label">Date and time</span>
          <input type="datetime-local" name="scheduledAt" required value="${App.escAttr(adminLiveDateTimeValue(item.scheduledAt))}">
        </label>
        <label class="field"><span class="field-label">Meeting link (optional)</span>
          <input type="url" name="meetingUrl" placeholder="Leave blank to keep the current video room">
        </label>
        <label class="field"><span class="field-label">Description</span>
          <textarea name="description" rows="3" maxlength="3000">${App.esc(item.description)}</textarea>
        </label>
        <p class="form-help">Trainer: ${App.esc(item.trainer.name)} · ${item.durationMinutes} minutes${item.courseTitle ? ` · ${App.esc(item.courseTitle)}` : ''}. Leave the meeting link blank to keep the current video room. Status, duration, course and existing attendance, chat and questions stay the same.</p>
        <div class="oc-modal-actions">
          <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
          <button type="submit" class="btn btn-primary">Save changes</button>
        </div>
      </form>
    `);
    if (!dialog) return;
    const form = dialog.querySelector('[data-admin-live-edit-form]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        await App.api(`/api/live-classes/${item.id}`, {
          method: 'PATCH',
          body: {
            title: form.title.value.trim(),
            description: form.description.value.trim(),
            meetingUrl: form.meetingUrl.value.trim(),
            scheduledAt: new Date(form.scheduledAt.value).toISOString()
          }
        });
        App.closeModal();
        App.toast('Live class updated.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
        button.disabled = false;
      }
    });
  }

  async function renderLive(query) {
    const data = await App.api('/api/admin/live-classes');
    const classes = data.classes || [];
    adminLiveClasses = classes;
    return adminShell(
      'live',
      `${pageHead('Live classes', 'Cancel scheduled sessions or end live classes. Trainers manage their own classes.')}
      <section class="admin-card">
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Class</th><th>Trainer</th><th>Scheduled</th><th>Joined</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${classes.length
                ? classes
                    .map(
                      (item) => `<tr>
                        <td><a class="admin-job-title" href="/live/${item.id}">${App.esc(item.title)}</a><small>${App.esc(item.courseTitle || 'Standalone class')} · ${item.durationMinutes} min</small></td>
                        <td>${App.esc(item.trainer.name)}</td>
                        <td>${App.esc(App.fullDate(item.scheduledAt))}</td>
                        <td class="num">${item.attendeeCount}</td>
                        <td>${statusBadge(item.status === 'live' ? 'approved' : item.status === 'scheduled' ? 'pending' : item.status)}</td>
                        <td class="admin-actions-cell">
                          ${item.status === 'scheduled' ? `<button class="btn btn-ghost btn-xs" data-admin-live-edit data-id="${item.id}">Edit</button>` : ''}
                          ${item.status === 'live' ? `<button class="btn btn-ghost btn-xs" data-admin-live="end" data-id="${item.id}">End</button>` : ''}
                          ${item.status !== 'ended' && item.status !== 'cancelled' ? `<button class="btn btn-ghost btn-xs danger-text" data-admin-live="cancel" data-id="${item.id}">Cancel</button>` : ''}
                          <a class="btn btn-ghost btn-xs" href="/live/${item.id}">View</a>
                        </td>
                      </tr>`
                    )
                    .join('')
                : '<tr><td colspan="6" class="admin-empty">No live classes scheduled.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>`
    );
  }

  // ---------------------------------------------------------------------------
  // Payments and subscriptions
  // ---------------------------------------------------------------------------

  function formatMoney(amount, currency) {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(
        Number(amount || 0) / 100
      );
    } catch {
      return `${(Number(amount || 0) / 100).toFixed(2)} ${currency || ''}`.trim();
    }
  }

  async function renderPayments() {
    const [paymentData, subscriptionData] = await Promise.all([
      App.api('/api/admin/payments'),
      App.api('/api/admin/subscriptions')
    ]);
    const payments = paymentData.payments || [];
    const subscriptions = subscriptionData.subscriptions || [];
    const currency = paymentData.currency;
    const pending = payments.filter((payment) => payment.status === 'pending');

    return adminShell(
      'payments',
      `${pageHead('Payments and subscriptions', 'Confirm member payments, issue refunds and manage plan access.')}
      <div class="stat-grid">
        ${statCard('Pending payments', pending.length)}
        ${statCard('Paid payments', payments.filter((payment) => payment.status === 'paid').length)}
        ${statCard('Active subscriptions', subscriptions.filter((subscription) => subscription.status === 'active').length)}
        ${statCard(
          'Confirmed revenue',
          formatMoney(
            payments.filter((payment) => payment.status === 'paid').reduce((total, payment) => total + payment.amount, 0),
            currency
          )
        )}
      </div>
      <section class="admin-card">
        <h2>Payments</h2>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Member</th><th>Plan</th><th>Amount</th><th>Reference</th><th>Status</th><th>Requested</th><th>Actions</th></tr></thead>
            <tbody>
              ${payments.length
                ? payments
                    .map(
                      (payment) => `<tr>
                        <td>${App.esc(payment.userName)}<small>${App.esc(payment.userEmail)}</small></td>
                        <td>${App.esc(payment.planName)}</td>
                        <td class="num">${formatMoney(payment.amount, payment.currency)}</td>
                        <td>${App.esc(payment.reference || '—')}</td>
                        <td>${statusBadge(payment.status)}</td>
                        <td>${App.esc(App.fullDate(payment.createdAt))}</td>
                        <td class="admin-actions-cell">
                          ${payment.status === 'pending' ? `<button class="btn btn-ghost btn-xs" data-admin-payment="mark_paid" data-id="${payment.id}">Mark paid</button>
                          <button class="btn btn-ghost btn-xs" data-admin-payment="fail" data-id="${payment.id}">Fail</button>` : ''}
                          ${payment.status === 'paid' ? `<button class="btn btn-ghost btn-xs danger-text" data-admin-payment="refund" data-id="${payment.id}">Refund</button>` : ''}
                        </td>
                      </tr>`
                    )
                    .join('')
                : '<tr><td colspan="7" class="admin-empty">No payments recorded.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
      <section class="admin-card">
        <h2>Subscriptions</h2>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Member</th><th>Plan</th><th>Status</th><th>Started</th><th>Expires</th><th>Actions</th></tr></thead>
            <tbody>
              ${subscriptions.length
                ? subscriptions
                    .map(
                      (subscription) => `<tr>
                        <td>${App.esc(subscription.userName)}<small>${App.esc(subscription.userEmail)}</small></td>
                        <td>${App.esc(subscription.planName)}</td>
                        <td>${statusBadge(subscription.status)}</td>
                        <td>${subscription.startedAt ? App.esc(App.fullDate(subscription.startedAt)) : '—'}</td>
                        <td>${subscription.expiresAt ? App.esc(App.fullDate(subscription.expiresAt)) : '—'}</td>
                        <td class="admin-actions-cell">
                          ${subscription.status !== 'active' ? `<button class="btn btn-ghost btn-xs" data-admin-subscription="activate" data-id="${subscription.id}">Activate</button>` : `<button class="btn btn-ghost btn-xs danger-text" data-admin-subscription="cancel" data-id="${subscription.id}">Cancel</button>`}
                        </td>
                      </tr>`
                    )
                    .join('')
                : '<tr><td colspan="6" class="admin-empty">No subscriptions yet.</td></tr>'}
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

  async function renderActions() {    const data = await App.api('/api/admin/actions');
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

  async function renderSecurity() {
    const user = App.state.user || {};
    return adminShell(
      'security',
      `${pageHead(
        'Admin security',
        'Change the email address and password used to sign in to the admin panel.'
      )}
      <section class="admin-card admin-security-card">
        <form class="admin-security-form" data-admin-security-form>
          <label class="field">
            <span class="field-label">Current email</span>
            <input type="email" value="${App.escAttr(user.email || '')}" disabled>
          </label>
          <label class="field">
            <span class="field-label">New admin email</span>
            <input type="email" name="email" value="${App.escAttr(user.email || '')}" autocomplete="username" required>
          </label>
          <label class="field">
            <span class="field-label">Current password</span>
            <input type="password" name="currentPassword" autocomplete="current-password" required>
          </label>
          <label class="field">
            <span class="field-label">New password (leave blank to keep current)</span>
            <input type="password" name="newPassword" autocomplete="new-password" minlength="8" placeholder="At least 8 characters">
          </label>
          <label class="field">
            <span class="field-label">Confirm new password</span>
            <input type="password" name="confirmPassword" autocomplete="new-password" minlength="8">
          </label>
          <p class="form-alert form-alert-error" data-admin-security-error hidden></p>
          <button type="submit" class="btn btn-primary">Save admin credentials</button>
        </form>
        <p class="form-help">
          Passwords are stored as one-way bcrypt hashes. Phone numbers and moderation notes are
          encrypted at rest with AES-256-GCM. Email stays readable because it is the login identifier.
        </p>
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

    const requestedTab = query.get('tab') || params.tab;
    const tab = TABS.some((item) => item.id === requestedTab) ? requestedTab : 'overview';
    App.loading('Loading admin dashboard…');
    let html;
    try {
      if (tab === 'users') html = await renderUsers(query);
      else if (tab === 'organizations') html = await renderOrganizations(query);
      else if (tab === 'access') html = await renderAccess(query);
      else if (tab === 'jobs') html = await renderJobs(query);
      else if (tab === 'courses') html = await renderCourses(query);
      else if (tab === 'live') html = await renderLive(query);
      else if (tab === 'payments') html = await renderPayments();
      else if (tab === 'reports') html = await renderReports(query);
      else if (tab === 'actions') html = await renderActions();
      else if (tab === 'security') html = await renderSecurity();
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
        restore: 'Restore this job listing as active?',
        approve: 'Approve this job listing? It will become publicly visible.',
        reject: 'Reject this job listing? The publisher will be notified.'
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

    const courseButton = event.target.closest('[data-admin-course]');
    if (courseButton) {
      courseButton.disabled = true;
      try {
        await App.api(`/api/admin/courses/${courseButton.dataset.id}`, {
          method: 'PATCH',
          body: { action: courseButton.dataset.adminCourse }
        });
        App.toast('Course updated.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
        courseButton.disabled = false;
      }
      return;
    }

    const liveEditButton = event.target.closest('[data-admin-live-edit]');
    if (liveEditButton) {
      const liveClass = adminLiveClasses.find(
        (item) => String(item.id) === String(liveEditButton.dataset.id)
      );
      if (liveClass) openLiveClassEditModal(liveClass);
      return;
    }

    const liveButton = event.target.closest('[data-admin-live]');
    if (liveButton) {
      const action = liveButton.dataset.adminLive;
      const confirmed = await App.confirm(
        action === 'cancel' ? 'Cancel this live class? The trainer will be notified.' : 'End this live class now?',
        { title: 'Live class', confirmLabel: action === 'cancel' ? 'Cancel class' : 'End class' }
      );
      if (!confirmed) return;
      liveButton.disabled = true;
      try {
        await App.api(`/api/admin/live-classes/${liveButton.dataset.id}`, {
          method: 'PATCH',
          body: { action }
        });
        App.toast('Live class updated.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
        liveButton.disabled = false;
      }
      return;
    }

    const paymentButton = event.target.closest('[data-admin-payment]');
    if (paymentButton) {
      const action = paymentButton.dataset.adminPayment;
      const labels = {
        mark_paid: 'Confirm this payment? The member’s subscription will become active.',
        refund: 'Refund this payment? The member’s subscription will be cancelled.',
        fail: 'Mark this payment as failed?'
      };
      const confirmed = await App.confirm(labels[action], {
        title: 'Payment',
        confirmLabel: 'Confirm'
      });
      if (!confirmed) return;
      paymentButton.disabled = true;
      try {
        await App.api(`/api/admin/payments/${paymentButton.dataset.id}`, {
          method: 'PATCH',
          body: { action }
        });
        App.toast('Payment updated.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
        paymentButton.disabled = false;
      }
      return;
    }

    const subscriptionButton = event.target.closest('[data-admin-subscription]');
    if (subscriptionButton) {
      subscriptionButton.disabled = true;
      try {
        await App.api(`/api/admin/subscriptions/${subscriptionButton.dataset.id}`, {
          method: 'PATCH',
          body: { action: subscriptionButton.dataset.adminSubscription }
        });
        App.toast('Subscription updated.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
        subscriptionButton.disabled = false;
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

  document.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-admin-security-form]');
    if (!form) return;
    event.preventDefault();
    const errorBox = form.querySelector('[data-admin-security-error]');
    const button = form.querySelector('[type="submit"]');
    errorBox.hidden = true;
    button.disabled = true;
    try {
      const data = await App.api('/api/admin/credentials', {
        method: 'POST',
        body: {
          currentPassword: form.currentPassword.value,
          email: form.email.value,
          newPassword: form.newPassword.value,
          confirmPassword: form.confirmPassword.value
        }
      });
      if (data.user) App.state.user = { ...App.state.user, ...data.user };
      App.toast('Admin credentials updated.');
      form.currentPassword.value = '';
      form.newPassword.value = '';
      form.confirmPassword.value = '';
      if (data.user && document.querySelector('[data-user-initials]')) {
        const nextInitials = window.OC && window.OC.initials ? window.OC.initials(data.user.name) : '';
        if (nextInitials) {
          document.querySelectorAll('[data-user-initials]').forEach((node) => {
            node.textContent = nextInitials;
          });
        }
      }
      button.disabled = false;
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
      button.disabled = false;
    }
  });
})();
