'use strict';

/* Jobs — browse verified roles, manage access and publish opportunities. */

(function () {
  const App = window.OCApp;
  if (!App) return;

  function todayValue() {
    return new Date().toISOString().slice(0, 10);
  }

  // The applicant categories come from the same public registration config the
  // sign-up page uses, so this list cannot drift from the stored professions.
  let eligibilityCategories = null;
  async function getEligibilityCategories() {
    if (eligibilityCategories) return eligibilityCategories;
    try {
      const data = await App.api('/api/registration/options');
      eligibilityCategories = (data.professions || []).map((item) => ({
        value: item.id,
        label: item.label
      }));
    } catch {
      eligibilityCategories = [];
    }
    return eligibilityCategories;
  }

  function jobStatusBadge(job) {
    const status = job.effectiveStatus || job.status;
    if (status === 'pending') return '<span class="status-badge status-pending">Pending</span>';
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
            ${job.eligibility && job.eligibility.restricted ? '<span>Limited categories</span>' : ''}
          </div>
        </div>
      </div>
      ${job.description ? `<p class="job-snippet">${App.esc(job.description.slice(0, 190))}${job.description.length > 190 ? '…' : ''}</p>` : ''}
      ${
        manage && job.applicationStatusCounts
          ? `<p class="job-application-summary">Applications: <strong>${job.applicationStatusCounts.total || 0}</strong> · Received ${job.applicationStatusCounts.received || 0} · Shortlisted ${job.applicationStatusCounts.shortlisted || 0} · Accepted ${job.applicationStatusCounts.accepted || 0} · Not selected ${job.applicationStatusCounts.notSelected || 0}</p>`
          : ''
      }
      <div class="job-card-actions">
        ${
          manage
            ? `<a class="btn btn-ghost btn-sm" href="/jobs/${job.id}#applicants">Applicants${
                Number.isFinite(job.applicationCount) ? ` (${job.applicationCount})` : ''
              }</a>`
            : ''
        }
        <a class="btn btn-secondary btn-sm" href="/jobs/${job.id}">View role</a>
        ${
          manage
            ? `<button type="button" class="btn btn-ghost btn-sm" data-job-edit="${job.id}">Edit</button>
               ${
                 job.status === 'active'
                   ? `<button type="button" class="btn btn-ghost btn-sm" data-job-close="${job.id}">Close</button>`
                   : job.status === 'closed'
                     ? `<button type="button" class="btn btn-ghost btn-sm" data-job-reopen="${job.id}">Reopen</button>`
                     : ''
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
        <p>Only Optical Companies, Optical Shop Owners, Trainers and Recruiters can request job publishing access. Your current role cannot publish vacancies.</p>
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
        <p>Only approved companies, optical shop owners, recruiters and training institutes can publish job postings. Submit your organization for review.</p>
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

  const QUESTION_TYPES = [
    ['text', 'Short text'],
    ['textarea', 'Long text'],
    ['select', 'Single choice'],
    ['dropdown', 'Dropdown'],
    ['checkbox', 'Yes / No']
  ];

  function questionRow(question = {}) {
    const type = question.fieldType || 'text';
    const isChoice = type === 'select' || type === 'dropdown';
    return `<div class="job-question-row" data-question-row${
      question.id ? ` data-question-id="${question.id}"` : ''
    }>
      <div class="job-question-fields">
        <label class="field"><span class="field-label">Question</span>
          <input data-question-label maxlength="200" value="${App.escAttr(question.label || '')}" placeholder="e.g. Which contact lens brands do you fit?">
        </label>
        <label class="field job-question-type"><span class="field-label">Answer type</span>
          <select data-question-type>
            ${QUESTION_TYPES.map(
              ([value, label]) =>
                `<option value="${value}"${type === value ? ' selected' : ''}>${label}</option>`
            ).join('')}
          </select>
        </label>
      </div>
      <label class="field job-question-options"${isChoice ? '' : ' hidden'}>
        <span class="field-label">Options <span class="field-optional">one per line</span></span>
        <textarea data-question-options rows="3" maxlength="1200" placeholder="Option one\nOption two">${App.esc(
          (question.options || []).join('\n')
        )}</textarea>
      </label>
      <div class="job-question-row-foot">
        <label class="job-question-required"><input type="checkbox" data-question-required${
          question.isRequired || question.required ? ' checked' : ''
        }> Required</label>
        <div class="job-question-actions">
          <button type="button" class="btn btn-ghost btn-xs" data-question-up aria-label="Move question up">↑</button>
          <button type="button" class="btn btn-ghost btn-xs" data-question-down aria-label="Move question down">↓</button>
          <button type="button" class="btn btn-ghost btn-xs danger-text" data-question-remove>Remove</button>
        </div>
      </div>
    </div>`;
  }

  function jobForm(job = null, categories = []) {
    const value = (key, fallback = '') => App.escAttr(job ? job[key] || '' : fallback);
    const selectedCategories = new Set((job && job.eligibleCategories) || []);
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
          <fieldset class="field field-full job-eligibility-field">
            <legend class="field-label">Who can apply</legend>
            <p class="form-help">Select one or more applicant categories. Leave every box clear to open the role to everyone.</p>
            <div class="job-eligibility-grid">
              ${categories
                .map(
                  (category) => `<label class="job-eligibility-option">
                    <input type="checkbox" name="eligibleCategories" value="${App.escAttr(category.value)}"${
                      selectedCategories.has(category.value) ? ' checked' : ''
                    }>
                    <span>${App.esc(category.label)}</span>
                  </label>`
                )
                .join('')}
            </div>
          </fieldset>
          <fieldset class="field field-full job-questions-field">
            <legend class="field-label">Application questions <span class="field-optional">optional</span></legend>
            <p class="form-help">Applicants answer these when they apply. Add up to 20 questions, then use the arrows to reorder them.</p>
            <div class="job-question-list" data-question-list>${(job && job.questions ? job.questions : [])
              .map((question) => questionRow(question))
              .join('')}</div>
            <button type="button" class="btn btn-ghost btn-sm" data-add-question>Add question</button>
          </fieldset>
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
    const formData = new FormData(form);
    const data = {};
    formData.forEach((value, key) => {
      if (key === 'eligibleCategories') return;
      data[key] = typeof value === 'string' ? value.trim() : value;
    });
    // Repeated checkbox names need getAll(); forEach keeps only the last value.
    data.eligibleCategories = formData.getAll('eligibleCategories').map((value) => String(value));
    // Questions are read from the builder rows, not named form fields, so the
    // order on screen is the order that is saved.
    data.questions = Array.from(form.querySelectorAll('[data-question-row]')).map((row) => {
      const id = Number.parseInt(row.dataset.questionId, 10);
      return {
        ...(Number.isFinite(id) ? { id } : {}),
        label: row.querySelector('[data-question-label]').value.trim(),
        fieldType: row.querySelector('[data-question-type]').value,
        options: row
          .querySelector('[data-question-options]')
          .value.split('\n')
          .map((option) => option.trim())
          .filter(Boolean),
        required: row.querySelector('[data-question-required]').checked
      };
    });
    return data;
  }

  async function openJobModal(job = null) {
    const categories = await getEligibilityCategories();
    const dialog = App.modal(jobForm(job, categories));
    const form = dialog.querySelector('[data-job-form]');

    const questionList = form.querySelector('[data-question-list]');
    const syncQuestionRow = (row) => {
      if (!row) return;
      const type = row.querySelector('[data-question-type]').value;
      row.querySelector('[data-question-options]').hidden = !(
        type === 'select' || type === 'dropdown'
      );
    };
    const refreshQuestionButtons = () => {
      const rows = Array.from(questionList.querySelectorAll('[data-question-row]'));
      rows.forEach((row, index) => {
        row.querySelector('[data-question-up]').disabled = index === 0;
        row.querySelector('[data-question-down]').disabled = index === rows.length - 1;
      });
    };
    questionList.addEventListener('change', (event) => {
      syncQuestionRow(event.target.closest('[data-question-row]'));
    });
    questionList.addEventListener('click', (event) => {
      const row = event.target.closest('[data-question-row]');
      if (!row) return;
      if (event.target.closest('[data-question-up]') && row.previousElementSibling) {
        questionList.insertBefore(row, row.previousElementSibling);
      } else if (event.target.closest('[data-question-down]') && row.nextElementSibling) {
        questionList.insertBefore(row.nextElementSibling, row);
      } else if (event.target.closest('[data-question-remove]')) {
        row.remove();
      } else {
        return;
      }
      refreshQuestionButtons();
    });
    form.querySelector('[data-add-question]').addEventListener('click', () => {
      questionList.insertAdjacentHTML('beforeend', questionRow());
      syncQuestionRow(questionList.lastElementChild);
      refreshQuestionButtons();
    });
    questionList.querySelectorAll('[data-question-row]').forEach(syncQuestionRow);
    refreshQuestionButtons();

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
          <p>Opportunities posted by optical companies, shop owners, trainers and recruiters. Verified employers are reviewed by administrators.</p>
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
            <li>Companies, shop owners, trainers and recruiters can publish vacancies.</li>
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
                  : 'Only Optical Companies, Optical Shop Owners, Trainers and Recruiters can publish jobs.',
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
                : 'Optical companies, shop owners, trainers and recruiters will publish vacancies here. Check back soon.',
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
    const eligibility = item.eligibility || { restricted: false, categories: [], canApply: true };
    const canApply = eligibility.canApply !== false;
    const applyButton =
      !item.isOwner && status === 'active'
        ? item.hasApplied
          ? '<button type="button" class="btn btn-primary" disabled>Application sent</button>'
          : canApply
            ? `<button type="button" class="btn btn-primary" data-apply-job="${item.id}">Apply now</button>`
            : '<button type="button" class="btn btn-primary" disabled>Not eligible to apply</button>'
        : '';
    const blockedNote = !canApply
      ? '<p class="form-help job-eligibility-note">This role is limited to selected applicant categories. Your profile does not match them.</p>'
      : '';
    const eligibilitySection = `<section class="job-section job-eligibility">
      <h2>Who can apply</h2>
      ${
        eligibility.restricted
          ? `<p>This role is open only to: ${eligibility.categories
              .map((category) => `<span class="job-eligibility-chip">${App.esc(category.label)}</span>`)
              .join(' ')}</p>`
          : '<p>This role is open to every member of the community.</p>'
      }
      ${!canApply ? '<p class="form-help job-eligibility-note">Your profile category does not match this role, so you cannot apply.</p>' : ''}
    </section>`;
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
            ${
              status === 'active'
                ? applyButton + (canApply ? apply + email + phone : blockedNote)
                : '<p class="form-help">This role is no longer accepting applications.</p>'
            }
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

          ${eligibilitySection}

          ${
            canManage
              ? `<section class="job-section" id="applicants" data-applicants-section>
                  <h2>Applicants <span class="qa-meta" data-applicant-count></span></h2>
                  <div class="applicant-summary" data-applicant-summary></div>
                  <div class="applicant-toolbar" data-applicant-toolbar>
                    <div class="search-input">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
                      <label class="sr-only" for="applicantSearch">Search applicants</label>
                      <input id="applicantSearch" type="search" data-applicant-search placeholder="Search by applicant name">
                    </div>
                    <label class="sr-only" for="applicantStatus">Status</label>
                    <select id="applicantStatus" data-applicant-status>
                      <option value="">All statuses</option>
                      <option value="submitted">Received</option>
                      <option value="shortlisted">Shortlisted</option>
                      <option value="accepted">Accepted</option>
                      <option value="rejected">Not selected</option>
                    </select>
                    <label class="sr-only" for="applicantProfession">Profession</label>
                    <select id="applicantProfession" data-applicant-profession>
                      <option value="">All professions</option>
                    </select>
                    <label class="sr-only" for="applicantSort">Sort</label>
                    <select id="applicantSort" data-applicant-sort>
                      <option value="newest">Newest first</option>
                      <option value="oldest">Oldest first</option>
                    </select>
                  </div>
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
            ${item.applicationLink && (canApply || isOwner || canManage) ? `<p><strong>Application:</strong> <a href="${App.escAttr(item.applicationLink)}" target="_blank" rel="noopener noreferrer">Open application page</a></p>` : ''}
          </section>

          <footer class="job-detail-foot">
            <p>Posted by <a href="/organization/${item.userId}">${App.esc(item.author.name)}</a> · ${App.esc(App.fullDate(item.createdAt))}</p>
            <div class="job-detail-manage">
              ${canManage ? `<button type="button" class="btn btn-secondary btn-sm" data-job-edit="${item.id}">Edit job</button>` : ''}
              ${isOwner && item.status === 'active' ? `<button type="button" class="btn btn-ghost btn-sm" data-job-close="${item.id}">Close job</button>` : ''}
              ${isOwner && item.status === 'closed' ? `<button type="button" class="btn btn-ghost btn-sm" data-job-reopen="${item.id}">Reopen job</button>` : ''}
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
    if (canManage) {
      await loadApplicants(item.id);
      ['input', 'change'].forEach((eventName) => {
        document.querySelector('[data-applicant-search]')?.addEventListener(eventName, renderApplicants);
        document.querySelector('[data-applicant-status]')?.addEventListener(eventName, renderApplicants);
        document.querySelector('[data-applicant-profession]')?.addEventListener(eventName, renderApplicants);
        document.querySelector('[data-applicant-sort]')?.addEventListener(eventName, renderApplicants);
      });
    }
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
    const verifiedLine = applicant.professionVerified
      ? `Verified: ${applicant.verifiedProfessionLabel}`
      : 'Profession not verified';
    return `<div class="applicant-row" data-applicant-id="${application.id}">
      <div class="applicant-head">
        ${App.avatar(applicant, 'app-avatar-sm')}
        <div class="applicant-id">
          <strong><a href="/profile/${applicant.id}">${App.esc(applicant.name)}</a></strong>
          <span>${App.esc(applicant.roleLabel)}${applicant.location ? ` · ${App.esc(applicant.location)}` : ''}</span>
          <span>${App.esc(verifiedLine)}</span>
          ${applicant.headline ? `<span>${App.esc(applicant.headline)}</span>` : ''}
          ${application.note ? `<span>“${App.esc(application.note)}”</span>` : ''}
          ${applicant.email ? `<span>${App.esc(applicant.email)}</span>` : ''}
          ${applicant.phone ? `<span>${App.esc(applicant.phone)}</span>` : ''}
          <span>Applied ${App.esc(App.fullDate(application.createdAt))}</span>
          <span class="resume-line">${
            application.resume
              ? `Resume: <a href="${App.escAttr(application.resume.url)}" download>${App.esc(
                  application.resume.name
                )}</a> (${formatFileSize(application.resume.size)})`
              : 'No resume attached'
          }</span>
        </div>
        <div class="applicant-actions">
          <span class="status-badge ${badgeClass}">${App.esc(badgeLabel)}</span>
          <button type="button" class="btn btn-ghost btn-xs" data-view-application="${application.id}">Details</button>
          <button type="button" class="btn btn-ghost btn-xs" data-applicant-action="shortlisted" data-application-id="${application.id}">Shortlist</button>
          <button type="button" class="btn btn-ghost btn-xs" data-applicant-action="accepted" data-application-id="${application.id}">Accept</button>
          <button type="button" class="btn btn-ghost btn-xs danger-text" data-applicant-action="rejected" data-application-id="${application.id}">Reject</button>
        </div>
      </div>
      ${
        (application.answers || []).length
          ? `<div class="job-answer-list applicant-answers">${application.answers
              .map(
                (answer) =>
                  `<div class="application-answer"><strong>${App.esc(answer.label)}</strong><p class="pre-wrap">${App.esc(answer.answer || '—')}</p></div>`
              )
              .join('')}</div>`
          : ''
      }
    </div>`;
  }

  let applicantApplications = [];
  let applicantJobId = null;

  function applicantProfessionValue(application) {
    const applicant = application.applicant || {};
    return applicant.verifiedProfession || applicant.role || '';
  }

  function applicantProfessionLabel(application) {
    const applicant = application.applicant || {};
    return applicant.professionVerified
      ? applicant.verifiedProfessionLabel
      : applicant.roleLabel || '';
  }

  function renderApplicantSummary() {
    const summary = document.querySelector('[data-applicant-summary]');
    if (!summary) return;
    const counts = { submitted: 0, shortlisted: 0, accepted: 0, rejected: 0 };
    applicantApplications.forEach((application) => {
      if (counts[application.status] !== undefined) counts[application.status] += 1;
    });
    summary.innerHTML = `<span>Total: <strong>${applicantApplications.length}</strong></span>
      <span>Received: <strong>${counts.submitted}</strong></span>
      <span>Shortlisted: <strong>${counts.shortlisted}</strong></span>
      <span>Accepted: <strong>${counts.accepted}</strong></span>
      <span>Not selected: <strong>${counts.rejected}</strong></span>`;
  }

  function populateApplicantProfessions() {
    const select = document.querySelector('[data-applicant-profession]');
    if (!select) return;
    const selected = select.value;
    const values = [...new Set(applicantApplications.map((application) => applicantProfessionValue(application)).filter(Boolean))];
    select.innerHTML = '<option value="">All professions</option>' + values
      .map((value) => {
        const label = applicantApplications.find((application) => applicantProfessionValue(application) === value);
        return `<option value="${App.escAttr(value)}">${App.esc(label ? applicantProfessionLabel(label) : value)}</option>`;
      })
      .join('');
    if (values.includes(selected)) select.value = selected;
  }

  function renderApplicants() {
    const list = document.querySelector('[data-applicants-list]');
    if (!list) return;
    const search = (document.querySelector('[data-applicant-search]')?.value || '').trim().toLowerCase();
    const status = document.querySelector('[data-applicant-status]')?.value || '';
    const profession = document.querySelector('[data-applicant-profession]')?.value || '';
    const sort = document.querySelector('[data-applicant-sort]')?.value || 'newest';

    let filtered = applicantApplications.filter((application) => {
      const applicant = application.applicant || {};
      const name = String(applicant.name || '').toLowerCase();
      if (search && !name.includes(search)) return false;
      if (status && application.status !== status) return false;
      if (profession && applicantProfessionValue(application) !== profession) return false;
      return true;
    });
    filtered = filtered.sort((a, b) => {
      const first = new Date(a.createdAt).getTime() || a.id;
      const second = new Date(b.createdAt).getTime() || b.id;
      return sort === 'oldest' ? first - second : second - first;
    });

    const count = document.querySelector('[data-applicant-count]');
    if (count) count.textContent = `(${filtered.length} of ${applicantApplications.length})`;

    if (!applicantApplications.length) {
      list.innerHTML = '<p class="admin-muted">No applications yet. Share the role to reach more candidates.</p>';
      return;
    }
    if (!filtered.length) {
      list.innerHTML = '<p class="admin-muted">No applicants match these filters. Try a different search, status or profession.</p>';
      return;
    }
    list.innerHTML = filtered.map(applicantRow).join('');
  }

  async function loadApplicants(jobId) {
    const list = document.querySelector('[data-applicants-list]');
    if (!list) return;
    applicantJobId = jobId;
    try {
      const data = await App.api(`/api/jobs/${jobId}/applications`);
      applicantApplications = data.applications || [];
      renderApplicantSummary();
      populateApplicantProfessions();
      renderApplicants();
    } catch (error) {
      list.innerHTML = `<p class="admin-muted">${App.esc(error.message)}</p>`;
    }
  }

  async function openApplicationDetails(id) {
    try {
      const data = await App.api(`/api/applications/${id}`);
      const application = data.application;
      const applicant = application.applicant || {};
      const answers = (application.answers || [])
        .map(
          (answer) =>
            `<div class="application-answer">
              <strong>${App.esc(answer.label)}</strong>
              <p class="pre-wrap">${App.esc(answer.answer || '—')}</p>
            </div>`
        )
        .join('');
      const resume = application.resume
        ? `<p class="resume-line">Resume: <a href="${App.escAttr(application.resume.url)}" download>${App.esc(
            application.resume.name
          )}</a> (${formatFileSize(application.resume.size)})</p>`
        : '<p class="resume-line">No resume attached</p>';
      App.modal(`
        <div class="oc-modal-head">
          <h2>Application details</h2>
          <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
        </div>
        <div class="application-detail">
          <div class="application-detail-head">
            ${App.avatar(applicant, 'app-avatar-md')}
            <div>
              <strong><a href="/profile/${applicant.id}">${App.esc(applicant.name)}</a></strong>
              <p>${App.esc(applicant.roleLabel)}${applicant.location ? ` · ${App.esc(applicant.location)}` : ''}</p>
              <p>${App.esc(applicant.professionVerified ? applicant.verifiedProfessionLabel : 'Profession not verified')}</p>
            </div>
          </div>
          <dl class="application-detail-meta">
            <div><dt>Status</dt><dd>${App.esc((APPLICATION_LABELS[application.status] && APPLICATION_LABELS[application.status][1]) || application.status)}</dd></div>
            <div><dt>Applied</dt><dd>${App.esc(App.fullDate(application.createdAt))}</dd></div>
            ${applicant.headline ? `<div><dt>Headline</dt><dd>${App.esc(applicant.headline)}</dd></div>` : ''}
            ${applicant.skills ? `<div><dt>Skills</dt><dd>${App.esc(applicant.skills)}</dd></div>` : ''}
            ${applicant.email ? `<div><dt>Email</dt><dd>${App.esc(applicant.email)}</dd></div>` : ''}
            ${applicant.phone ? `<div><dt>Phone</dt><dd>${App.esc(applicant.phone)}</dd></div>` : ''}
          </dl>
          ${application.note ? `<div class="application-answer"><strong>Message to employer</strong><p class="pre-wrap">${App.esc(application.note)}</p></div>` : ''}
          ${answers ? `<div class="application-answers">${answers}</div>` : ''}
          ${resume}
        </div>
      `);
    } catch (error) {
      App.toast(error.message, 'error');
    }
  }

  // Resume upload rules. The server repeats every check and trusts only the
  // file signature, so a modified client cannot store a different file type.
  const RESUME_MAX_BYTES = 5 * 1024 * 1024;
  const RESUME_NAME_RE = /\.(pdf|doc|docx)$/i;
  const RESUME_MIME_TYPES = {
    'application/pdf': 'pdf',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx'
  };

  function formatFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function checkResumeFile(file) {
    if (!file) throw new Error('Choose a resume file first.');
    if (!RESUME_NAME_RE.test(file.name || '')) {
      throw new Error('Choose a PDF, DOC or DOCX resume.');
    }
    if (file.type && !RESUME_MIME_TYPES[file.type]) {
      throw new Error('Choose a PDF, DOC or DOCX resume.');
    }
    if (!file.size) throw new Error('The selected resume file is empty.');
    if (file.size > RESUME_MAX_BYTES) {
      throw new Error('This resume is too large. The limit is 5 MB.');
    }
  }

  function readResumeFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('We could not read that file. Choose it again.'));
      reader.onload = () => resolve({ name: file.name, data: String(reader.result) });
      reader.readAsDataURL(file);
    });
  }

  function applyQuestionField(question) {
    const name = `q-${question.id}`;
    const label = App.esc(question.label);
    const requiredAttr = question.isRequired ? ' required' : '';
    const mark = question.isRequired
      ? ' <span class="field-required">required</span>'
      : ' <span class="field-optional">optional</span>';
    if (question.fieldType === 'select') {
      return `<fieldset class="field field-full apply-question">
        <legend class="field-label">${label}${mark}</legend>
        <div class="apply-choice-list">${(question.options || [])
          .map(
            (option) =>
              `<label class="apply-choice"><input type="radio" name="${name}" value="${App.escAttr(
                option
              )}"${requiredAttr}> <span>${App.esc(option)}</span></label>`
          )
          .join('')}</div>
      </fieldset>`;
    }
    if (question.fieldType === 'dropdown') {
      return `<label class="field field-full apply-question">
        <span class="field-label">${label}${mark}</span>
        <select name="${name}"${requiredAttr}>
          <option value="">Choose an answer</option>
          ${(question.options || [])
            .map((option) => `<option value="${App.escAttr(option)}">${App.esc(option)}</option>`)
            .join('')}
        </select>
      </label>`;
    }
    if (question.fieldType === 'checkbox') {
      return `<fieldset class="field field-full apply-question">
        <legend class="field-label">${label}${mark}</legend>
        <div class="apply-choice-list apply-choice-inline">
          <label class="apply-choice"><input type="radio" name="${name}" value="Yes"${requiredAttr}> <span>Yes</span></label>
          <label class="apply-choice"><input type="radio" name="${name}" value="No"${requiredAttr}> <span>No</span></label>
        </div>
      </fieldset>`;
    }
    if (question.fieldType === 'textarea') {
      return `<label class="field field-full apply-question">
        <span class="field-label">${label}${mark}</span>
        <textarea name="${name}" rows="4" maxlength="5000"${requiredAttr}></textarea>
      </label>`;
    }
    return `<label class="field field-full apply-question">
      <span class="field-label">${label}${mark}</span>
      <input name="${name}" maxlength="500"${requiredAttr}>
    </label>`;
  }

  function openApplyModal(job) {
    const questions = Array.isArray(job.questions) ? job.questions : [];
    const dialog = App.modal(`
      <div class="oc-modal-head">
        <h2>Apply for ${App.esc(job.title)}</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <p class="oc-modal-text">Your profile, headline, skills and contact details will be shared with ${App.esc(
        job.companyName
      )}.</p>
      <form data-apply-form>
        ${
          questions.length
            ? `<div class="apply-question-list">${questions.map(applyQuestionField).join('')}</div>`
            : ''
        }
        <div class="field field-full resume-field">
          <span class="field-label">Resume <span class="field-optional">optional</span></span>
          <input type="file" name="resume" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
          <p class="form-help">PDF, DOC or DOCX. Maximum 5 MB. Choose the file again to replace it.</p>
          <p class="form-help resume-status" data-resume-status hidden></p>
        </div>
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
    const resumeInput = form.querySelector('[name="resume"]');
    const resumeStatus = form.querySelector('[data-resume-status]');

    resumeInput.addEventListener('change', () => {
      const file = resumeInput.files && resumeInput.files[0];
      if (!file) {
        resumeStatus.hidden = true;
        resumeStatus.textContent = '';
        return;
      }
      try {
        checkResumeFile(file);
        resumeStatus.textContent = `Selected: ${file.name} (${formatFileSize(file.size)})`;
        resumeStatus.hidden = false;
      } catch (error) {
        resumeInput.value = '';
        resumeStatus.textContent = '';
        resumeStatus.hidden = true;
        App.toast(error.message, 'error');
      }
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      let resume = null;
      const resumeFile = resumeInput.files && resumeInput.files[0];
      if (resumeFile) {
        try {
          checkResumeFile(resumeFile);
          resume = await readResumeFile(resumeFile);
        } catch (error) {
          App.toast(error.message, 'error');
          button.disabled = false;
          return;
        }
      }
      const answers = questions.map((question) => {
        const name = `q-${question.id}`;
        const checked = form.querySelector(`input[name="${name}"]:checked`);
        const field = form.querySelector(`[name="${name}"]`);
        return {
          requirementId: question.id,
          answer: checked ? checked.value : field ? field.value.trim() : ''
        };
      });
      const missing = questions.find(
        (question, index) => question.isRequired && !answers[index].answer
      );
      if (missing) {
        App.toast(`Answer the required question “${missing.label}”.`, 'error');
        button.disabled = false;
        return;
      }
      try {
        const data = await App.api(`/api/jobs/${job.id}/apply`, {
          method: 'POST',
          body: { note: form.note.value.trim(), answers, ...(resume ? { resume } : {}) }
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

    const viewApplication = event.target.closest('[data-view-application]');
    if (viewApplication) {
      openApplicationDetails(viewApplication.dataset.viewApplication);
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
})();
