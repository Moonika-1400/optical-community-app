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
        <a class="btn btn-secondary btn-sm" href="/create">Create post</a>`;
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
    const emptyBio =
      profile.canViewFull === false
        ? 'Profile details are shared with connections only.'
        : 'This member has not added a bio yet.';
    return `<section class="feed-card profile-section">
        <h2>About</h2>
        <p class="pre-wrap">${profile.bio ? App.esc(profile.bio) : emptyBio}</p>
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

    if (isSelf) {
      const [networkResult, jobsResult] = await Promise.allSettled([
        App.api('/api/network'),
        App.api('/api/jobs')
      ]);
      if (networkResult.status === 'fulfilled') {
        const counts = networkResult.value.counts || App.state.counts;
        App.state.counts = counts || App.state.counts;
      }
      if (jobsResult.status === 'fulfilled') {
        App.state.jobs = jobsResult.value.jobs || App.state.jobs || [];
      }
    }

    if (organization && !ORG_ROLES.includes(profile.role)) {
      window.location.replace(`/profile/${profile.id}`);
      return;
    }

    let jobs = [];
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
      ${
        profile.canViewFull === false
          ? `<section class="feed-card profile-section" data-private-notice aria-labelledby="privateAccountNoticeTitle">
              <h2 id="privateAccountNoticeTitle">Private account</h2>
              <p>This member keeps their full profile private. Connect with them to see more details.</p>
            </section>`
          : ''
      }
      <div class="profile-layout">
        <div class="profile-main">
          ${isSelf && window.OCRole ? window.OCRole.dashboard(profile, { demo: false }) : ''}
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
            <p>Members agree to protect patient privacy and keep conversations professional.</p>
            <a class="rail-link" href="/settings">Your settings</a>
          </section>
        </aside>
      </div>
    </div>`);
    document.title = `${profile.name} — Optical Community`;
    bindProfileActions(profile, data.relation, isSelf);
    const feedEmptyText =
      profile.canViewFull === false
        ? (isOrganization ? 'Updates are shared with connections only.' : 'Activity is shared with connections only.')
        : (isOrganization ? 'No updates yet' : 'No activity yet');
    try {
      await App.loadFeed(document.querySelector('[data-feed]'), {
        author: profile.id,
        showSample: false,
        emptyText: feedEmptyText,
        emptyHelp: profile.canViewFull === false ? '' : undefined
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

  function settingsSelect(name, label, items, current, { placeholder = '', required = false } = {}) {
    return `<label class="field">
      <span class="field-label">${App.esc(label)}</span>
      <select name="${name}"${required ? ' required' : ''}>
        ${placeholder ? `<option value="">${App.esc(placeholder)}</option>` : ''}
        ${items
          .map(
            (item) =>
              `<option value="${App.escAttr(item.value)}"${item.value === current ? ' selected' : ''}>${App.esc(item.label)}</option>`
          )
          .join('')}
      </select>
    </label>`;
  }

  function stateField(name, label, value, attributes = '') {
    return `<label class="field"${attributes}>
      <span class="field-label">${App.esc(label)}</span>
      <input type="text" name="${name}" list="professionalStates" maxlength="80" value="${App.escAttr(value || '')}">
    </label>`;
  }

  // Edits the EyeConnect professional fields collected by the registration
  // wizard. The save goes through the same validation and encryption rules.
  function professionalCard(user, options) {
    if (!options) {
      return `<section class="feed-card settings-card settings-card-wide">
        <div class="settings-card-head"><h2>Professional profile</h2></div>
        <p class="form-help">The professional options could not load. Reload the page to edit them.</p>
      </section>`;
    }

    const pro = user.professional || {};
    return `<section class="feed-card settings-card settings-card-wide">
      <div class="settings-card-head">
        <h2>Professional profile</h2>
        <span>Shown in the directory</span>
      </div>
      <p class="form-help settings-note">Change your profession, qualification or workplace at any time. Your phone number and free-text answers stay encrypted.</p>
      <form data-professional-form>
        <div class="form-grid">
          ${settingsSelect(
            'profession',
            'Profession',
            options.professions.map((item) => ({ value: item.id, label: item.label })),
            pro.profession,
            { placeholder: 'Select your profession', required: true }
          )}
          <label class="field" data-profession-other hidden>
            <span class="field-label">Please specify your profession</span>
            <input type="text" name="professionOther" maxlength="120" value="${App.escAttr(pro.professionOther || '')}">
          </label>
          <div class="field field-full" data-qualification-field hidden>
            <span class="field-label">Qualification / subcategory</span>
            <p class="form-help" data-qualification-hint></p>
            <div class="settings-choices" data-qualification-choices></div>
          </div>
          <label class="field" data-qualification-other hidden>
            <span class="field-label">Please specify your qualification</span>
            <input type="text" name="qualificationOther" maxlength="120" value="${App.escAttr(pro.qualificationOther || '')}">
          </label>
          ${settingsSelect(
            'workplaceType',
            'Where are you currently working?',
            options.workplaceTypes.map((item) => ({ value: item.id, label: item.label })),
            pro.workplaceType,
            { placeholder: 'Select a workplace type', required: true }
          )}
          <label class="field" data-workplace-other hidden>
            <span class="field-label">Please specify your workplace type</span>
            <input type="text" name="workplaceOther" maxlength="120" value="${App.escAttr(pro.workplaceOther || '')}">
          </label>
          <label class="field field-full" data-work-organization hidden>
            <span class="field-label">Organization / hospital / shop name</span>
            <input type="text" name="organizationName" maxlength="140" value="${App.escAttr(pro.organizationName || '')}">
          </label>
          ${stateField('workState', 'Work state', pro.workState, ' data-work-location hidden')}
          <label class="field" data-work-location hidden>
            <span class="field-label">Work district</span>
            <input type="text" name="workDistrict" maxlength="80" value="${App.escAttr(pro.workDistrict || '')}">
          </label>
          <label class="field" data-work-location hidden>
            <span class="field-label">Work city or town</span>
            <input type="text" name="workCity" maxlength="80" value="${App.escAttr(pro.workCity || '')}">
          </label>
          <label class="field field-full" data-study hidden>
            <span class="field-label">College / institution name</span>
            <input type="text" name="studyCollege" maxlength="140" value="${App.escAttr(pro.studyCollege || '')}">
          </label>
          ${stateField('studyState', 'Study state', pro.studyState, ' data-study hidden')}
          <label class="field" data-study hidden>
            <span class="field-label">Study district</span>
            <input type="text" name="studyDistrict" maxlength="80" value="${App.escAttr(pro.studyDistrict || '')}">
          </label>
          <label class="field" data-study hidden>
            <span class="field-label">Study city or town</span>
            <input type="text" name="studyCity" maxlength="80" value="${App.escAttr(pro.studyCity || '')}">
          </label>
          <div class="field field-full"><span class="field-label">Current location</span></div>
          ${stateField('state', 'Current state', pro.state)}
          <label class="field">
            <span class="field-label">Current district</span>
            <input type="text" name="district" maxlength="80" value="${App.escAttr(pro.district || '')}">
          </label>
          <label class="field">
            <span class="field-label">Current city or town</span>
            <input type="text" name="city" maxlength="80" value="${App.escAttr(pro.city || '')}">
          </label>
          ${settingsSelect(
            'experienceLevel',
            'Experience',
            options.experienceLevels.map((label) => ({ value: label, label })),
            pro.experienceLevel,
            { placeholder: 'Select experience' }
          )}
          ${settingsTextarea('about', 'About your professional work', pro.about, { rows: 3, maxlength: 1000 })}
        </div>
        <p class="form-alert form-alert-error" data-professional-error hidden></p>
        <div class="settings-actions">
          <button type="submit" class="btn btn-primary">Save professional details</button>
        </div>
      </form>
      <datalist id="professionalStates">
        ${options.states.map((state) => `<option value="${App.escAttr(state)}"></option>`).join('')}
      </datalist>
    </section>`;
  }

  App.pages.settings = async function settings() {
    const user = App.state.user;
    const isOrg = ORG_ROLES.includes(user.role);
    let professionalOptions = null;
    try {
      professionalOptions = await App.api('/api/registration/options');
    } catch {
      professionalOptions = null;
    }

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
              ${settingsField('headline', 'Headline', user.headline, { maxlength: 120, optional: true, placeholder: 'e.g. Paediatric optometrist and clinical trainer', full: true })}
              ${settingsField('skills', 'Skills & qualifications', user.skills, { maxlength: 500, optional: true, placeholder: 'Comma-separated, e.g. Fundoscopy, contact lens fitting', full: true })}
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
            <label class="field" style="margin-top:8px"><span class="field-label">Account privacy</span>
              <select data-privacy-select>
                <option value="0" ${!user.isPrivate ? 'selected' : ''}>Public</option>
                <option value="1" ${user.isPrivate ? 'selected' : ''}>Private</option>
              </select>
            </label>
            <p class="form-help">Private accounts show full details only to connections.</p>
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

        ${professionalCard(user, professionalOptions)}
      </div>
    </div>`);
    document.title = 'Settings — Optical Community';

    setupSettingsForm(user);
    if (professionalOptions) setupProfessionalForm(user, professionalOptions);
  };

  function setupProfessionalForm(user, options) {
    const form = document.querySelector('[data-professional-form]');
    if (!form) return;

    const pro = user.professional || {};
    const errorBox = form.querySelector('[data-professional-error]');
    const professionSelect = form.elements.profession;
    const workplaceSelect = form.elements.workplaceType;
    const professionOther = form.querySelector('[data-profession-other]');
    const qualificationField = form.querySelector('[data-qualification-field]');
    const qualificationList = form.querySelector('[data-qualification-choices]');
    const qualificationHint = form.querySelector('[data-qualification-hint]');
    const qualificationOther = form.querySelector('[data-qualification-other]');
    const workplaceOther = form.querySelector('[data-workplace-other]');
    const organization = form.querySelector('[data-work-organization]');
    const workLocations = Array.from(form.querySelectorAll('[data-work-location]'));
    const studyFields = Array.from(form.querySelectorAll('[data-study]'));
    const savedQualifications = new Set(pro.qualifications || []);

    function valueOf(name) {
      const field = form.elements[name];
      return field && typeof field.value === 'string' ? field.value.trim() : '';
    }

    function selectedProfession() {
      return options.professions.find((item) => item.id === professionSelect.value) || null;
    }

    function checkedQualifications() {
      return Array.from(qualificationList.querySelectorAll('input:checked')).map(
        (input) => input.value
      );
    }

    function updateQualificationOther() {
      const isOther = checkedQualifications().includes('Other');
      qualificationOther.hidden = !isOther;
      if (!isOther) {
        const input = form.elements.qualificationOther;
        if (input) input.value = '';
      }
    }

    function renderQualifications(keepSaved) {
      const profession = selectedProfession();
      const items = profession ? profession.qualifications : [];
      if (items.length === 0) {
        qualificationField.hidden = true;
        qualificationList.innerHTML = '';
        qualificationOther.hidden = true;
        return;
      }
      qualificationField.hidden = false;
      qualificationHint.textContent = profession.multi
        ? 'Choose one or more business types.'
        : 'Choose the qualification that matches your profession.';
      const type = profession.multi ? 'checkbox' : 'radio';
      qualificationList.innerHTML = items
        .map(
          (label) => `<label class="settings-choice">
            <input type="${type}" name="qualifications" value="${App.escAttr(label)}"${
              keepSaved && savedQualifications.has(label) ? ' checked' : ''
            }>
            <span>${App.esc(label)}</span>
          </label>`
        )
        .join('');
      updateQualificationOther();
    }

    function updateVisibility() {
      const profession = selectedProfession();
      professionOther.hidden = !(profession && profession.manual);

      const workplace = workplaceSelect.value;
      workplaceOther.hidden = workplace !== 'other';
      organization.hidden = !workplace || ['not_working', 'student', 'self_employed', 'other'].includes(workplace);
      const showLocation = Boolean(workplace) && workplace !== 'not_working';
      workLocations.forEach((field) => {
        field.hidden = !showLocation;
      });
      const isStudent = workplace === 'student';
      studyFields.forEach((field) => {
        field.hidden = !isStudent;
      });
    }

    function buildBody() {
      const workVisible = workLocations.some((field) => !field.hidden);
      const studyVisible = studyFields.some((field) => !field.hidden);
      return {
        profession: valueOf('profession'),
        professionOther: professionOther.hidden ? '' : valueOf('professionOther'),
        qualifications: checkedQualifications(),
        qualificationOther: qualificationOther.hidden ? '' : valueOf('qualificationOther'),
        workplaceType: valueOf('workplaceType'),
        workplaceOther: workplaceOther.hidden ? '' : valueOf('workplaceOther'),
        organizationName: organization.hidden ? '' : valueOf('organizationName'),
        workState: workVisible ? valueOf('workState') : '',
        workDistrict: workVisible ? valueOf('workDistrict') : '',
        workCity: workVisible ? valueOf('workCity') : '',
        studyCollege: studyVisible ? valueOf('studyCollege') : '',
        studyState: studyVisible ? valueOf('studyState') : '',
        studyDistrict: studyVisible ? valueOf('studyDistrict') : '',
        studyCity: studyVisible ? valueOf('studyCity') : '',
        state: valueOf('state'),
        district: valueOf('district'),
        city: valueOf('city'),
        experienceLevel: valueOf('experienceLevel'),
        about: valueOf('about')
      };
    }

    professionSelect.addEventListener('change', () => {
      renderQualifications(false);
      updateVisibility();
    });
    workplaceSelect.addEventListener('change', updateVisibility);
    qualificationList.addEventListener('change', (event) => {
      if (event.target.name === 'qualifications') updateQualificationOther();
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      errorBox.hidden = true;
      try {
        const data = await App.api('/api/profile', { method: 'PATCH', body: buildBody() });
        App.state.user = data.user;
        await window.OC.refreshAuthNav();
        App.toast('Your professional details have been saved.');
        if (data.user.professional) {
          savedQualifications.clear();
          data.user.professional.qualifications.forEach((item) => savedQualifications.add(item));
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

    renderQualifications(true);
    updateVisibility();
  }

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
      ['name', 'phone', 'role', 'headline', 'skills', 'education', 'website', 'organizationName', 'companySize', 'founded'].forEach(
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

    const privacySelect = document.querySelector('[data-privacy-select]');
    if (privacySelect) {
      privacySelect.addEventListener('change', async () => {
        try {
          await App.api('/api/profile/privacy', {
            method: 'PATCH',
            body: { isPrivate: privacySelect.value === '1' }
          });
          App.toast('Privacy updated.');
        } catch (error) {
          App.toast(error.message || 'Could not update privacy.');
        }
      });
    }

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
