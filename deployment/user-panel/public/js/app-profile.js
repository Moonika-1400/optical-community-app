'use strict';

/* Profiles, organization pages and account settings. */

(function () {
  const App = window.OCApp;
  if (!App) return;

  const ORG_ROLES = ['company', 'shop_owner', 'trainer', 'recruiter'];

  function websiteLink(website) {
    if (!website) return '';
    try {
      const url = new URL(website);
      const label = url.hostname.replace(/^www\./, '');
      return `<a class="profile-website" href="${App.escAttr(url.toString())}" target="_blank" rel="noopener noreferrer">${App.esc(label)}</a>`;
    } catch {
      return '';
    }
  }

  function actionButtons(profile, relation, isSelf) {
    if (isSelf) {
      return `<a class="btn btn-primary btn-sm" href="/settings">Edit profile</a>
        <a class="btn btn-secondary btn-sm" href="/create">Create post</a>
        <a class="btn btn-secondary btn-sm" href="/dashboard">Dashboard</a>`;
    }
    if (relation === 'connected') {
      return `<button type="button" class="btn btn-secondary btn-sm" data-profile-remove="${profile.id}">Remove connection</button>`;
    }
    if (relation === 'pending_out') {
      return '<button type="button" class="btn btn-secondary btn-sm" disabled>Request sent</button>';
    }
    if (relation === 'pending_in') {
      return `<button type="button" class="btn btn-primary btn-sm" data-profile-accept="${profile.id}">Accept invitation</button>
        <button type="button" class="btn btn-ghost btn-sm" data-profile-decline="${profile.id}">Decline</button>`;
    }
    return `<button type="button" class="btn btn-primary btn-sm" data-profile-connect="${profile.id}">Connect</button>
      <button type="button" class="btn btn-ghost btn-sm" data-profile-report="${profile.id}">Report</button>`;
  }

  function detailRow(icon, label, value) {
    if (!value) return '';
    return `<li class="detail-item">
      <span class="detail-icon" aria-hidden="true">${icon}</span>
      <span><small>${App.esc(label)}</small><strong>${value}</strong></span>
    </li>`;
  }

  function skillsChips(skills) {
    if (!skills) return '';
    return `<div class="skills-chips">${skills
      .split(',')
      .map((skill) => skill.trim())
      .filter(Boolean)
      .slice(0, 30)
      .map((skill) => `<span>${App.esc(skill)}</span>`)
      .join('')}</div>`;
  }

  function profileCompletion(profile) {
    const fields = [profile.name, profile.headline, profile.bio, profile.skills, profile.location, profile.profilePicture, profile.experience];
    const filled = fields.filter(Boolean).length;
    const percent = Math.round((filled / fields.length) * 100);
    return `<section class="side-card rail-card completion-card">
      <h2>Profile strength</h2>
      <div class="completion-bar" role="img" aria-label="Profile ${percent}% complete"><span class="w-${percent}"></span></div>
      <p>${percent}% complete</p>
      ${percent < 100 ? '<a class="rail-link" href="/settings">Complete your profile</a>' : '<p class="form-help">Your profile looks great.</p>'}
    </section>`;
  }

  function profileHero(profile, relation, isSelf, isOrganization) {
    return `<section class="feed-card profile-hero">
      <div class="profile-cover" aria-hidden="true"></div>
      <div class="profile-hero-body">
        ${App.avatar(profile, 'app-avatar-xl profile-avatar')}
        <div class="profile-identity">
          <h1>${App.esc(profile.name)}</h1>
          <p class="profile-headline">${App.esc(profile.headline || profile.roleLabel)}</p>
          <p class="profile-subline">${App.esc(profile.roleLabel)}${
            profile.organizationName && !isOrganization ? ` at ${App.esc(profile.organizationName)}` : ''
          }</p>
          <div class="profile-meta">
            ${profile.location ? `<span>${App.esc(profile.location)}</span>` : ''}
            ${websiteLink(profile.website)}
            ${isSelf && profile.email ? `<span>${App.esc(profile.email)}</span>` : ''}
          </div>
        </div>
        <div class="profile-hero-actions">
          ${actionButtons(profile, relation, isSelf)}
          ${isSelf ? '<a class="btn btn-ghost btn-sm" href="/dashboard">Dashboard</a>' : ''}
          ${isSelf ? '<a class="btn btn-ghost btn-sm" href="/settings">Settings</a>' : ''}
        </div>
      </div>
      <dl class="profile-stats">
        <div><dt>Connections</dt><dd data-connection-count>${profile.connectionCount || 0}</dd></div>
        <div><dt>Posts</dt><dd>${profile.postCount || 0}</dd></div>
        <div><dt>Member since</dt><dd>${App.esc(App.fullDate(profile.createdAt))}</dd></div>
      </dl>
    </section>`;
  }

  function profileDetails(profile, isOrganization) {
    const experience = profile.experience;
    const education = profile.education;
    return `<section class="feed-card profile-section">
        <h2>About</h2>
        <p class="pre-wrap">${profile.bio ? App.esc(profile.bio) : 'This member has not added a bio yet.'}</p>
      </section>
      ${
        experience
          ? `<section class="feed-card profile-section"><h2>Experience</h2><p class="pre-wrap">${App.esc(experience)}</p></section>`
          : ''
      }
      ${
        education
          ? `<section class="feed-card profile-section"><h2>Education & training</h2><p class="pre-wrap">${App.esc(education)}</p></section>`
          : ''
      }
      ${
        profile.skills
          ? `<section class="feed-card profile-section"><h2>Skills & qualifications</h2>${skillsChips(profile.skills)}</section>`
          : ''
      }
      ${
        isOrganization
          ? `<section class="feed-card profile-section"><h2>Organization details</h2>
              <ul class="detail-list">
                ${detailRow('◆', 'Organization type', App.esc(profile.roleLabel))}
                ${detailRow('◎', 'Location', profile.location ? App.esc(profile.location) : '')}
                ${detailRow('▦', 'Company size', profile.companySize ? App.esc(profile.companySize) : '')}
                ${detailRow('◷', 'Founded', profile.founded ? App.esc(profile.founded) : '')}
                ${detailRow('⌘', 'Website', profile.website ? websiteLink(profile.website) : '')}
              </ul>
            </section>`
          : ''
      }`;
  }

  function orgJobsSection(jobs, isSelf) {
    return `<section class="feed-card profile-section">
      <div class="section-head-row"><h2>Open roles</h2><a href="/jobs">All jobs</a></div>
      ${
        jobs.length
          ? `<div class="job-list">${jobs
              .map(
                (job) => `<a class="job-compact" href="/jobs/${job.id}">
                  <strong>${App.esc(job.title)}</strong>
                  <span>${App.esc(job.location)} · ${App.esc(job.employmentType)}</span>
                </a>`
              )
              .join('')}</div>`
          : `<p class="form-help">${isSelf ? 'You have no open roles. Publish one from the Jobs page.' : 'No open roles at the moment.'}</p>`
      }
      ${isSelf ? '<a class="btn btn-secondary btn-sm" href="/jobs?tab=mine">Manage job posts</a>' : ''}
    </section>`;
  }

  function bindProfileActions(profile, relation, isSelf) {
    const connect = document.querySelector('[data-profile-connect]');
    if (connect) {
      connect.addEventListener('click', async () => {
        connect.disabled = true;
        try {
          const data = await App.api(`/api/connections/${profile.id}/request`, {
            method: 'POST',
            body: {}
          });
          App.toast(data.status === 'connected' ? 'You are now connected.' : 'Connection request sent.');
          App.reloadRoute();
        } catch (error) {
          App.toast(error.message, 'error');
          connect.disabled = false;
        }
      });
    }
    const accept = document.querySelector('[data-profile-accept]');
    if (accept) {
      accept.addEventListener('click', async () => {
        accept.disabled = true;
        try {
          await App.api(`/api/connections/${profile.id}/respond`, {
            method: 'POST',
            body: { action: 'accept' }
          });
          App.toast('You are now connected.');
          App.reloadRoute();
        } catch (error) {
          App.toast(error.message, 'error');
          accept.disabled = false;
        }
      });
    }
    const decline = document.querySelector('[data-profile-decline]');
    if (decline) {
      decline.addEventListener('click', async () => {
        decline.disabled = true;
        try {
          await App.api(`/api/connections/${profile.id}/respond`, {
            method: 'POST',
            body: { action: 'decline' }
          });
          App.toast('Invitation declined.');
          App.reloadRoute();
        } catch (error) {
          App.toast(error.message, 'error');
          decline.disabled = false;
        }
      });
    }
    const remove = document.querySelector('[data-profile-remove]');
    if (remove) {
      remove.addEventListener('click', async () => {
        const ok = await App.confirm('Remove this connection?', {
          title: 'Remove connection',
          confirmLabel: 'Remove'
        });
        if (!ok) return;
        remove.disabled = true;
        try {
          await App.api(`/api/connections/${profile.id}`, { method: 'DELETE' });
          App.toast('Connection removed.');
          App.reloadRoute();
        } catch (error) {
          App.toast(error.message, 'error');
          remove.disabled = false;
        }
      });
    }
    const report = document.querySelector('[data-profile-report]');
    if (report) {
      report.addEventListener('click', () => App.openReportModal('user', profile.id));
    }
  }

  async function loadProfilePage({ id, organization = false }) {
    const self = App.state.user;
    const targetId = id || self.id;
    App.loading('Loading profile…');

    let data;
    try {
      data = await App.api(`/api/users/${targetId}`);
    } catch (error) {
      App.error(error.message, () => loadProfilePage({ id, organization }));
      return;
    }
    const profile = data.user;
    const isSelf = data.isSelf;
    const isOrganization = organization || ORG_ROLES.includes(profile.role);

    if (organization && !ORG_ROLES.includes(profile.role)) {
      window.location.replace(`/profile/${profile.id}`);
      return;
    }

    let jobs = [];
    let dashboardCounts = App.state.counts;
    if (isSelf) {
      try {
        const sidebarData = await (App.loadSidebarData ? App.loadSidebarData() : Promise.resolve(null));
        if (sidebarData && sidebarData.counts) dashboardCounts = sidebarData.counts;
      } catch {
        /* dashboard is optional */
      }
    }
    if (isOrganization) {
      try {
        const jobData = await App.api(`/api/jobs?author=${profile.id}`);
        jobs = (jobData.jobs || []).filter((job) => {
          if (job.effectiveStatus === 'active') return true;
          return isSelf || self.isAdmin;
        });
      } catch {
        jobs = [];
      }
    }

    App.render(`<div class="profile-page">
      ${profileHero(profile, data.relation, isSelf, isOrganization)}
      <div class="profile-layout">
        <div class="profile-main">
          ${profileDetails(profile, isOrganization)}
          ${window.OCRole ? window.OCRole.profilePanel(profile, { demo: false }) : ''}
          ${isOrganization ? orgJobsSection(jobs, isSelf) : ''}
          <section class="feed-card profile-posts">
            <div class="section-head-row"><h2>${isOrganization ? 'Updates' : 'Activity'}</h2>${isSelf ? '<a href="/create">New post</a>' : ''}</div>
            <div class="feed" data-feed></div>
          </section>
        </div>
        <aside class="profile-rail">
          ${isSelf ? profileCompletion(profile) : ''}
          ${
            isOrganization
              ? `<section class="side-card rail-card">
                  <h2>Organization</h2>
                  <p>${App.esc(profile.organizationName || profile.name)}</p>
                  <ul class="plain-list">
                    <li>${App.esc(profile.roleLabel)}</li>
                    ${profile.companySize ? `<li>${App.esc(profile.companySize)} employees</li>` : ''}
                    ${profile.founded ? `<li>Founded ${App.esc(profile.founded)}</li>` : ''}
                  </ul>
                </section>`
              : ''
          }
          <section class="side-card rail-card">
            <h2>Community standards</h2>
            <p>Protect patient privacy and keep conversations professional.</p>
            <a class="rail-link" href="/settings">Your settings</a>
          </section>
        </aside>
      </div>
    </div>`);
    document.title = `${profile.name} — Optical Community`;
    bindProfileActions(profile, data.relation, isSelf);
    try {
      await App.loadFeed(document.querySelector('[data-feed]'), {
        author: profile.id,
        showSample: false,
        emptyText: isOrganization ? 'No updates yet' : 'No activity yet'
      });
    } catch (error) {
      document.querySelector('[data-feed]').innerHTML = `<p class="form-help">${App.esc(error.message)}</p>`;
    }
  }

  App.pages.profile = async function profile({ params }) {
    await loadProfilePage({ id: params.id, organization: false });
  };

  App.pages.organization = async function organization({ params }) {
    const id = params.id || App.state.user.id;
    await loadProfilePage({ id, organization: true });
  };

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------

  function settingsField(name, label, value, { type = 'text', maxlength = 200, optional = false, placeholder = '', full = false } = {}) {
    return `<label class="field${full ? ' field-full' : ''}">
      <span class="field-label">${App.esc(label)}${optional ? ' <span class="field-optional">optional</span>' : ''}</span>
      <input type="${type}" name="${name}" value="${App.escAttr(value || '')}" ${maxlength ? `maxlength="${maxlength}"` : ''} ${placeholder ? `placeholder="${App.escAttr(placeholder)}"` : ''}>
    </label>`;
  }

  function settingsTextarea(name, label, value, { rows = 4, maxlength = 2000, optional = true } = {}) {
    return `<label class="field field-full">
      <span class="field-label">${App.esc(label)}${optional ? ' <span class="field-optional">optional</span>' : ''}</span>
      <textarea name="${name}" rows="${rows}" maxlength="${maxlength}">${App.esc(value || '')}</textarea>
    </label>`;
  }

  App.pages.settings = async function settings() {
    const user = App.state.user;
    const isOrg = ORG_ROLES.includes(user.role);

    App.render(`<div class="settings-layout">
      <div class="page-head">
        <h1>Settings</h1>
        <p>Manage your profile, account security and professional details.</p>
      </div>

      <div class="settings-grid">
        <section class="feed-card settings-card">
          <div class="settings-card-head">
            <h2>Profile</h2>
            <span>Visible to other members</span>
          </div>
          <form data-profile-form>
            <div class="avatar-editor">
              <span class="avatar-editor-preview" data-avatar-preview>${App.avatar(user, 'app-avatar-xl')}</span>
              <div class="avatar-editor-actions">
                <label class="btn btn-secondary btn-sm">
                  Upload photo
                  <input type="file" accept="image/jpeg,image/png,image/webp" data-avatar-input hidden>
                </label>
                <button type="button" class="btn btn-ghost btn-sm" data-avatar-remove>Remove</button>
                <p class="form-help">JPEG, PNG or WebP. Square images work best.</p>
              </div>
            </div>
            <div class="form-grid">
              ${settingsField('name', 'Full name', user.name, { maxlength: 100 })}
              ${settingsField('phone', 'Phone', user.phone, { type: 'tel', maxlength: 20, optional: true, placeholder: '+1 555 010 2000' })}
              <label class="field">
                <span class="field-label">Professional role</span>
                <select name="role">
                  ${App.ROLE_OPTIONS.map(
                    (role) =>
                      `<option value="${role}"${
                        user.role === role ? ' selected' : ''
                      }>${App.esc(App.ROLE_LABELS[role])}</option>`
                  ).join('')}
                  ${
                    App.ROLE_OPTIONS.includes(user.role)
                      ? ''
                      : `<option value="${App.escAttr(user.role)}" selected>${App.esc(user.roleLabel)}</option>`
                  }
                </select>
              </label>
              ${settingsField('location', 'Location', user.location, { maxlength: 120, optional: true, placeholder: 'City, country' })}
              ${settingsField('headline', 'Headline', user.headline, { maxlength: 120, optional: true, placeholder: 'e.g. Paediatric optometrist and clinical trainer', full: true })}
              ${settingsTextarea('bio', 'About you', user.bio, { rows: 4, maxlength: 1000 })}
              ${settingsField('skills', 'Skills & qualifications', user.skills, { maxlength: 500, optional: true, placeholder: 'Comma-separated, e.g. Fundoscopy, contact lens fitting', full: true })}
              ${settingsTextarea('experience', 'Experience', user.experience, { rows: 4, maxlength: 2000 })}
              ${settingsTextarea('education', 'Education & training', user.education, { rows: 3, maxlength: 500 })}
              ${settingsField('website', 'Website', user.website, { type: 'url', maxlength: 500, optional: true, placeholder: 'https://…', full: true })}
              ${
                isOrg
                  ? `${settingsField('organizationName', 'Organization name', user.organizationName, { maxlength: 140 })}
                     ${settingsField('companySize', 'Company size', user.companySize, { maxlength: 50, optional: true, placeholder: 'e.g. 11–50' })}
                     ${settingsField('founded', 'Founded', user.founded, { maxlength: 20, optional: true, placeholder: 'e.g. 2014' })}`
                  : ''
              }
            </div>
            <p class="form-alert form-alert-error" data-profile-error hidden></p>
            <div class="settings-actions">
              <button type="submit" class="btn btn-primary">Save profile</button>
            </div>
          </form>
        </section>

        <aside class="settings-side">
          <section class="side-card rail-card">
            <h2>Account</h2>
            <ul class="detail-list">
              ${detailRow('@', 'Email', App.esc(user.email))}
              ${detailRow('◆', 'Role', App.esc(user.roleLabel))}
              ${detailRow('◷', 'Joined', App.esc(App.fullDate(user.createdAt)))}
            </ul>
            ${user.isAdmin ? '<a class="rail-link" href="/admin">Open Admin Dashboard</a>' : ''}
          </section>

          <section class="side-card rail-card">
            <h2>Change password</h2>
            <form data-password-form>
              <label class="field"><span class="field-label">Current password</span><input type="password" name="currentPassword" autocomplete="current-password" required></label>
              <label class="field"><span class="field-label">New password</span><input type="password" name="newPassword" autocomplete="new-password" minlength="8" required></label>
              <label class="field"><span class="field-label">Confirm new password</span><input type="password" name="confirmPassword" autocomplete="new-password" minlength="8" required></label>
              <p class="form-alert form-alert-error" data-password-error hidden></p>
              <button type="submit" class="btn btn-secondary btn-sm btn-block">Update password</button>
            </form>
          </section>

          <section class="side-card rail-card">
            <h2>Sessions</h2>
            <p>Sign out of every device, including this one. You will need to sign in again.</p>
            <button type="button" class="btn btn-ghost btn-sm danger-text" data-logout-all>Log out everywhere</button>
          </section>
        </aside>
      </div>
    </div>`);
    document.title = 'Settings — Optical Community';

    setupSettingsForm(user);
  };

  function setupSettingsForm(user) {
    const form = document.querySelector('[data-profile-form]');
    const errorBox = document.querySelector('[data-profile-error]');
    const preview = document.querySelector('[data-avatar-preview]');
    const avatarInput = document.querySelector('[data-avatar-input]');
    const avatarRemove = document.querySelector('[data-avatar-remove]');
    let avatarData = '';
    let removePicture = false;

    if (avatarInput) {
      avatarInput.addEventListener('change', async () => {
        const file = avatarInput.files && avatarInput.files[0];
        if (!file) return;
        try {
          avatarData = await App.readImage(file, 512);
          removePicture = false;
          preview.innerHTML = `<span class="app-avatar app-avatar-xl"><img src="${App.escAttr(avatarData)}" alt="New profile photo preview"></span>`;
        } catch (error) {
          App.toast(error.message, 'error');
          avatarInput.value = '';
        }
      });
    }
    if (avatarRemove) {
      avatarRemove.addEventListener('click', () => {
        avatarData = '';
        removePicture = true;
        avatarInput.value = '';
        preview.innerHTML = `<span class="app-avatar app-avatar-xl">${App.esc(window.OC.initials(user.name))}</span>`;
      });
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      errorBox.hidden = true;
      const body = {};
      ['name', 'phone', 'role', 'location', 'headline', 'bio', 'skills', 'experience', 'education', 'website', 'organizationName', 'companySize', 'founded'].forEach(
        (key) => {
          const field = form.elements[key];
          if (field) body[key] = field.value;
        }
      );
      if (avatarData) body.profilePicture = avatarData;
      if (removePicture) body.removeProfilePicture = true;

      try {
        const data = await App.api('/api/profile', { method: 'PATCH', body });
        App.state.user = data.user;
        await window.OC.refreshAuthNav();
        App.toast('Your profile has been saved.');
        if (body.role && body.role !== user.role) {
          App.reloadRoute();
        }
      } catch (error) {
        const message = Object.values(error.fields || {})[0] || error.message;
        errorBox.textContent = message;
        errorBox.hidden = false;
        errorBox.scrollIntoView({ block: 'center' });
      } finally {
        submit.disabled = false;
      }
    });

    const passwordForm = document.querySelector('[data-password-form]');
    const passwordError = document.querySelector('[data-password-error]');
    passwordForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = passwordForm.querySelector('[type="submit"]');
      submit.disabled = true;
      passwordError.hidden = true;
      try {
        await App.api('/api/profile/password', {
          method: 'POST',
          body: {
            currentPassword: passwordForm.currentPassword.value,
            newPassword: passwordForm.newPassword.value,
            confirmPassword: passwordForm.confirmPassword.value
          }
        });
        passwordForm.reset();
        App.toast('Your password has been updated.');
      } catch (error) {
        passwordError.textContent = error.message;
        passwordError.hidden = false;
      } finally {
        submit.disabled = false;
      }
    });

    document.querySelector('[data-logout-all]').addEventListener('click', async () => {
      const ok = await App.confirm('Log out of every device?', {
        title: 'Log out everywhere',
        confirmLabel: 'Log out everywhere'
      });
      if (!ok) return;
      try {
        await App.api('/api/profile/logout-all', { method: 'POST', body: {} });
        window.location.assign('/login');
      } catch (error) {
        App.toast(error.message, 'error');
      }
    });
  }
})();
