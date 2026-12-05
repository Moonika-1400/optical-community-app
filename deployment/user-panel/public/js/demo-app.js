'use strict';

/* Optical Community — Demo Mode screens.
 *
 * A hash-routed preview of the community for each of the eight roles. It uses
 * the real design system, the real post card component and the in-memory
 * sample backend from demo-api.js. Nothing here talks to the server.
 */

(function () {
  const App = window.OCApp;
  const Mock = window.OCMock;
  const Demo = window.OCDemo;
  if (!App || !Mock || !Demo) return;

  const EMPLOYER_ROLES = ['shop_owner', 'company', 'recruiter'];

  function esc(value) {
    return App.esc(value);
  }

  // -------------------------------------------------------------------------
  // Shared layout
  // -------------------------------------------------------------------------

  function roleSidebar(user) {
    const meta = window.OCRole.meta(user.role);
    return `<aside class="app-sidebar">
      <section class="side-card profile-mini">
        <div class="profile-mini-cover"></div>
        <a class="profile-mini-body" href="#/profile">
          ${App.avatar(user, 'app-avatar-lg')}
          <strong>${esc(user.name)}</strong>
          <span class="profile-mini-role">${esc(meta.label)}</span>
          ${user.headline ? `<span class="profile-mini-headline">${esc(user.headline)}</span>` : ''}
          ${user.location ? `<span class="profile-mini-location">${esc(user.location)}</span>` : ''}
        </a>
        <div class="side-link side-link-static">Sample demo account</div>
      </section>

      <nav class="side-card side-nav" aria-label="Demo shortcuts">
        <a href="#/home">Home</a>
        <a href="#/network">My network</a>
        <a href="#/jobs">Jobs</a>
        <a href="#/learning">Learning</a>
        <a href="#/live">Live classes</a>
        <a href="#/messages">Messages</a>
        <a href="#/applications">My applications</a>
        <a href="#/profile">Profile</a>
      </nav>

      <section class="side-card rail-card">
        <h2>About this demo</h2>
        <p>Sample content only. The real app is unchanged and no database records are created here.</p>
      </section>
    </aside>`;
  }

  function shell(user, main) {
    return `<div class="app-layout">
      ${roleSidebar(user)}
      <div class="app-feed">${main}</div>
    </div>`;
  }

  function pageHead(title, subtitle, actions) {
    return `<div class="demo-page-head">
      <div><h1>${esc(title)}</h1>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>
      ${actions ? `<div class="demo-page-actions">${actions}</div>` : ''}
    </div>`;
  }

  function sampleChip() {
    return '<span class="demo-chip">Sample</span>';
  }

  function personIdForName(name) {
    const person = window.OCMock.people.find((item) => item.name === name);
    return person ? person.id : '';
  }

  // Renders a sample chat attachment: an image thumbnail or a file card.
  function attachmentMarkup(attachment) {
    if (!attachment) return '';
    if (attachment.kind === 'image') {
      return `<img class="demo-attachment-image" src="${esc(attachment.url)}" alt="${esc(
        attachment.alt || 'Sample photo attachment'
      )}" loading="lazy"><span class="demo-note is-tight">Sample photo</span>`;
    }
    return `<span class="demo-file">
      <span class="demo-file-icon" aria-hidden="true">${attachment.kind === 'video' ? '🎥' : '📄'}</span>
      <span class="demo-file-copy">
        <strong>${esc(attachment.name)}</strong>
        <small>${esc(attachment.size || '')}${attachment.duration ? ` · ${esc(attachment.duration)}` : ''} · sample file</small>
      </span>
    </span>`;
  }

  // -------------------------------------------------------------------------
  // Home
  // -------------------------------------------------------------------------

  async function renderHome() {
    const user = App.state.user;
    App.loading('Preparing the demo…');
    const [feed, network] = await Promise.all([
      App.api('/api/posts?limit=20'),
      App.api('/api/network')
    ]);
    App.state.counts = network.counts || App.state.counts;
    const posts = feed.posts || [];

    const roleConfig = window.OCRole ? window.OCRole.config(user.role) : null;
    const demoActions = (roleConfig && Array.isArray(roleConfig.actions) && roleConfig.actions.length)
      ? roleConfig.actions
      : [
          { label: 'My Network', hint: 'Connect with peers', href: '/network' },
          { label: 'Jobs', hint: 'Open roles', href: '/jobs' },
          { label: 'Messages', hint: 'Chat', href: '/messages' },
          { label: 'Notifications', hint: 'Alerts', href: '/notifications' }
        ];
    const connectedIds = new Set((network.people || []).filter((p) => p.connectionStatus === 'connected').map((p) => p.id));
    const companyRoles = ['company', 'shop_owner', 'trainer', 'recruiter'];
    const filteredPosts = posts.filter((post) => {
      const role = post.author && post.author.role;
      return companyRoles.includes(role) || connectedIds.has(post.userId);
    });

    App.render(
      shell(
        user,
        `<section class="feed-card feed-section">
          <div class="section-head-row"><h2>Role</h2></div>
          <p class="profile-mini-role" style="font-size:1rem;font-weight:600;">${App.esc(window.OCRole && window.OCRole.label ? window.OCRole.label(user.role) : (user.roleLabel || App.roleLabel(user.role)))}</p>
        </section>
        <section class="feed-card feed-section">
          <div class="section-head-row"><h2>Actions</h2></div>
          <ul class="role-actions">
            ${demoActions.map((a) => `<li><a href="${App.escAttr(a.href)}"><strong>${App.esc(a.label)}</strong><span>${App.esc(a.hint || '')}</span></a></li>`).join('')}
          </ul>
        </section>
        <section class="feed-card composer">
          <form class="composer-form" data-demo-post-form>
            <div class="composer-top">
              ${App.avatar(user, 'app-avatar-md')}
              <strong>Share something with the sample community</strong>
            </div>
            <label class="sr-only" for="demoPostText">Write a post</label>
            <textarea id="demoPostText" name="content" rows="3" maxlength="3000" placeholder="Write a post…"></textarea>
            <div class="demo-attach-preview" data-demo-photo-preview hidden>
              <img src="/assets/demo/screening.jpg" alt="Sample photo ready to attach to the demo post">
              <button type="button" class="btn btn-secondary btn-sm" data-demo-remove-photo>Remove photo</button>
            </div>
            <div class="composer-foot">
              <div class="demo-row-actions">
                <button type="button" class="btn btn-ghost btn-sm" data-demo-add-photo aria-pressed="false">📷 Add sample photo</button>
              </div>
              <span class="demo-note is-tight">Simulated post — added to this browser session only; nothing is saved.</span>
              <button type="submit" class="btn btn-primary btn-sm">Add demo post</button>
            </div>
          </form>
        </section>
        <div class="feed" data-demo-feed>
          ${(filteredPosts.length ? filteredPosts : posts).map((post) => App.postCard(post)).join('')}
        </div>`
      )
    );
    document.title = 'Demo home — Optical Community';


    const form = document.querySelector('[data-demo-post-form]');
    if (form) {
      const textarea = form.querySelector('textarea');
      const photoButton = form.querySelector('[data-demo-add-photo]');
      const photoPreview = form.querySelector('[data-demo-photo-preview]');
      const removePhoto = form.querySelector('[data-demo-remove-photo]');
      let photoAttached = false;
      const setPhoto = (next) => {
        photoAttached = next;
        photoPreview.hidden = !next;
        photoButton.setAttribute('aria-pressed', next ? 'true' : 'false');
        photoButton.textContent = next ? '📷 Sample photo attached' : '📷 Add sample photo';
      };
      photoButton.addEventListener('click', () => setPhoto(!photoAttached));
      removePhoto.addEventListener('click', () => setPhoto(false));
      textarea.addEventListener('input', () => {
        textarea.style.height = 'auto';
        textarea.style.height = `${Math.min(textarea.scrollHeight, 240)}px`;
      });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const content = textarea.value.trim();
        if (!content && !photoAttached) {
          App.toast('Write something or attach the sample photo.', 'error');
          return;
        }
        const button = form.querySelector('[type="submit"]');
        button.disabled = true;
        try {
          const data = await App.api('/api/posts', {
            method: 'POST',
            body: {
              content,
              imagePath: photoAttached ? '/assets/demo/screening.jpg' : ''
            }
          });
          const feedNode = document.querySelector('[data-demo-feed]');
          if (feedNode) feedNode.insertAdjacentHTML('afterbegin', App.postCard(data.post));
          form.reset();
          setPhoto(false);
          textarea.style.height = '';
        } catch (error) {
          App.toast(error.message, 'error');
        } finally {
          button.disabled = false;
        }
      });
    }
  }

  // -------------------------------------------------------------------------
  // Network
  // -------------------------------------------------------------------------

  async function renderNetwork(query) {
    const user = App.state.user;
    const search = query.get('search') || '';
    App.loading('Loading sample members…');
    const data = await App.api(`/api/network?search=${encodeURIComponent(search)}`);
    const people = data.people || [];

    function actionFor(person) {
      if (person.connectionStatus === 'connected') {
        return `<a class="btn btn-secondary btn-sm" href="#/profile/${person.id}">View profile</a>
          <button type="button" class="btn btn-ghost btn-sm" data-demo-disconnect="${person.id}">Remove</button>`;
      }
      if (person.connectionStatus === 'incoming') {
        return `<button type="button" class="btn btn-primary btn-sm" data-demo-accept="${person.id}">Accept</button>
          <button type="button" class="btn btn-ghost btn-sm" data-demo-decline="${person.id}">Decline</button>`;
      }
      if (person.connectionStatus === 'outgoing') {
        return '<button type="button" class="btn btn-secondary btn-sm" disabled>Request sent</button>';
      }
      return `<button type="button" class="btn btn-primary btn-sm" data-demo-connect="${person.id}">Connect</button>`;
    }

    App.render(
      shell(
        user,
        `${pageHead('My Network', 'Sample members from the demo community.', sampleChip())}
        <form class="demo-toolbar" data-demo-search>
          <input type="search" name="search" value="${esc(search)}" placeholder="Search sample people, roles or locations" aria-label="Search sample members">
          <button type="submit" class="btn btn-secondary btn-sm">Search</button>
        </form>
        ${
          people.length
            ? `<div class="demo-grid-2">${people
                .map(
                  (person) => `<article class="demo-card">
                    <div class="demo-card-head">
                      <a href="#/profile/${person.id}">${App.avatar(person, 'app-avatar-md')}</a>
                      <div>
                        <h3><a href="#/profile/${person.id}">${esc(person.name)}</a></h3>
                        <small>${esc(person.roleLabel)}${person.location ? ` · ${esc(person.location)}` : ''}</small>
                      </div>
                      ${sampleChip()}
                    </div>
                    <p class="demo-note is-lead">${esc(person.headline)}</p>
                    <div class="demo-row">
                      <span class="role-tag">${esc(
                        person.connectionStatus === 'connected'
                          ? 'Connected'
                          : person.connectionStatus === 'incoming'
                            ? 'Invitation'
                            : person.connectionStatus === 'outgoing'
                              ? 'Pending'
                              : 'Not connected'
                      )}</span>
                      <div class="demo-row-actions">${actionFor(person)}</div>
                    </div>
                  </article>`
                )
                .join('')}</div>`
            : App.empty({ icon: '👥', title: 'No sample members match', text: 'Try a different search term.' })
        }`
      )
    );
    document.title = 'Demo network — Optical Community';

    const form = document.querySelector('[data-demo-search]');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = form.querySelector('input').value.trim();
      window.location.hash = value ? `#/network?search=${encodeURIComponent(value)}` : '#/network';
    });

    bindConnectionActions();
  }

  function bindConnectionActions() {
    document.querySelectorAll('[data-demo-connect]').forEach((button) => {
      button.addEventListener('click', async () => {
        button.disabled = true;
        await App.api(`/api/connections/${button.dataset.demoConnect}/request`, {
          method: 'POST',
          body: {}
        });
        button.textContent = 'Request sent';
        button.classList.remove('btn-primary');
        button.classList.add('btn-secondary');
      });
    });
    document.querySelectorAll('[data-demo-accept], [data-demo-decline]').forEach((button) => {
      button.addEventListener('click', async () => {
        const id = button.dataset.demoAccept || button.dataset.demoDecline;
        const action = button.dataset.demoAccept ? 'accept' : 'decline';
        await App.api(`/api/connections/${id}/respond`, { method: 'POST', body: { action } });
        if (App.reloadRoute) App.reloadRoute();
      });
    });
    document.querySelectorAll('[data-demo-disconnect]').forEach((button) => {
      button.addEventListener('click', async () => {
        await App.api(`/api/connections/${button.dataset.demoDisconnect}`, { method: 'DELETE' });
        if (App.reloadRoute) App.reloadRoute();
      });
    });
  }

  // -------------------------------------------------------------------------
  // Jobs
  // -------------------------------------------------------------------------

  function jobCard(job) {
    const closed = (job.effectiveStatus || job.status) !== 'active';
    return `<article class="demo-card">
      <div class="demo-card-head">
        ${App.avatar(job.author, 'app-avatar-md')}
        <div>
          <h3><a href="#/jobs/${job.id}">${esc(job.title)}</a></h3>
          <small>${esc(job.companyName)} · ${esc(job.location)}</small>
        </div>
        ${closed ? '<span class="role-tag">Closed</span>' : sampleChip()}
      </div>
      <div class="demo-meta">
        <span>${esc(job.employmentType)}</span>
        <span>${esc(job.category)}</span>
        ${job.salary ? `<span>${esc(job.salary)}</span>` : ''}
      </div>
      <p class="demo-note is-lead">${esc((job.description || '').slice(0, 170))}${
        (job.description || '').length > 170 ? '…' : ''
      }</p>
      <div class="demo-row">
        <a class="btn btn-secondary btn-sm" href="#/jobs/${job.id}">View role</a>
        <div class="demo-row-actions">
          ${
            EMPLOYER_ROLES.includes(App.state.user.role)
              ? `<a class="btn btn-ghost btn-sm" href="#/jobs/${job.id}">Manage applicants</a>`
              : ''
          }
        </div>
      </div>
    </article>`;
  }

  async function renderJobs(query) {
    const user = App.state.user;
    const search = query.get('search') || '';
    const category = query.get('category') || '';
    App.loading('Loading sample jobs…');
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (category) params.set('category', category);
    const data = await App.api(`/api/jobs?${params}`);
    const jobs = data.jobs || [];

    App.render(
      shell(
        user,
        `${pageHead(
          'Jobs',
          'Sample roles from the demo recruitment module.',
          EMPLOYER_ROLES.includes(user.role)
            ? '<button type="button" class="btn btn-primary btn-sm" data-demo-new-job>Post a sample role</button>'
            : sampleChip()
        )}
        <form class="demo-toolbar" data-demo-job-filter>
          <input type="search" name="search" value="${esc(search)}" placeholder="Search sample roles" aria-label="Search sample jobs">
          <select name="category" aria-label="Filter by category">
            <option value="">All categories</option>
            ${App.JOB_CATEGORIES.map(
              (item) =>
                `<option value="${esc(item)}"${item === category ? ' selected' : ''}>${esc(item)}</option>`
            ).join('')}
          </select>
          <button type="submit" class="btn btn-secondary btn-sm">Filter</button>
        </form>
        ${
          jobs.length
            ? `<div class="demo-stack">${jobs.map(jobCard).join('')}</div>`
            : App.empty({ icon: '💼', title: 'No sample roles match', text: 'Try a different search or category.' })
        }`
      )
    );
    document.title = 'Demo jobs — Optical Community';

    const form = document.querySelector('[data-demo-job-filter]');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const paramsNext = new URLSearchParams();
      const term = form.querySelector('input').value.trim();
      const chosen = form.querySelector('select').value;
      if (term) paramsNext.set('search', term);
      if (chosen) paramsNext.set('category', chosen);
      window.location.hash = paramsNext.toString() ? `#/jobs?${paramsNext}` : '#/jobs';
    });

    const newJob = document.querySelector('[data-demo-new-job]');
    if (newJob) {
      newJob.addEventListener('click', () => {
        const dialog = App.modal(`
          <div class="oc-modal-head">
            <h2>Post a sample role</h2>
            <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
          </div>
          <p class="oc-modal-text">This is a demo form. The role is added to this browser session only.</p>
          <form data-demo-job-form>
            <label class="field"><span class="field-label">Job title</span><input name="title" required maxlength="120"></label>
            <label class="field"><span class="field-label">Location</span><input name="location" required maxlength="120"></label>
            <label class="field"><span class="field-label">Description</span><textarea name="description" rows="4" maxlength="2000"></textarea></label>
            <div class="oc-modal-actions">
              <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
              <button type="submit" class="btn btn-primary">Add sample role</button>
            </div>
          </form>`);
        dialog.querySelector('[data-demo-job-form]').addEventListener('submit', async (event) => {
          event.preventDefault();
          const formEl = event.target;
          const fields = formEl.elements;
          await App.api('/api/jobs', {
            method: 'POST',
            body: {
              title: fields.title.value,
              location: fields.location.value,
              description: fields.description.value
            }
          });
          App.closeModal();
          if (App.reloadRoute) App.reloadRoute();
        });
      });
    }
  }

  async function renderJob(id) {
    const user = App.state.user;
    App.loading('Loading sample role…');
    const data = await App.api(`/api/jobs/${id}`);
    const job = data.job;
    if (!job) {
      App.render(shell(user, App.empty({ icon: '💼', title: 'Sample role not found', text: 'It may have been removed from this demo session.', action: '<a class="btn btn-secondary" href="#/jobs">Back to jobs</a>' })));
      return;
    }

    const isEmployer = EMPLOYER_ROLES.includes(user.role);
    let applicants = [];
    if (isEmployer) {
      const list = await App.api(`/api/jobs/${id}/applications`);
      applicants = list.applications || [];
    }

    App.render(
      shell(
        user,
        `<a class="back-link" href="#/jobs">← Back to sample jobs</a>
        <section class="demo-card">
          <div class="demo-card-head">
            ${App.avatar(job.author, 'app-avatar-lg')}
            <div>
              <h1 class="demo-h1">${esc(job.title)}</h1>
              <small>${esc(job.companyName)} · ${esc(job.location)}</small>
            </div>
            ${sampleChip()}
          </div>
          <div class="demo-meta">
            <span>${esc(job.employmentType)}</span>
            <span>${esc(job.category)}</span>
            ${job.salary ? `<span>${esc(job.salary)}</span>` : ''}
            ${job.deadline ? `<span>Closes ${esc(App.fullDate(job.deadline))}</span>` : ''}
          </div>
          <div class="demo-prose"><p>${esc(job.description)}</p></div>
          <h3 class="demo-h3">Responsibilities</h3>
          <ul class="demo-prose">${(job.responsibilities || []).map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
          <h3 class="demo-h3">Requirements</h3>
          <ul class="demo-prose">${(job.requirements || []).map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
          <h3 class="demo-h3">Benefits</h3>
          <ul class="demo-prose">${(job.benefits || []).map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
          <div class="demo-row demo-mt-lg">
            ${
              isEmployer
                ? '<span class="demo-note is-tight">You are previewing an employer account, so application actions are hidden.</span>'
                : `<button type="button" class="btn btn-primary" data-demo-apply="${job.id}">Apply (simulated)</button>
                   <span class="demo-note is-tight">No application is sent or saved.</span>`
            }
          </div>
        </section>
        ${
          isEmployer
            ? `<section class="demo-card">
                <div class="demo-card-head"><div><h2>Applicants</h2><small>Sample candidates for this role</small></div>${sampleChip()}</div>
                ${
                  applicants.length
                    ? `<ul class="demo-list">${applicants
                        .map(
                          (applicant) => `<li>
                            <div class="demo-row">
                              <div>
                                <strong>${esc(applicant.name)}</strong>
                                <small>${esc(applicant.roleLabel)} · ${esc(applicant.headline)}</small>
                              </div>
                              <div class="demo-row-actions">
                                <span class="role-tag">${esc(applicant.status)}</span>
                                ${
                                  personIdForName(applicant.name)
                                    ? `<a class="btn btn-ghost btn-sm" href="#/profile/${personIdForName(applicant.name)}">View profile</a>`
                                    : ''
                                }
                                <button type="button" class="btn btn-ghost btn-sm" data-demo-shortlist="${applicant.id}">Shortlist</button>
                              </div>
                            </div>
                          </li>`
                        )
                        .join('')}</ul>`
                    : '<p class="demo-note">No sample applicants for this role.</p>'
                }
              </section>`
            : ''
        }`
      )
    );
    document.title = `Demo job — ${job.title}`;

    const apply = document.querySelector('[data-demo-apply]');
    if (apply) {
      apply.addEventListener('click', async () => {
        apply.disabled = true;
        await App.api(`/api/jobs/${job.id}/apply`, { method: 'POST', body: {} });
        apply.textContent = 'Application simulated';
        apply.classList.remove('btn-primary');
        apply.classList.add('btn-secondary');
      });
    }

    document.querySelectorAll('[data-demo-shortlist]').forEach((button) => {
      button.addEventListener('click', async () => {
        await App.api(`/api/applications/${button.dataset.demoShortlist}`, {
          method: 'PATCH',
          body: { status: 'shortlisted' }
        });
        if (App.reloadRoute) App.reloadRoute();
      });
    });
  }

  // -------------------------------------------------------------------------
  // Learning
  // -------------------------------------------------------------------------

  function courseCard(course) {
    return `<article class="demo-card">
      <div class="demo-card-head">
        <div>
          <h3><a href="#/learning/${course.id}">${esc(course.title)}</a></h3>
          <small>${esc(course.category)} · ${esc(course.level)}</small>
        </div>
        ${course.enrolled ? '<span class="role-tag">Enrolled</span>' : sampleChip()}
      </div>
      <p class="demo-note is-summary">${esc(course.summary)}</p>
      <div class="demo-meta">
        <span>${course.price ? `$${esc(course.price)}` : 'Free'}</span>
        <span>${course.lessonCount} lessons</span>
        <span>${course.enrollmentCount} learners</span>
        <span>${esc(course.instructor.name)}</span>
      </div>
      ${
        course.enrolled
          ? `<progress class="demo-progress" value="${course.progress}" max="100">${course.progress}%</progress>
             <small class="demo-note">${course.completedLessons} of ${course.lessonCount} lessons · ${course.progress}%</small>`
          : ''
      }
      <div class="demo-row demo-mt-sm">
        <a class="btn btn-secondary btn-sm" href="#/learning/${course.id}">Open course</a>
      </div>
    </article>`;
  }

  function certificateCard(cert) {
    return `<article class="demo-certificate">
      <span class="demo-cert-seal" aria-hidden="true">OC</span>
      <div class="demo-cert-body">
        <span class="demo-chip">Sample certificate</span>
        <h2>Certificate of completion</h2>
        <p class="demo-cert-course">${esc(cert.courseTitle)}</p>
        <p class="demo-note">Awarded to ${esc(cert.recipient)} · ${esc(
          App.fullDate(cert.issuedAt)
        )} · ${esc(cert.hours || '')} of study · issued by ${esc(cert.instructor)}</p>
        <p class="demo-note is-tight">Verification code ${esc(cert.code)}</p>
        <div class="demo-row-actions demo-mt-sm">
          <button type="button" class="btn btn-secondary btn-sm" data-demo-cert-download="${esc(
            cert.code
          )}">Download (simulated)</button>
          <a class="btn btn-ghost btn-sm" href="#/learning">View course</a>
        </div>
      </div>
    </article>`;
  }

  function programCard(program) {
    return `<li>
      <div class="demo-row">
        <div>
          <strong>${esc(program.title)}</strong>
          <small>${esc(program.partner)} · ${esc(program.length)} · ${esc(program.format)} · ${esc(
            program.seats
          )}</small>
          <p class="demo-note is-summary">${esc(program.summary)}</p>
        </div>
        <div class="demo-row-actions">
          <span class="role-tag">${esc(program.status)}</span>
          <a class="btn btn-secondary btn-sm" href="#/learning/${program.courseId}">Open programme</a>
        </div>
      </div>
    </li>`;
  }

  async function renderLearning(query) {
    const user = App.state.user;
    const tab = query.get('tab') || '';
    App.loading('Loading sample courses…');
    const data = await App.api(`/api/courses${tab === 'mine' ? '?tab=mine' : ''}`);
    const courses = data.courses || [];
    const classes = await App.api('/api/live-classes');
    const live = (classes.liveClasses || []).filter((item) => item.status !== 'recorded');
    const certificateData = tab === 'certificates' ? await App.api('/api/certificates') : null;
    const certificates = (certificateData && certificateData.certificates) || [];

    App.render(
      shell(
        user,
        `${pageHead('Learning', 'Sample courses, programmes, live classes and certificates.', sampleChip())}
        <ul class="network-tabs" role="tablist">
          <li><a class="network-tab${!tab ? ' is-active' : ''}" href="#/learning">All courses</a></li>
          <li><a class="network-tab${tab === 'mine' ? ' is-active' : ''}" href="#/learning?tab=mine">My learning</a></li>
          <li><a class="network-tab${tab === 'certificates' ? ' is-active' : ''}" href="#/learning?tab=certificates">Certificates</a></li>
          <li><a class="network-tab" href="#/live">Live classes</a></li>
        </ul>
        ${
          tab === 'certificates'
            ? `${
                certificates.length
                  ? `<div class="demo-cert-grid demo-mt">${certificates.map(certificateCard).join('')}</div>`
                  : App.empty({ icon: '🎓', title: 'No sample certificates yet', text: 'Complete a demo course to earn one.' })
              }
              <p class="demo-note">Certificates are sample images of the real design. Nothing was issued or verified.</p>`
            : `<section class="demo-card">
                <div class="demo-card-head"><div><h2>Training programmes</h2><small>Structured tracks with live sessions and mentoring</small></div>${sampleChip()}</div>
                <ul class="demo-list">${window.OCMock.programs.map(programCard).join('')}</ul>
              </section>
              ${
                live.length
                  ? `<section class="demo-card demo-mt">
                      <div class="demo-card-head"><div><h2>Upcoming live classes</h2><small>Classroom is a demo placeholder — no streaming</small></div>${sampleChip()}</div>
                      <ul class="demo-list">
                        ${live
                          .map(
                            (item) => `<li><div class="demo-row">
                              <div>
                                <strong><a href="#/live/${item.id}">${esc(item.title)}</a></strong>
                                <small>${esc(item.trainer.name)} · ${esc(App.fullDate(item.startsAt))} · ${item.joined} of ${item.seats} seats</small>
                              </div>
                              <div class="demo-row-actions"><a class="btn btn-secondary btn-sm" href="#/live/${item.id}">Join classroom</a></div>
                            </div></li>`
                          )
                          .join('')}
                      </ul>
                    </section>`
                  : ''
              }
              ${
                courses.length
                  ? `<div class="demo-grid-2 demo-mt">${courses.map(courseCard).join('')}</div>`
                  : App.empty({ icon: '📚', title: 'No sample courses here yet', text: 'Switch to all courses to browse the demo catalogue.' })
              }`
        }`
      )
    );
    document.title = 'Demo learning — Optical Community';

    document.querySelectorAll('[data-demo-cert-download]').forEach((button) => {
      button.addEventListener('click', () => {
        App.toast(`Demo only — the certificate ${button.dataset.demoCertDownload} download is simulated.`);
      });
    });
  }

  async function renderCourse(id) {
    const user = App.state.user;
    App.loading('Loading sample course…');
    const data = await App.api(`/api/courses/${id}`);
    const course = data.course;
    if (!course) {
      App.render(shell(user, App.empty({ icon: '📚', title: 'Sample course not found', action: '<a class="btn btn-secondary" href="#/learning">Back to learning</a>' })));
      return;
    }

    const nextLesson = (course.lessons || []).find((lesson) => !lesson.completed);
    const firstLesson = nextLesson || (course.lessons || [])[0];

    App.render(
      shell(
        user,
        `<a class="back-link" href="#/learning">← Back to learning</a>
        <section class="demo-card">
          <div class="demo-card-head">
            <div>
              <h1 class="demo-h1">${esc(course.title)}</h1>
              <small>${esc(course.category)} · ${esc(course.level)} · ${esc(course.instructor.name)}</small>
            </div>
            ${sampleChip()}
          </div>
          <div class="demo-video">
            <div class="demo-video-inner">
              <span class="demo-video-play" aria-hidden="true">▶</span>
              <strong>${esc(firstLesson ? firstLesson.title : 'Course preview')}</strong>
              <small>Sample player — video streaming is not included in this demo</small>
            </div>
          </div>
          <progress class="demo-progress" value="${course.progress}" max="100">${course.progress}%</progress>
          <small class="demo-note">${course.completedLessons} of ${course.lessonCount} lessons complete · ${course.progress}%</small>
          <p class="demo-prose">${esc(course.summary)}</p>
          ${
            course.enrolled
              ? ''
              : `<button type="button" class="btn btn-primary" data-demo-enroll="${course.id}">Enrol (simulated)</button>`
          }
        </section>
        <section class="demo-card">
          <div class="demo-card-head"><div><h2>Lessons</h2><small>Toggle a lesson to see progress update</small></div></div>
          <ul class="demo-lessons">
            ${(course.lessons || [])
              .map(
                (lesson) => `<li class="${lesson.completed ? 'is-done' : ''}">
                  <span class="lesson-title">${esc(lesson.title)}</span>
                  <small>${lesson.duration} min · sample video</small>
                  <button type="button" class="btn btn-ghost btn-sm" data-demo-lesson="${lesson.id}">
                    ${lesson.completed ? 'Mark incomplete' : 'Mark complete'}
                  </button>
                </li>`
              )
              .join('')}
          </ul>
        </section>`
      )
    );
    document.title = `Demo course — ${course.title}`;

    const enroll = document.querySelector('[data-demo-enroll]');
    if (enroll) {
      enroll.addEventListener('click', async () => {
        enroll.disabled = true;
        await App.api(`/api/courses/${course.id}/enroll`, { method: 'POST', body: {} });
        if (App.reloadRoute) App.reloadRoute();
      });
    }

    document.querySelectorAll('[data-demo-lesson]').forEach((button) => {
      button.addEventListener('click', async () => {
        button.disabled = true;
        await App.api(`/api/lessons/${button.dataset.demoLesson}/complete`, {
          method: 'POST',
          body: {}
        });
        if (App.reloadRoute) App.reloadRoute();
      });
    });
  }

  async function renderLive(id) {
    const user = App.state.user;
    if (!id) {
      App.loading('Loading live classes…');
      const data = await App.api('/api/live-classes');
      const classes = data.liveClasses || [];
      App.render(
        shell(
          user,
          `${pageHead('Live classes', 'Sample schedule and recordings. The classroom is a demonstration placeholder.', sampleChip())}
          <section class="demo-card">
            <div class="demo-card-head"><div><h2>Live & upcoming</h2><small>Join a sample classroom and ask questions in chat</small></div>${sampleChip()}</div>
            <ul class="demo-list">
              ${classes
                .filter((item) => item.status !== 'recorded')
                .map(
                  (item) => `<li><div class="demo-row">
                    <div>
                      <strong><a href="#/live/${item.id}">${esc(item.title)}</a></strong>
                      <small>${esc(item.trainer.name)} · ${esc(App.fullDate(item.startsAt))} · ${item.durationMinutes} min · ${item.joined} of ${item.seats} seats</small>
                    </div>
                    <div class="demo-row-actions">
                      <span class="role-tag">${esc(item.status)}</span>
                      <a class="btn btn-secondary btn-sm" href="#/live/${item.id}">Join classroom</a>
                    </div>
                  </div></li>`
                )
                .join('') || '<li><p class="demo-note">No upcoming sample classes.</p></li>'}
            </ul>
          </section>
          <section class="demo-card demo-mt">
            <div class="demo-card-head"><div><h2>Recorded classes</h2><small>Watch a past session with chapters and materials</small></div>${sampleChip()}</div>
            <ul class="demo-list">
              ${classes
                .filter((item) => item.status === 'recorded')
                .map(
                  (item) => `<li><div class="demo-row">
                    <div>
                      <strong><a href="#/live/${item.id}">${esc(item.title)}</a></strong>
                      <small>${esc(item.trainer.name)} · recorded ${esc(App.fullDate(item.recordedAt || item.startsAt))} · ${esc(item.recordingDuration || `${item.durationMinutes} min`)}</small>
                    </div>
                    <div class="demo-row-actions">
                      <span class="role-tag">Recording</span>
                      <a class="btn btn-secondary btn-sm" href="#/live/${item.id}">Watch recording</a>
                    </div>
                  </div></li>`
                )
                .join('') || '<li><p class="demo-note">No sample recordings yet.</p></li>'}
            </ul>
          </section>`
        )
      );
      document.title = 'Demo live classes — Optical Community';
      return;
    }

    App.loading('Opening the sample classroom…');
    const data = await App.api(`/api/live-classes/${id}`);
    const liveClass = data.liveClass;
    if (!liveClass) {
      App.render(shell(user, App.empty({ icon: '🎥', title: 'Sample class not found', action: '<a class="btn btn-secondary" href="#/live">Back to live classes</a>' })));
      return;
    }

    if (liveClass.status === 'recorded') {
      App.render(
        shell(
          user,
          `<a class="back-link" href="#/live">← Back to live classes</a>
          <section class="demo-card">
            <div class="demo-card-head">
              <div>
                <h1 class="demo-h1 is-sm">${esc(liveClass.title)}</h1>
                <small>${esc(liveClass.trainer.name)} · recorded ${esc(
                  App.fullDate(liveClass.recordedAt || liveClass.startsAt)
                )} · ${esc(liveClass.recordingDuration || `${liveClass.durationMinutes} min`)}</small>
              </div>
              ${sampleChip()}
            </div>
            <div class="demo-video">
              <div class="demo-video-inner">
                <span class="demo-video-play" aria-hidden="true">▶</span>
                <strong>Recorded session</strong>
                <small>Sample replay — no video is streamed or downloaded in this demo</small>
              </div>
            </div>
            <p class="demo-prose">${esc(liveClass.description)}</p>
            <div class="demo-row demo-mt-sm">
              <span class="demo-note is-tight">Recording length ${esc(liveClass.recordingDuration || `${liveClass.durationMinutes} min`)}</span>
              <span class="demo-note is-tight">${liveClass.joined} attended</span>
            </div>
          </section>
          <section class="demo-card">
            <div class="demo-card-head"><div><h2>Chapters</h2><small>Jump to a section of the recording</small></div></div>
            <ol class="demo-chapters">
              ${(liveClass.chapters || [])
                .map(
                  (chapter) => `<li><button type="button" class="demo-chapter" data-demo-chapter="${esc(
                    chapter.at
                  )}"><strong>${esc(chapter.at)}</strong><span>${esc(chapter.title)}</span></button></li>`
                )
                .join('')}
            </ol>
          </section>
          <section class="demo-card">
            <div class="demo-card-head"><div><h2>Class materials</h2><small>Sample files from the session</small></div>${sampleChip()}</div>
            <ul class="demo-list">
              ${(liveClass.materials || [])
                .map(
                  (material) => `<li><div class="demo-row">
                    <div><strong>${esc(material.name)}</strong><small>${esc(material.size)} · sample document</small></div>
                    <div class="demo-row-actions"><button type="button" class="btn btn-ghost btn-sm" data-demo-material="${esc(
                      material.name
                    )}">Download (simulated)</button></div>
                  </div></li>`
                )
                .join('') || '<li><p class="demo-note">No materials for this recording.</p></li>'}
            </ul>
          </section>
          <section class="demo-card">
            <div class="demo-card-head"><div><h2>Questions from the class</h2><small>Transcript of the session chat</small></div></div>
            <div class="demo-chat">
              ${(liveClass.chat || [])
                .map(
                  (message) => `<div class="demo-bubble">${esc(message.body)}<small>${esc(
                    message.author.name
                  )} · ${esc(App.timeAgo(message.createdAt))}</small></div>`
                )
                .join('') || '<p class="demo-note">No questions were posted in this sample class.</p>'}
            </div>
          </section>`
        )
      );
      document.title = `Demo recording — ${liveClass.title}`;
      document.querySelectorAll('[data-demo-chapter]').forEach((button) => {
        button.addEventListener('click', () => {
          App.toast(`Demo only — the recording would jump to ${button.dataset.demoChapter}.`);
        });
      });
      document.querySelectorAll('[data-demo-material]').forEach((button) => {
        button.addEventListener('click', () => {
          App.toast(`Demo only — the download of ${button.dataset.demoMaterial} is simulated.`);
        });
      });
      return;
    }

    App.render(
      shell(
        user,
        `<a class="back-link" href="#/live">← Back to live classes</a>
        <section class="demo-card">
          <div class="demo-card-head">
            <div>
              <h1 class="demo-h1 is-sm">${esc(liveClass.title)}</h1>
              <small>${esc(liveClass.trainer.name)} · ${esc(App.fullDate(liveClass.startsAt))}</small>
            </div>
            ${sampleChip()}
            ${
              user.role === 'trainer'
                ? '<button type="button" class="btn btn-primary btn-sm" data-demo-start-class>Start class (simulated)</button>'
                : ''
            }
          </div>
          <div class="demo-video">
            <div class="demo-video-inner">
              <span class="demo-video-play" aria-hidden="true">▶</span>
              <strong>Classroom placeholder</strong>
              <small>No live video is streamed in this demo</small>
            </div>
          </div>
          <p class="demo-prose">${esc(liveClass.description)}</p>
          <div class="demo-row demo-mt-sm">
            <span class="demo-note is-tight">${liveClass.joined} of ${liveClass.seats} seats filled</span>
            <span class="demo-note is-tight">${liveClass.durationMinutes} min session</span>
          </div>
        </section>
        <section class="demo-card">
          <div class="demo-card-head"><div><h2>Class chat</h2><small>Messages stay in this browser session</small></div></div>
          <div class="demo-chat" data-demo-live-chat>
            ${(liveClass.chat || [])
              .map(
                (message) => `<div class="demo-bubble">
                  ${esc(message.body)}
                  <small>${esc(message.author.name)} · ${esc(App.timeAgo(message.createdAt))}</small>
                </div>`
              )
              .join('') || '<p class="demo-note">No messages yet in this sample classroom.</p>'}
          </div>
          <form class="demo-composer" data-demo-live-form>
            <input type="text" name="body" maxlength="500" placeholder="Ask a sample question…" aria-label="Class chat message">
            <button type="submit" class="btn btn-primary btn-sm">Send</button>
          </form>
        </section>`
      )
    );
    document.title = `Demo classroom — ${liveClass.title}`;

    const startClass = document.querySelector('[data-demo-start-class]');
    if (startClass) {
      startClass.addEventListener('click', () => {
        startClass.disabled = true;
        startClass.textContent = 'Class started (sample)';
        App.toast('Demo only — a live room would open here. No stream is broadcast.');
      });
    }

    const form = document.querySelector('[data-demo-live-form]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = form.querySelector('input');
      const body = input.value.trim();
      if (!body) return;
      const result = await App.api(`/api/live-classes/${liveClass.id}/chat`, {
        method: 'POST',
        body: { body }
      });
      const chat = document.querySelector('[data-demo-live-chat]');
      const empty = chat.querySelector('.demo-note');
      if (empty) empty.remove();
      chat.insertAdjacentHTML(
        'beforeend',
        `<div class="demo-bubble">${esc(result.message.body)}<small>You · just now</small></div>`
      );
      input.value = '';
    });
  }

  // -------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------

  const CHAT_SAMPLES = {
    image: {
      kind: 'image',
      name: 'Screening day photo',
      url: '/assets/demo/screening.jpg',
      alt: 'Sample photo: optometry students at a community vision screening day'
    },
    document: window.OCMock.media.document,
    video: window.OCMock.media.video
  };

  function messageBubble(message) {
    return `<div class="demo-bubble${message.mine ? ' is-mine' : ''}">
      ${message.body ? `<span>${esc(message.body)}</span>` : ''}
      ${attachmentMarkup(message.attachment)}
      <small>${message.mine ? 'You' : esc(message.author ? message.author.name : 'Member')} · ${esc(
        App.timeAgo(message.createdAt)
      )}</small>
    </div>`;
  }

  function appendChatBubble(node) {
    const chat = document.querySelector('.demo-chat');
    if (!chat) return;
    chat.insertAdjacentHTML('beforeend', node);
    chat.scrollTop = chat.scrollHeight;
  }

  function openGroupModal() {
    const user = App.state.user;
    const people = window.OCMock.people.filter((person) => person.id !== user.id);
    const dialog = App.modal(`
      <div class="oc-modal-head">
        <h2>New sample group</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <p class="oc-modal-text">Pick sample members for a group chat. The group lives in this browser session only.</p>
      <form data-demo-group-form>
        <label class="field"><span class="field-label">Group name</span><input name="title" required maxlength="80" placeholder="e.g. Paediatric study group"></label>
        <fieldset class="demo-check-list">
          <legend class="field-label">Members</legend>
          ${people
            .map(
              (person) => `<label class="demo-check">
                <input type="checkbox" name="members" value="${esc(person.id)}">
                <span>${esc(person.name)} <small>${esc(person.roleLabel)}</small></span>
              </label>`
            )
            .join('')}
        </fieldset>
        <div class="oc-modal-actions">
          <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
          <button type="submit" class="btn btn-primary">Create sample group</button>
        </div>
      </form>`);
    dialog.querySelector('[data-demo-group-form]').addEventListener('submit', async (event) => {
      event.preventDefault();
      const formEl = event.target;
      const members = Array.from(formEl.querySelectorAll('input[name="members"]:checked')).map(
        (input) => input.value
      );
      if (!members.length) {
        App.toast('Choose at least one sample member.', 'error');
        return;
      }
      const result = await App.api('/api/chat/conversations', {
        method: 'POST',
        body: { title: formEl.elements.title.value, members }
      });
      App.closeModal();
      const target = `#/messages/${result.conversation.id}`;
      if (window.location.hash === target) {
        if (App.reloadRoute) App.reloadRoute();
      } else {
        window.location.hash = target;
      }
    });
  }

  async function renderMessages(id) {
    const user = App.state.user;
    App.loading('Loading sample conversations…');
    const list = await App.api('/api/chat/conversations');
    const conversations = list.conversations || [];
    const active = conversations.find((item) => item.id === id) || conversations[0] || null;
    let messages = [];
    if (active) {
      const thread = await App.api(`/api/chat/conversations/${active.id}/messages`);
      messages = thread.messages || [];
      await App.api(`/api/chat/conversations/${active.id}/read`, { method: 'POST', body: {} });
    }

    App.render(
      `<div class="app-main-narrow">
        ${pageHead(
          'Messages',
          'Sample direct and group conversations — messages and files stay in this browser session.',
          `<button type="button" class="btn btn-secondary btn-sm" data-demo-new-group>New group</button>${sampleChip()}`
        )}
        <div class="demo-grid-2 demo-grid-start">
          <section class="demo-card">
            <div class="demo-card-head"><div><h2>Conversations</h2><small>${conversations.length} sample threads</small></div></div>
            <ul class="demo-list">
              ${conversations
                .map(
                  (conversation) => `<li>
                    <div class="demo-row">
                      <div>
                        <strong><a href="#/messages/${conversation.id}">${esc(conversation.title)}</a></strong>
                        <small>${esc(conversation.lastMessage || '')}</small>
                      </div>
                      <div class="demo-row-actions">
                        ${conversation.unread ? `<span class="role-tag">${conversation.unread} new</span>` : ''}
                        <span class="role-tag">${esc(conversation.type === 'group' ? 'Group' : 'Direct')}</span>
                      </div>
                    </div>
                  </li>`
                )
                .join('')}
            </ul>
          </section>
          <section class="demo-card">
            ${
              active
                ? `<div class="demo-card-head"><div><h2>${esc(active.title)}</h2><small>${
                    active.type === 'group'
                      ? `${(active.members || []).length + 1} members · sample group`
                      : 'Direct message'
                  }</small></div></div>
                   ${
                     active.members && active.members.length
                       ? `<p class="demo-note">Members: ${active.members
                           .map((member) => esc(member.name))
                           .join(' · ')}</p>`
                       : ''
                   }
                   <div class="demo-chat">
                     ${messages.map(messageBubble).join('') || '<p class="demo-note">No messages yet — send the first sample message.</p>'}
                   </div>
                   <div class="demo-composer-tools">
                     <button type="button" class="btn btn-ghost btn-sm" data-demo-attach="image">🖼 Photo</button>
                     <button type="button" class="btn btn-ghost btn-sm" data-demo-attach="document">📄 Document</button>
                     <button type="button" class="btn btn-ghost btn-sm" data-demo-attach="video">🎥 Video</button>
                     <span class="demo-note is-tight">Sample files only — nothing is uploaded</span>
                   </div>
                   <form class="demo-composer" data-demo-chat-form>
                     <input type="text" name="body" maxlength="2000" placeholder="Write a sample message…" aria-label="Message">
                     <button type="submit" class="btn btn-primary btn-sm">Send</button>
                   </form>`
                : App.empty({ icon: '💬', title: 'No sample conversations', text: 'Demo conversations appear here.' })
            }
          </section>
        </div>
      </div>`
    );
    document.title = 'Demo messages — Optical Community';

    const newGroup = document.querySelector('[data-demo-new-group]');
    if (newGroup) newGroup.addEventListener('click', openGroupModal);

    const form = document.querySelector('[data-demo-chat-form]');
    if (form && active) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const input = form.querySelector('input');
        const body = input.value.trim();
        if (!body) return;
        const result = await App.api(`/api/chat/conversations/${active.id}/messages`, {
          method: 'POST',
          body: { body }
        });
        appendChatBubble(messageBubble(result.message));
        input.value = '';
      });
    }

    document.querySelectorAll('[data-demo-attach]').forEach((button) => {
      button.addEventListener('click', async () => {
        const sample = CHAT_SAMPLES[button.dataset.demoAttach];
        if (!sample || !active) return;
        button.disabled = true;
        try {
          const result = await App.api(`/api/chat/conversations/${active.id}/messages`, {
            method: 'POST',
            body: { body: '', attachment: sample }
          });
          appendChatBubble(messageBubble(result.message));
        } catch (error) {
          App.toast(error.message, 'error');
        } finally {
          button.disabled = false;
        }
      });
    });
  }

  // -------------------------------------------------------------------------
  // Notifications
  // -------------------------------------------------------------------------

  const NOTIFICATION_META = {
    like: '♥',
    comment: '💬',
    connection_request: '＋',
    job_access: '★',
    job_decision: '★',
    admin: '◆'
  };

  async function renderNotifications() {
    const user = App.state.user;
    App.loading('Loading sample notifications…');
    const data = await App.api('/api/notifications');
    const items = data.notifications || [];

    App.render(
      `<div class="app-main-narrow">
        ${pageHead(
          'Notifications',
          'Sample activity for this demo account.',
          '<button type="button" class="btn btn-secondary btn-sm" data-demo-read-all>Mark all read (simulated)</button>'
        )}
        <section class="feed-card notification-list">
          ${items
            .map(
              (item) => `<div class="notification${item.isRead ? '' : ' is-unread'}">
                <span class="notif-icon" aria-hidden="true">${NOTIFICATION_META[item.type] || '•'}</span>
                <span class="notif-copy">
                  <strong>${esc(item.title)}</strong>
                  ${item.body ? `<span>${esc(item.body)}</span>` : ''}
                  <small>${esc(App.timeAgo(item.createdAt))}</small>
                </span>
                ${item.isRead ? '' : '<span class="notif-dot" aria-label="Unread"></span>'}
              </div>`
            )
            .join('')}
        </section>
        <p class="demo-note">These notifications are sample data and are not generated by real activity.</p>
      </div>`
    );
    document.title = 'Demo notifications — Optical Community';

    const markAll = document.querySelector('[data-demo-read-all]');
    if (markAll) {
      markAll.addEventListener('click', async () => {
        markAll.disabled = true;
        await App.api('/api/notifications/read-all', { method: 'POST', body: {} });
        if (App.reloadRoute) App.reloadRoute();
      });
    }
  }

  // -------------------------------------------------------------------------
  // Profile
  // -------------------------------------------------------------------------

  async function renderProfile(id) {
    const user = App.state.user;
    App.loading('Loading sample profile…');
    const isSelf = !id || id === user.id;
    let profile = user;
    if (!isSelf) {
      const data = await App.api(`/api/users/${id}`);
      profile = data.user;
    }

    if (!profile) {
      App.render(
        `<div class="app-main-narrow">${App.empty({
          icon: '👤',
          title: 'Sample profile not found',
          action: '<a class="btn btn-secondary" href="#/network">Back to network</a>'
        })}</div>`
      );
      return;
    }

    const meta = window.OCRole.meta(profile.role);

    App.render(
      `<div class="app-main-narrow">
        <section class="demo-card">
          <div class="demo-profile-head">
            ${App.avatar(profile, 'app-avatar-xl')}
            <div class="demo-profile-copy">
              <h1>${esc(profile.name)}</h1>
              <p class="demo-note is-tight">${esc(profile.headline || meta.label)}</p>
              <div class="demo-meta">
                <span>${esc(meta.label)}</span>
                ${profile.location ? `<span>${esc(profile.location)}</span>` : ''}
                ${isSelf ? '<span>Demo account</span>' : `<span>${esc(profile.connectionStatus || 'sample member')}</span>`}
              </div>
            </div>
            ${sampleChip()}
          </div>
          ${profile.bio ? `<p class="demo-prose">${esc(profile.bio)}</p>` : ''}
          ${
            isSelf
              ? ''
              : `<div class="demo-row demo-mt">
                   <a class="btn btn-secondary btn-sm" href="#/network">All sample members</a>
                   <a class="btn btn-ghost btn-sm" href="#/messages">Message (sample)</a>
                 </div>`
          }
        </section>
        ${window.OCRole.profilePanel(isSelf ? user : profile, { demo: true })}
        <section class="demo-card">
          <div class="demo-card-head"><div><h2>Sample posts</h2><small>From this demo member</small></div></div>
          <div class="feed" data-demo-profile-feed></div>
        </section>
      </div>`
    );
    document.title = `Demo profile — ${profile.name}`;

    const feedNode = document.querySelector('[data-demo-profile-feed]');
    if (feedNode) {
      const posts = await App.api(`/api/posts?author=${encodeURIComponent(profile.id)}`);
      const list = posts.posts || [];
      feedNode.innerHTML = list.length
        ? list.map((post) => App.postCard(post)).join('')
        : '<p class="demo-note">No sample posts from this member.</p>';
    }
  }

  // -------------------------------------------------------------------------
  // Applications
  // -------------------------------------------------------------------------

  const STATUS_LABELS = {
    submitted: 'Submitted',
    reviewing: 'Reviewing',
    shortlisted: 'Shortlisted',
    interview: 'Interview',
    hired: 'Hired',
    closed: 'Closed'
  };

  async function renderApplications() {
    const user = App.state.user;
    App.loading('Loading sample applications…');
    const data = await App.api('/api/applications/mine');
    const applications = data.applications || [];

    App.render(
      `<div class="app-main-narrow">
        ${pageHead('My job applications', 'Sample application history.', sampleChip())}
        ${
          applications.length
            ? `<div class="demo-stack">${applications
                .map(
                  (application) => `<article class="demo-card">
                    <div class="demo-card-head">
                      <div>
                        <h3><a href="#/jobs/${application.jobId}">${esc(application.jobTitle)}</a></h3>
                        <small>${esc(application.companyName)} · applied ${esc(App.fullDate(application.appliedAt))}</small>
                      </div>
                      <span class="role-tag">${esc(STATUS_LABELS[application.status] || application.status)}</span>
                    </div>
                  </article>`
                )
                .join('')}</div>`
            : App.empty({ icon: '📄', title: 'No sample applications', text: 'Apply to a sample role to see it here.', action: '<a class="btn btn-secondary" href="#/jobs">Browse sample jobs</a>' })
        }
        <p class="demo-note">Application statuses are sample data. No application was submitted anywhere.</p>
      </div>`
    );
    document.title = 'Demo applications — Optical Community';
  }


  // -------------------------------------------------------------------------
  // Create post
  // -------------------------------------------------------------------------

  async function renderCreate() {
    const user = App.state.user;
    App.render(
      `<div class="app-main-narrow">
        ${pageHead('Create a post', 'Share an update with the sample community.', sampleChip())}
        <section class="feed-card composer-page">
          <div class="composer-page-head">
            ${App.avatar(user, 'app-avatar-md')}
            <div><strong>${esc(user.name)}</strong><span>${esc(window.OCRole.meta(user.role).label)}</span></div>
          </div>
          <form data-demo-create-form>
            <label class="sr-only" for="demoCreateContent">Write a post</label>
            <textarea id="demoCreateContent" name="content" rows="8" maxlength="3000" placeholder="Share an update, ask a clinical question, celebrate a milestone…"></textarea>
            <div class="composer-foot composer-foot-page">
              <button type="button" class="btn btn-ghost btn-sm" data-demo-add-photo aria-pressed="false">📷 Add sample photo</button>
              <span class="demo-note is-tight">Simulated post — nothing is saved.</span>
              <button type="submit" class="btn btn-primary">Publish post</button>
            </div>
          </form>
        </section>
        <p><a class="btn btn-secondary" href="#/home">Back to feed</a></p>
      </div>`
    );
    document.title = 'Create a post — Optical Community';

    const form = document.querySelector('[data-demo-create-form]');
    if (form) {
      const textarea = form.querySelector('textarea');
      const photoButton = form.querySelector('[data-demo-add-photo]');
      let photoAttached = false;
      photoButton.addEventListener('click', () => {
        photoAttached = !photoAttached;
        photoButton.setAttribute('aria-pressed', photoAttached ? 'true' : 'false');
        photoButton.textContent = photoAttached ? '📷 Sample photo attached' : '📷 Add sample photo';
      });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const content = textarea.value.trim();
        if (!content && !photoAttached) {
          App.toast('Write something or add a sample photo.', 'error');
          return;
        }
        try {
          const data = await App.api('/api/posts', {
            method: 'POST',
            body: { content, imagePath: photoAttached ? '/assets/demo/screening.jpg' : '' }
          });
          App.toast('Sample post published.', 'success');
          window.location.hash = '#/home';
        } catch (error) {
          App.toast(error.message || 'Could not publish.', 'error');
        }
      });
    }
  }

  // -------------------------------------------------------------------------
  // Router
  // -------------------------------------------------------------------------

  function currentHashPath() {
    const raw = window.location.hash.replace(/^#/, '');
    return raw || '/home';
  }

  function parseHash() {
    const raw = currentHashPath();
    const [pathPart, queryPart] = raw.split('?');
    const parts = pathPart.split('/').filter(Boolean);
    const query = new URLSearchParams(queryPart || '');
    return { parts, query };
  }

  const NAV_SECTION = {
    jobs: 'jobs',
    job: 'jobs',
    learning: 'learning',
    course: 'learning',
    live: 'learning',
    messages: 'messages',
    notifications: 'notifications',
    profile: 'profile',
    applications: 'jobs',
    home: 'home',
    network: 'network',
    create: 'create'
  };

  async function route() {
    const { parts, query } = parseHash();
    const head = parts[0] || 'home';
    let name = head;
    if (head === 'jobs' && parts[1]) name = 'job';
    if (head === 'learning' && parts[1]) name = 'course';
    if (head === 'live') name = parts[1] ? 'live' : 'live';
    if (head === 'messages') name = 'messages';
    if (head === 'profile') name = 'profile';
    if (head === 'applications') name = 'applications';
    if (head === 'notifications') name = 'notifications';
    if (head === 'network') name = 'network';
    if (head === 'create') name = 'create';

    App.setActiveNav(NAV_SECTION[name] || 'home');
    window.scrollTo({ top: 0, behavior: 'auto' });

    switch (name) {
      case 'home':
        await renderHome();
        break;
      case 'network':
        await renderNetwork(query);
        break;
      case 'jobs':
        await renderJobs(query);
        break;
      case 'job':
        await renderJob(parts[1]);
        break;
      case 'learning':
        await renderLearning(query);
        break;
      case 'course':
        await renderCourse(parts[1]);
        break;
      case 'live':
        await renderLive(parts[1]);
        break;
      case 'messages':
        await renderMessages(parts[1]);
        break;
      case 'notifications':
        await renderNotifications();
        break;
      case 'profile':
        await renderProfile(parts[1]);
        break;
      case 'applications':
        await renderApplications();
        break;
      case 'create':
        await renderCreate();
        break;
      default:
        window.location.hash = '#/home';
    }
  }

  function safeRoute() {
    route().catch((error) => {
      App.error(error.message || 'This demo screen could not load.', safeRoute);
    });
  }

  // First visit: choose which of the eight roles to preview.
  function renderRolePicker() {
    const roles = window.OCRole.roles();
    App.render(`<div class="role-picker-head">
      <span class="demo-chip">Demo mode</span>
      <h1 class="demo-h1 is-picker">Choose a role to preview</h1>
      <p>The community is the same professional network for everyone, with a dashboard, profile fields and actions shaped around each role. Pick one to explore with sample data.</p>
    </div>
    <div class="role-picker-grid">
      ${roles
        .map(
          (role) => `<button type="button" class="role-card is-picker-card" data-role="${esc(role.key)}" data-demo-role="${esc(role.key)}">
            <span class="role-card-icon" aria-hidden="true">${esc(
              window.OCRole.meta(role.key).initials
            )}</span>
            <h2>${esc(role.label)}</h2>
            <p>${esc(role.tagline)}</p>
            <span class="role-card-cta">Preview this role →</span>
          </button>`
        )
        .join('')}
    </div>
    <p class="role-picker-note"><strong>Sample data notice.</strong> Demo Mode uses invented members, posts, jobs, courses and messages. No account is signed in, no action is sent to the server, and nothing is written to the database. You can switch roles at any time from the bar at the top of the page.</p>`);
    document.title = 'Choose a role — Optical Community demo';

    document.querySelectorAll('[data-demo-role]').forEach((button) => {
      button.addEventListener('click', () => {
        Demo.setRole(button.dataset.demoRole);
        window.location.reload();
      });
    });
  }

  // app-core boots against /api/me and then resolves /demo.html as "not found";
  // this replaces that page with the role picker or the hash router.
  App.pages.notfound = async function demoBoot() {
    if (!Demo.hasChosenRole()) {
      renderRolePicker();
      return;
    }
    safeRoute();
  };

  App.reloadRoute = safeRoute;

  window.addEventListener('hashchange', safeRoute);

  document.addEventListener('click', (event) => {
    const anchor = event.target.closest('a[href^="#/"]');
    if (!anchor) return;
    // Let the browser update the hash; hashchange renders the page.
    if (window.location.hash === anchor.getAttribute('href')) {
      event.preventDefault();
      safeRoute();
    }
  });

  // Shared components (post cards, comment authors) link to real app paths.
  // Send those to the matching demo route instead of the signed-in app.
  const DEMO_SECTIONS = /^\/(home|network|jobs|learning|live|messages|notifications|profile|applications)(\/|\?|$)/;
  document.addEventListener(
    'click',
    (event) => {
      const anchor = event.target.closest('a[href]');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href.charAt(0) !== '/') return;
      if (!DEMO_SECTIONS.test(href)) return;
      event.preventDefault();
      window.location.hash = `#${href}`;
    },
    true
  );

  // The header search belongs to the signed-in shell; point it at the demo
  // network search instead of submitting a normal query string.
  const headerSearch = document.querySelector('.app-search');
  if (headerSearch) {
    headerSearch.addEventListener('submit', (event) => {
      event.preventDefault();
      const input = headerSearch.querySelector('input');
      const term = input ? input.value.trim() : '';
      window.location.hash = term ? `#/network?search=${encodeURIComponent(term)}` : '#/network';
    });
  }
})();
