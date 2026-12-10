'use strict';

/* Jobs — browse verified roles, manage access and publish opportunities. */

(function () {
  const App = window.OCApp;
  if (!App) return;

  function todayValue() {
    return new Date().toISOString().slice(0, 10);
  }

  function jobStatusBadge(job) {
    const status = job.effectiveStatus || job.status;
    if (status === 'active') {
      return job.isVerified
        ? '<span class="status-badge status-verified">Verified employer</span>'
        : '<span class="status-badge status-pending">Awaiting verification</span>';
    }
    if (status === 'expired') return '<span class="status-badge status-muted">Expired</span>';
    if (status === 'closed') return '<span class="status-badge status-muted">Closed</span>';
    if (status === 'removed') return '<span class="status-badge status-danger">Removed</span>';
    return `<span class="status-badge status-muted">${App.esc(status || '')}</span>`;
  }

  function jobCard(job, { manage = false } = {}) {
    return `<article class="job-card${manage ? ' job-card-manage' : ''}" data-job-id="${job.id}">
      <div class="job-card-main">
        <div class="job-logo">${App.avatar(job.author, 'app-avatar-md')}</div>
        <div class="job-copy">
          <div class="job-title-row">
            <a class="job-title" href="/jobs/${job.id}">${App.esc(job.title)}</a>
            ${jobStatusBadge(job)}
          </div>
          <p class="job-company">${App.esc(job.companyName)} · ${App.esc(job.location)}</p>
          <div class="job-tags">
            <span>${App.esc(job.employmentType)}</span>
            <span>${App.esc(job.category)}</span>
            ${job.salary ? `<span>${App.esc(job.salary)}</span>` : ''}
            ${job.deadline ? `<span>Closes ${App.esc(App.fullDate(job.deadline))}</span>` : ''}
          </div>
        </div>
      </div>
      ${job.description ? `<p class="job-snippet">${App.esc(job.description.slice(0, 190))}${job.description.length > 190 ? '…' : ''}</p>` : ''}
      <div class="job-card-actions">
        <a class="btn btn-secondary btn-sm" href="/jobs/${job.id}">View role</a>
        ${
          manage
            ? `<button type="button" class="btn btn-ghost btn-sm" data-job-edit="${job.id}">Edit</button>
               ${
                 job.status === 'active'
                   ? `<button type="button" class="btn btn-ghost btn-sm" data-job-close="${job.id}">Close</button>`
                   : `<button type="button" class="btn btn-ghost btn-sm" data-job-reopen="${job.id}">Reopen</button>`
               }
               <button type="button" class="btn btn-ghost btn-sm danger-text" data-job-delete="${job.id}">Remove</button>`
            : ''
        }
      </div>
    </article>`;
  }

  function jobFilters(query) {
    return `<form class="job-filters" method="get" action="/jobs" role="search">
      <div class="search-input">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <label class="sr-only" for="jobSearch">Search jobs</label>
        <input id="jobSearch" type="search" name="search" value="${App.escAttr(query.get('search') || '')}" placeholder="Job title, company, skill or location">
      </div>
      <label class="sr-only" for="jobCategory">Category</label>
      <select id="jobCategory" name="category">
        <option value="">All categories</option>
        ${App.JOB_CATEGORIES.map(
          (category) =>
            `<option value="${App.escAttr(category)}"${
              query.get('category') === category ? ' selected' : ''
            }>${App.esc(category)}</option>`
        ).join('')}
      </select>
      <label class="sr-only" for="jobType">Employment type</label>
      <select id="jobType" name="type">
        <option value="">Any type</option>
        ${App.JOB_TYPES.map(
          (type) =>
            `<option value="${App.escAttr(type)}"${query.get('type') === type ? ' selected' : ''}>${App.esc(type)}</option>`
        ).join('')}
      </select>
      <label class="sr-only" for="jobLocation">Location</label>
      <input id="jobLocation" type="search" name="location" value="${App.escAttr(query.get('location') || '')}" placeholder="Location">
      <button type="submit" class="btn btn-primary">Filter</button>
      ${query.toString() ? '<a class="btn btn-ghost" href="/jobs">Clear</a>' : ''}
    </form>`;
  }

  function permissionCard(data) {
    const permission = data.permission || { status: 'none' };
    const access = data.access || {};
    const isAdmin = data.isAdmin || App.state.user.isAdmin;
    if (isAdmin) {
      return `<section class="side-card rail-card">
        <h2>Administrator access</h2>
        <p>As an administrator you can publish jobs and moderate every listing.</p>
        <button type="button" class="btn btn-primary btn-sm btn-block" data-open-job-form>Post a job</button>
        <a class="rail-link" href="/admin?tab=access">Manage publisher access</a>
      </section>`;
    }
    if (!data.eligible) {
      return `<section class="side-card rail-card">
        <h2>Publishing jobs</h2>
        <p>Only Optical Companies, Trainers and Recruiters can request job publishing access. Your current role cannot publish vacancies.</p>
        <a class="rail-link" href="/settings">Update your role in Settings</a>
      </section>`;
    }
    if (access.allowed) {
      return `<section class="side-card rail-card">
        <h2>Job publishing access</h2>
        <p class="access-line"><span class="status-badge status-verified">Approved publisher</span></p>
        <p>Active posts: <strong>${access.activeCount || 0}</strong>${
          access.limit === null ? ' · unlimited' : ` of ${access.limit}`
        }</p>
        <button type="button" class="btn btn-primary btn-sm btn-block" data-open-job-form>Post a job</button>
        <p class="form-help">Your organization is approved to publish job postings.</p>
      </section>`;
    }
    if (access.reason === 'approval') {
      const pending = permission.status === 'pending';
      const badge = pending
        ? '<span class="status-badge status-pending">Approval pending</span>'
        : permission.status === 'rejected'
          ? '<span class="status-badge status-rejected">Not approved</span>'
          : '<span class="status-badge status-muted">Approval required</span>';
      const requestForm = pending
        ? '<p class="form-help">Your request is with the administrators. You will be notified when it is reviewed.</p>'
        : `<form data-permission-form>
        <label class="field">
          <span class="field-label">Organization and roles you hire for</span>
          <textarea name="note" rows="3" maxlength="500" placeholder="e.g. Optometrist and optical assistant roles at ClearVision, Lagos"></textarea>
        </label>
        <button type="submit" class="btn btn-secondary btn-sm btn-block">Request publishing approval</button>
      </form>`;
      return `<section class="side-card rail-card">
        <h2>Job publishing access</h2>
        <p class="access-line">${badge}</p>
        <p>Only approved companies, recruiters and training institutes can publish job postings. Submit your organization for review.</p>
        ${requestForm}
      </section>`;
    }
    if (access.reason === 'limit') {
      return `<section class="side-card rail-card">
        <h2>Job publishing access</h2>
        <p class="access-line"><span class="status-badge status-pending">Limit reached</span></p>
        <p>You are using all ${access.limit} of your active job posts. Close an existing post or ask an administrator to raise the limit.</p>
      </section>`;
    }
    return `<section class="side-card rail-card">
      <h2>Publishing paused</h2>
      <p>An administrator has suspended job publishing for your account. Contact the platform administrator to restore access.</p>
    </section>`;
  }

  function jobForm(job = null) {
    const value = (key, fallback = '') => App.escAttr(job ? job[key] || '' : fallback);
    return `<div class="oc-modal-head">
        <h2>${job ? 'Edit job post' : 'Post an optical job'}</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <p class="oc-modal-text">${job ? 'Update the details of this vacancy.' : 'New job posts are reviewed by an administrator before they appear publicly. Never post misleading or unpaid opportunities as paid roles.'}</p>
      <form class="job-form" data-job-form>
        <div class="form-grid">
          <label class="field field-full"><span class="field-label">Job title</span>
            <input name="title" maxlength="140" value="${value('title')}" required placeholder="e.g. Optometrist — paediatric clinic">
          </label>
          <label class="field field-full"><span class="field-label">Organization name</span>
            <input name="companyName" maxlength="140" value="${value('companyName')}" required>
          </label>
          <label class="field"><span class="field-label">Category</span>
            <select name="category" required>
              <option value="">Choose category</option>
              ${App.JOB_CATEGORIES.map(
                (category) =>
                  `<option value="${App.escAttr(category)}"${
                    job && job.category === category ? ' selected' : ''
                  }>${App.esc(category)}</option>`
              ).join('')}
            </select>
          </label>
          <label class="field"><span class="field-label">Employment type</span>
            <select name="employmentType" required>
              ${App.JOB_TYPES.map(
                (type) =>
                  `<option value="${App.escAttr(type)}"${
                    job && job.employmentType === type ? ' selected' : ''
                  }>${App.esc(type)}</option>`
              ).join('')}
            </select>
          </label>
          <label class="field"><span class="field-label">Location</span>
            <input name="location" maxlength="140" value="${value('location')}" required placeholder="City, country or Remote">
          </label>
          <label class="field"><span class="field-label">Salary <span class="field-optional">optional</span></span>
            <input name="salary" maxlength="100" value="${value('salary')}" placeholder="e.g. $45,000–$60,000 / year">
          </label>
          <label class="field field-full"><span class="field-label">Role description</span>
            <textarea name="description" rows="5" maxlength="5000" required placeholder="Describe the role, responsibilities and what makes it a great opportunity.">${job ? App.esc(job.description) : ''}</textarea>
          </label>
          <label class="field field-full"><span class="field-label">Qualifications <span class="field-optional">optional</span></span>
            <textarea name="qualifications" rows="2" maxlength="1200">${job ? App.esc(job.qualifications || '') : ''}</textarea>
          </label>
          <label class="field"><span class="field-label">Skills <span class="field-optional">optional</span></span>
            <input name="skills" maxlength="600" value="${value('skills')}" placeholder="e.g. Fundoscopy, contact lens fitting">
          </label>
          <label class="field"><span class="field-label">Experience required <span class="field-optional">optional</span></span>
            <input name="experienceRequired" maxlength="200" value="${value('experienceRequired')}" placeholder="e.g. 2+ years">
          </label>
          <label class="field"><span class="field-label">Closing date <span class="field-optional">optional</span></span>
            <input type="date" name="deadline" min="${todayValue()}" value="${value('deadline')}">
          </label>
          <label class="field"><span class="field-label">Application link <span class="field-optional">optional</span></span>
            <input type="url" name="applicationLink" maxlength="500" value="${value('applicationLink')}" placeholder="https://…">
          </label>
          <label class="field"><span class="field-label">Contact email <span class="field-optional">optional</span></span>
            <input type="email" name="contactEmail" maxlength="254" value="${value('contactEmail')}">
          </label>
          <label class="field"><span class="field-label">Contact phone <span class="field-optional">optional</span></span>
            <input type="tel" name="contactPhone" maxlength="20" value="${value('contactPhone')}">
          </label>
        </div>
        <p class="form-help">Add at least one way to apply: application link, email or phone.</p>
        <div class="oc-modal-actions">
          <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
          <button type="submit" class="btn btn-primary">${job ? 'Save changes' : 'Publish job'}</button>
        </div>
      </form>`;
  }

  function readJobForm(form) {
    const data = {};
    new FormData(form).forEach((value, key) => {
      data[key] = typeof value === 'string' ? value.trim() : value;
    });
    return data;
  }

  function openJobModal(job = null) {
    const dialog = App.modal(jobForm(job));
    const form = dialog.querySelector('[data-job-form]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        const body = readJobForm(form);
        const data = await App.api(job ? `/api/jobs/${job.id}` : '/api/jobs', {
          method: job ? 'PATCH' : 'POST',
          body
        });
        App.closeModal();
        App.toast(job ? 'Job post updated.' : 'Job submitted for administrator review.');
        if (job) App.reloadRoute();
        else window.location.assign(`/jobs/${data.job.id}`);
      } catch (error) {
        if (error.fields) {
          const first = Object.keys(error.fields)[0];
          const field = form.querySelector(`[name="${first}"]`);
          if (field) {
            field.focus();
            field.setAttribute('aria-invalid', 'true');
          }
        }
        App.toast(Object.values(error.fields || {})[0] || error.message, 'error');
        submit.disabled = false;
      }
    });
  }

  App.openJobModal = openJobModal;

  function renderJobsLayout(content, { query, permissionData, activeTab }) {
    return `<div class="jobs-layout">
      <div class="jobs-main">
        <div class="page-head">
          <h1>Optical jobs</h1>
          <p>Opportunities posted by optical companies, trainers and recruiters. Verified employers are reviewed by administrators.</p>
        </div>
        <div class="jobs-tabs" role="tablist" aria-label="Jobs views">
          <a class="network-tab${activeTab === 'browse' ? ' is-active' : ''}" href="/jobs${query.toString() ? `?${query}` : ''}" role="tab">Browse jobs</a>
          <a class="network-tab${activeTab === 'mine' ? ' is-active' : ''}" href="/jobs?tab=mine" role="tab">My job posts</a>
          <a class="network-tab" href="/applications" role="tab">My applications</a>
        </div>
        ${activeTab === 'browse' ? jobFilters(query) : ''}
        ${content}
      </div>
      <aside class="jobs-rail">
        ${permissionData ? permissionCard(permissionData) : ''}
        <section class="side-card rail-card">
          <h2>How jobs work</h2>
          <ul class="plain-list">
            <li>Companies, trainers and recruiters can publish vacancies.</li>
            <li>Administrators verify employers and can pause or revoke publishing.</li>
            <li>Each publisher may have an active-post limit set by an administrator.</li>
            <li>Report anything misleading so it can be reviewed.</li>
          </ul>
        </section>
        <section class="side-card rail-card">
          <h2>For job seekers</h2>
          <p>Keep your profile skills and headline current so optical employers can find you.</p>
          <a class="rail-link" href="/settings">Update your profile</a>
        </section>
      </aside>
    </div>`;
  }

  App.pages.jobs = async function jobs({ query }) {
    App.loading('Loading optical jobs…');
    const activeTab = query.get('tab') === 'mine' ? 'mine' : 'browse';
    let permissionData = { permission: { status: 'none' }, access: {}, eligible: false, isAdmin: App.state.user.isAdmin };
    try {
      permissionData = await App.api('/api/jobs/permission/me');
    } catch {
      /* keep defaults */
    }

    if (activeTab === 'mine') {
      let data;
      try {
        data = await App.api('/api/jobs/my');
      } catch (error) {
        App.error(error.message, () => App.pages.jobs({ query }));
        return;
      }
      permissionData = data;
      const jobs = data.jobs || [];
      const canPost = data.isAdmin || (data.access && data.access.allowed);
      const content = `<section class="feed-card">
        <div class="jobs-my-head">
          <div>
            <h2>Your job posts</h2>
            <p>${jobs.length} total · ${data.permission ? data.permission.activeCount : 0} active${
              data.permission && data.permission.jobLimit !== null ? ` of ${data.permission.jobLimit} allowed` : ' · unlimited'
            }</p>
          </div>
          ${
            canPost
              ? '<button type="button" class="btn btn-primary btn-sm" data-open-job-form>Post a job</button>'
              : ''
          }
        </div>
        ${
          jobs.length
            ? `<div class="job-list">${jobs.map((job) => jobCard(job, { manage: true })).join('')}</div>`
            : App.empty({
                icon: '💼',
                title: 'No job posts yet',
                text: data.eligible
                  ? 'Publish your first vacancy and it will appear here and on the Jobs board.'
                  : 'Only Optical Companies, Trainers and Recruiters can publish jobs.',
                action: data.eligible
                  ? '<button type="button" class="btn btn-secondary" data-open-job-form>Post a job</button>'
                  : '<a class="btn btn-secondary" href="/settings">Update your role</a>'
              })
        }
      </section>`;
      App.render(renderJobsLayout(content, { query, permissionData, activeTab }));
      document.title = 'My job posts — Optical Community';
      bindJobListActions();
      bindPermissionForm();
      return;
    }

    const params = new URLSearchParams();
    ['search', 'category', 'type', 'location'].forEach((key) => {
      if (query.get(key)) params.set(key, query.get(key));
    });
    let data;
    try {
      data = await App.api(`/api/jobs?${params}`);
    } catch (error) {
      App.error(error.message, () => App.pages.jobs({ query }));
      return;
    }
    const jobs = data.jobs || [];
    const filtered = ['search', 'category', 'type', 'location'].some((key) => query.get(key));
    const content = `<section class="feed-card jobs-results">
      <div class="jobs-results-head">
        <h2>${jobs.length} open role${jobs.length === 1 ? '' : 's'}</h2>
        <span>${filtered ? 'Filtered results' : 'All live listings'}</span>
      </div>
      ${
        jobs.length
          ? `<div class="job-list">${jobs.map((job) => jobCard(job)).join('')}</div>`
          : App.empty({
              icon: '🔎',
              title: filtered ? 'No roles match these filters' : 'No open roles right now',
              text: filtered
                ? 'Try a different category, type or location.'
                : 'Optical companies, trainers and recruiters will publish vacancies here. Check back soon.',
              action: filtered
                ? '<a class="btn btn-secondary" href="/jobs">Clear filters</a>'
                : '<a class="btn btn-secondary" href="/network">Grow your network</a>'
            })
      }
    </section>`;
    App.render(renderJobsLayout(content, { query, permissionData, activeTab }));
    document.title = 'Optical jobs — Optical Community';

    bindJobListActions();
    bindPermissionForm();
  };

  function bindPermissionForm() {
    document.querySelectorAll('[data-permission-form]').forEach((permissionForm) => {
      permissionForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const submit = permissionForm.querySelector('[type="submit"]');
        submit.disabled = true;
        try {
          await App.api('/api/jobs/permission/request', {
            method: 'POST',
            body: { note: permissionForm.note.value }
          });
          App.toast('Your verification request has been sent to the administrators.');
          App.reloadRoute();
        } catch (error) {
          App.toast(error.message, 'error');
          submit.disabled = false;
        }
      });
    });
  }

  function bindJobListActions() {
    document.querySelectorAll('[data-open-job-form]').forEach((button) =>
      button.addEventListener('click', () => openJobModal())
    );
  }

  async function handleJobAction(event) {
    const edit = event.target.closest('[data-job-edit]');
    if (edit) {
      try {
        const data = await App.api(`/api/jobs/${edit.dataset.jobEdit}`);
        openJobModal(data.job);
      } catch (error) {
        App.toast(error.message, 'error');
      }
      return;
    }

    const close = event.target.closest('[data-job-close]');
    if (close) {
      try {
        await App.api(`/api/jobs/${close.dataset.jobClose}`, {
          method: 'PATCH',
          body: { status: 'closed' }
        });
        App.toast('Job post closed.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
      }
      return;
    }

    const reopen = event.target.closest('[data-job-reopen]');
    if (reopen) {
      try {
        await App.api(`/api/jobs/${reopen.dataset.jobReopen}`, {
          method: 'PATCH',
          body: { status: 'active' }
        });
        App.toast('Job post reopened.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
      }
      return;
    }

    const remove = event.target.closest('[data-job-delete]');
    if (remove) {
      const ok = await App.confirm('Remove this job post? It will no longer appear publicly.', {
        title: 'Remove job post',
        confirmLabel: 'Remove'
      });
      if (!ok) return;
      try {
        await App.api(`/api/jobs/${remove.dataset.jobDelete}`, { method: 'DELETE' });
        App.toast('Job post removed.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
      }
    }
  }

  App.pages.job = async function job({ params }) {
    App.loading('Loading this role…');
    let data;
    try {
      data = await App.api(`/api/jobs/${params.id}`);
    } catch (error) {
      App.error(error.message, () => App.pages.job({ params }));
      return;
    }
    const item = data.job;
    const isOwner = item.isOwner;
    const canManage = item.canManage;
    const status = item.effectiveStatus || item.status;
    const applyButton =
      !item.isOwner && status === 'active'
        ? item.hasApplied
          ? '<button type="button" class="btn btn-primary" disabled>Application sent</button>'
          : `<button type="button" class="btn btn-primary" data-apply-job="${item.id}">Apply now</button>`
        : '';
    const apply = item.applicationLink
      ? `<a class="btn btn-primary" href="${App.escAttr(item.applicationLink)}" target="_blank" rel="noopener noreferrer">Apply on organization site</a>`
      : '';
    const email = item.contactEmail
      ? `<a class="btn ${apply ? 'btn-secondary' : 'btn-primary'}" href="mailto:${App.escAttr(item.contactEmail)}?subject=${encodeURIComponent('Application: ' + item.title)}">Email to apply</a>`
      : '';
    const phone = item.contactPhone
      ? `<a class="btn btn-secondary" href="tel:${App.escAttr(item.contactPhone)}">Call ${App.esc(item.contactPhone)}</a>`
      : '';

    App.render(`<div class="jobs-layout">
      <div class="jobs-main">
        <a class="back-link" href="/jobs">← All jobs</a>
        <article class="feed-card job-detail">
          <header class="job-detail-head">
            <div class="job-detail-title">
              ${App.avatar(item.author, 'app-avatar-xl')}
              <div>
                <h1>${App.esc(item.title)}</h1>
                <p>${App.esc(item.companyName)} · ${App.esc(item.location)}</p>
                <div class="job-tags">
                  <span>${App.esc(item.employmentType)}</span>
                  <span>${App.esc(item.category)}</span>
                  ${item.salary ? `<span>${App.esc(item.salary)}</span>` : ''}
                </div>
              </div>
            </div>
            <div class="job-detail-badges">
              ${jobStatusBadge(item)}
              ${item.deadline ? `<span class="status-badge status-muted">Closes ${App.esc(App.fullDate(item.deadline))}</span>` : ''}
            </div>
          </header>

          <div class="job-detail-actions">
            ${status === 'active' ? applyButton + apply + email + phone : '<p class="form-help">This role is no longer accepting applications.</p>'}
          </div>

          <section class="job-section">
            <h2>About the role</h2>
            <p class="pre-wrap">${App.esc(item.description)}</p>
          </section>
          ${
            item.qualifications
              ? `<section class="job-section"><h2>Qualifications</h2><p class="pre-wrap">${App.esc(item.qualifications)}</p></section>`
              : ''
          }
          ${
            item.skills
              ? `<section class="job-section"><h2>Skills</h2><div class="job-tags job-tags-wrap">${item.skills
                  .split(',')
                  .filter(Boolean)
                  .slice(0, 12)
                  .map((skill) => `<span>${App.esc(skill.trim())}</span>`)
                  .join('')}</div></section>`
              : ''
          }
          ${
            item.experienceRequired
              ? `<section class="job-section"><h2>Experience</h2><p>${App.esc(item.experienceRequired)}</p></section>`
              : ''
          }

          ${
            canManage
              ? `<section class="job-section" data-applicants-section>
                  <h2>Applicants <span class="qa-meta" data-applicant-count></span></h2>
                  <div class="lesson-list" data-applicants-list>
                    <p class="admin-muted">Loading applicants…</p>
                  </div>
                </section>`
              : ''
          }

          <section class="job-section job-contact">
            <h2>Contact</h2>
            ${item.contactEmail ? `<p><strong>Email:</strong> <a href="mailto:${App.escAttr(item.contactEmail)}">${App.esc(item.contactEmail)}</a></p>` : ''}
            ${item.contactPhone ? `<p><strong>Phone:</strong> <a href="tel:${App.escAttr(item.contactPhone)}">${App.esc(item.contactPhone)}</a></p>` : ''}
            ${item.applicationLink ? `<p><strong>Application:</strong> <a href="${App.escAttr(item.applicationLink)}" target="_blank" rel="noopener noreferrer">Open application page</a></p>` : ''}
          </section>

          <footer class="job-detail-foot">
            <p>Posted by <a href="/organization/${item.userId}">${App.esc(item.author.name)}</a> · ${App.esc(App.fullDate(item.createdAt))}</p>
            <div class="job-detail-manage">
              ${canManage ? `<button type="button" class="btn btn-secondary btn-sm" data-job-edit="${item.id}">Edit job</button>` : ''}
              ${isOwner && item.status === 'active' ? `<button type="button" class="btn btn-ghost btn-sm" data-job-close="${item.id}">Close job</button>` : ''}
              ${canManage ? `<button type="button" class="btn btn-ghost btn-sm danger-text" data-job-delete="${item.id}">Remove</button>` : ''}
              ${!isOwner ? `<button type="button" class="btn btn-ghost btn-sm" data-job-report="${item.id}">Report job</button>` : ''}
            </div>
          </footer>
        </article>
      </div>
      <aside class="jobs-rail">
        <section class="side-card rail-card">
          <h2>About the organization</h2>
          <div class="org-mini">
            ${App.avatar(item.author, 'app-avatar-lg')}
            <div><strong>${App.esc(item.companyName)}</strong><span>${App.esc(item.author.roleLabel)}</span></div>
          </div>
          <a class="rail-link" href="/organization/${item.userId}">View organization profile</a>
        </section>
        <section class="side-card rail-card">
          <h2>Application safety</h2>
          <p>Optical Community verifies that the publisher is an approved organization. Never pay a fee to apply for a job.</p>
          <button type="button" class="rail-link danger-text" data-job-report="${item.id}">Report this job</button>
        </section>
      </aside>
    </div>`);
    document.title = `${item.title} — Optical Community`;
    if (canManage) await loadApplicants(item.id);
  };

  // ---------------------------------------------------------------------------
  // Applications
  // ---------------------------------------------------------------------------

  const APPLICATION_LABELS = {
    submitted: ['status-pending', 'Received'],
    shortlisted: ['status-verified', 'Shortlisted'],
    accepted: ['status-verified', 'Accepted'],
    rejected: ['status-muted', 'Not selected']
  };

  function applicantRow(application) {
    const [badgeClass, badgeLabel] = APPLICATION_LABELS[application.status] || [
      'status-muted',
      application.status
    ];
    const applicant = application.applicant;
    return `<div class="lesson-row" data-applicant-id="${application.id}">
      ${App.avatar(applicant, 'app-avatar-sm')}
      <div class="lesson-copy">
        <strong><a href="/profile/${applicant.id}">${App.esc(applicant.name)}</a></strong>
        <span>${App.esc(applicant.roleLabel)}${applicant.location ? ` · ${App.esc(applicant.location)}` : ''}</span>
        ${applicant.headline ? `<span>${App.esc(applicant.headline)}</span>` : ''}
        ${application.note ? `<span>“${App.esc(application.note)}”</span>` : ''}
        ${applicant.email ? `<span>${App.esc(applicant.email)}</span>` : ''}
        ${applicant.phone ? `<span>${App.esc(applicant.phone)}</span>` : ''}
      </div>
      <div class="admin-actions-cell">
        <span class="status-badge ${badgeClass}">${App.esc(badgeLabel)}</span>
        <button type="button" class="btn btn-ghost btn-xs" data-applicant-action="shortlisted" data-application-id="${application.id}">Shortlist</button>
        <button type="button" class="btn btn-ghost btn-xs" data-applicant-action="accepted" data-application-id="${application.id}">Accept</button>
        <button type="button" class="btn btn-ghost btn-xs danger-text" data-applicant-action="rejected" data-application-id="${application.id}">Reject</button>
      </div>
    </div>`;
  }

  async function loadApplicants(jobId) {
    const list = document.querySelector('[data-applicants-list]');
    if (!list) return;
    try {
      const data = await App.api(`/api/jobs/${jobId}/applications`);
      const applications = data.applications || [];
      const count = document.querySelector('[data-applicant-count]');
      if (count) count.textContent = `(${applications.length})`;
      list.innerHTML = applications.length
        ? applications.map(applicantRow).join('')
        : '<p class="admin-muted">No applications yet. Share the role to reach more candidates.</p>';
    } catch (error) {
      list.innerHTML = `<p class="admin-muted">${App.esc(error.message)}</p>`;
    }
  }

  function openApplyModal(job) {
    const dialog = App.modal(`
      <div class="oc-modal-head">
        <h2>Apply for ${App.esc(job.title)}</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <p class="oc-modal-text">Your profile, headline, skills and contact details will be shared with ${App.esc(
        job.companyName
      )}.</p>
      <form data-apply-form>
        <label class="field">
          <span class="field-label">Message to the employer <span class="field-optional">optional</span></span>
          <textarea name="note" rows="4" maxlength="1500" placeholder="Why you are a good fit for this role"></textarea>
        </label>
        <p class="form-help">Keep your profile up to date so employers can review your qualifications.</p>
        <div class="oc-modal-actions">
          <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
          <button type="submit" class="btn btn-primary">Send application</button>
        </div>
      </form>`);
    if (!dialog) return;
    const form = dialog.querySelector('[data-apply-form]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        const data = await App.api(`/api/jobs/${job.id}/apply`, {
          method: 'POST',
          body: { note: form.note.value.trim() }
        });
        App.closeModal();
        App.toast(data.message || 'Application sent.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
        button.disabled = false;
      }
    });
  }

  // Job actions are delegated once from the document. The listener stays active
  // for detail pages and "My jobs" regardless of which render path ran.
  document.addEventListener('click', async (event) => {
    if (event.target.closest('[data-job-report]')) {
      const button = event.target.closest('[data-job-report]');
      App.openReportModal('job', button.dataset.jobReport);
      return;
    }

    const applyButton = event.target.closest('[data-apply-job]');
    if (applyButton) {
      try {
        const data = await App.api(`/api/jobs/${applyButton.dataset.applyJob}`);
        openApplyModal(data.job);
      } catch (error) {
        App.toast(error.message, 'error');
      }
      return;
    }

    const applicantAction = event.target.closest('[data-applicant-action]');
    if (applicantAction) {
      applicantAction.disabled = true;
      try {
        await App.api(`/api/applications/${applicantAction.dataset.applicationId}`, {
          method: 'PATCH',
          body: { status: applicantAction.dataset.applicantAction }
        });
        App.toast('Applicant updated. The candidate has been notified.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
        applicantAction.disabled = false;
      }
      return;
    }

    handleJobAction(event);
  });

  App.jobCard = jobCard;
})();
