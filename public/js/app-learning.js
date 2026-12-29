'use strict';

/* Learning — courses, lessons, live classes, certificates and memberships. */

(function () {
  const App = window.OCApp;
  if (!App) return;

  let livePoll = null;

  function currency() {
    return App.state.currency || 'USD';
  }

  function money(amount, { minor = false } = {}) {
    const value = minor ? amount / 100 : amount;
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: currency(),
        maximumFractionDigits: 2
      }).format(value);
    } catch {
      return `${value} ${currency()}`;
    }
  }

  function coursePrice(course) {
    return course.price > 0 ? money(course.price) : 'Free';
  }

  function tabs(active, items) {
    return `<div class="learning-tabs" role="tablist" aria-label="Learning views">${items
      .map(
        (item) =>
          `<a class="network-tab${active === item.id ? ' is-active' : ''}" href="${item.href}" role="tab">${App.esc(
            item.label
          )}</a>`
      )
      .join('')}</div>`;
  }

  function courseCard(course) {
    return `<article class="course-card">
      <div class="course-badges">
        <span class="course-badge">${App.esc(course.category)}</span>
        <span class="course-badge">${App.esc(course.level)}</span>
        <span class="course-badge is-price">${App.esc(coursePrice(course))}</span>
        ${course.isPublished ? '' : '<span class="status-badge status-pending">Draft</span>'}
      ${course.membershipRequired ? '<span class="status-badge status-pending">Membership required</span>' : ''}
      </div>
      <h3><a href="/learning/${course.id}">${App.esc(course.title)}</a></h3>
      ${course.summary ? `<p class="course-summary">${App.esc(course.summary)}</p>` : ''}
      <div class="course-instructor">
        ${App.avatar(course.instructor, 'app-avatar-xs')}
        <span>${App.esc(course.instructor.name)}</span>
      </div>
      <div class="course-instructor">
        <span>${course.lessonCount} lesson${course.lessonCount === 1 ? '' : 's'}</span>
        <span>·</span>
        <span>${course.enrollmentCount} enrolled</span>
      </div>
      ${
        course.enrolled
          ? `<div class="progress-track" aria-label="Course progress"><i class="w-${course.progress}"></i></div>
             <span class="qa-meta">${course.completedLessons} of ${course.lessonCount} lessons complete · ${course.progress}%</span>`
          : ''
      }
      <a class="btn btn-secondary btn-sm" href="/learning/${course.id}">${
        course.canManage ? 'Manage course' : course.enrolled ? 'Continue learning' : 'View course'
      }</a>
    </article>`;
  }

  function courseModal(course = null) {
    const dialog = App.modal(`
      <div class="oc-modal-head">
        <h2>${course ? 'Edit course' : 'Create a course'}</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <form data-course-form>
        <label class="field"><span class="field-label">Course title</span>
          <input name="title" maxlength="140" required value="${course ? App.escAttr(course.title) : ''}" placeholder="e.g. Clinical refraction essentials">
        </label>
        <label class="field"><span class="field-label">Short summary</span>
          <input name="summary" maxlength="300" value="${course ? App.escAttr(course.summary) : ''}" placeholder="One line students see in the catalogue">
        </label>
        <div class="form-grid">
          <label class="field"><span class="field-label">Category</span>
            <select name="category" required>
              <option value="">Choose category</option>
              ${App.COURSE_CATEGORIES.map(
                (category) =>
                  `<option value="${App.escAttr(category)}"${
                    course && course.category === category ? ' selected' : ''
                  }>${App.esc(category)}</option>`
              ).join('')}
            </select>
          </label>
          <label class="field"><span class="field-label">Level</span>
            <select name="level">
              ${App.COURSE_LEVELS.map(
                (level) =>
                  `<option value="${level}"${course && course.level === level ? ' selected' : ''}>${level}</option>`
              ).join('')}
            </select>
          </label>
          <label class="field"><span class="field-label">Price (${App.esc(currency())})</span>
            <input type="number" name="price" min="0" step="1" value="${course ? course.price : 0}">
          </label>
        </div>
        <label class="field"><span class="field-label">Description</span>
          <textarea name="description" rows="4" maxlength="5000" placeholder="What students will learn">${
            course ? App.esc(course.description) : ''
          }</textarea>
        </label>
        <p class="form-help">Set the price to 0 to offer the course for free. Certificates are issued automatically when every lesson is completed.</p>
        <div class="oc-modal-actions">
          <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
          <button type="submit" class="btn btn-primary">${course ? 'Save course' : 'Create course'}</button>
        </div>
      </form>
    `);
    if (!dialog) return;
    const form = dialog.querySelector('[data-course-form]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        const body = {};
        new FormData(form).forEach((value, key) => {
          body[key] = typeof value === 'string' ? value.trim() : value;
        });
        if (body.price === '') body.price = 0;
        const data = await App.api(course ? `/api/courses/${course.id}` : '/api/courses', {
          method: course ? 'PATCH' : 'POST',
          body
        });
        App.closeModal();
        App.toast(course ? 'Course updated.' : 'Course created.');
        window.location.assign(`/learning/${data.course.id}`);
      } catch (error) {
        App.toast(error.message, 'error');
        button.disabled = false;
      }
    });
  }

  function lessonModal(lesson, { enrolled, canManage, courseId }) {
    let extra = '';
    if (lesson.kind === 'video') {
      extra = lesson.materialPath
        ? `<video src="${App.escAttr(lesson.materialPath)}" controls class="lesson-video"></video>`
        : lesson.videoUrl
        ? `<a class="btn btn-primary btn-sm" href="${App.escAttr(
            lesson.videoUrl
          )}" target="_blank" rel="noopener noreferrer">Watch video lesson</a>`
        : '';
    } else if (lesson.kind === 'material') {
      extra = lesson.materialPath
        ? `<a class="btn btn-secondary btn-sm" href="${App.escAttr(
            lesson.materialPath
          )}" target="_blank" rel="noopener">Download ${App.esc(lesson.materialName || 'material')}</a>`
        : '';
    }
    const restricted = !enrolled && !canManage;
    const dialog = App.modal(`
      <div class="oc-modal-head">
        <h2>${App.esc(lesson.title)}</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <p class="oc-modal-text">${App.esc(lesson.kind)} lesson</p>
      ${
        restricted
          ? '<p class="pre-wrap">Enrol in this course to view this lesson.</p>'
          : lesson.content
          ? `<p class="pre-wrap">${App.esc(lesson.content)}</p>`
          : ''
      }
      ${restricted ? '' : extra ? `<div class="lesson-extra">${extra}</div>` : ''}
      <div class="oc-modal-actions">
        ${canManage ? `<button type="button" class="btn btn-secondary" data-lesson-edit="${lesson.id}">Edit lesson</button>
        <button type="button" class="btn btn-ghost danger-text" data-lesson-delete="${lesson.id}">Delete lesson</button>` : ''}
        <button type="button" class="btn btn-secondary" data-modal-close>Close</button>
        ${
          enrolled && !lesson.completed
            ? `<button type="button" class="btn btn-primary" data-lesson-complete="${lesson.id}">Mark as complete</button>`
            : lesson.completed
            ? '<span class="status-badge status-verified">Completed</span>'
            : ''
        }
      </div>
    `);
    if (!dialog) return;
    const complete = dialog.querySelector('[data-lesson-complete]');
    if (complete) {
      complete.addEventListener('click', async () => {
        complete.disabled = true;
        try {
          const data = await App.api(`/api/lessons/${lesson.id}/complete`, {
            method: 'POST',
            body: {}
          });
          App.closeModal();
          if (data.certificate) {
            App.toast('Course complete — your certificate is ready.');
            window.location.assign(`/certificate/${data.certificate.code}`);
          } else {
            App.toast('Lesson completed.');
            App.reloadRoute();
          }
        } catch (error) {
          App.toast(error.message, 'error');
          complete.disabled = false;
        }
      });
    }
    const editLesson = dialog.querySelector('[data-lesson-edit]');
    if (editLesson) {
      editLesson.addEventListener('click', () => {
        App.closeModal();
        lessonFormModal(courseId, lesson);
      });
    }
    const remove = dialog.querySelector('[data-lesson-delete]');
    if (remove) {
      remove.addEventListener('click', async () => {
        const ok = await App.confirm('Delete this lesson?', {
          title: 'Delete lesson',
          confirmLabel: 'Delete'
        });
        if (!ok) return;
        try {
          await App.api(`/api/lessons/${lesson.id}`, { method: 'DELETE' });
          App.closeModal();
          App.toast('Lesson deleted.');
          App.reloadRoute();
        } catch (error) {
          App.toast(error.message, 'error');
        }
      });
    }
  }

  function lessonFormModal(courseId, lesson = null) {
    const kind = lesson ? lesson.kind : 'text';
    const dialog = App.modal(`
      <div class="oc-modal-head">
        <h2>${lesson ? 'Edit lesson' : 'Add a lesson'}</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <form data-lesson-form>
        <label class="field"><span class="field-label">Lesson title</span>
          <input name="title" maxlength="160" required value="${lesson ? App.escAttr(lesson.title) : ''}" placeholder="e.g. Retinoscopy practice">
        </label>
        <label class="field"><span class="field-label">Lesson type</span>
          <select name="kind">
            <option value="text"${kind === 'text' ? ' selected' : ''}>Reading / notes</option>
            <option value="video"${kind === 'video' ? ' selected' : ''}>Video</option>
            <option value="material"${kind === 'material' ? ' selected' : ''}>Downloadable material</option>
          </select>
        </label>
        <label class="field"><span class="field-label">Notes or instructions</span>
          <textarea name="content" rows="3" maxlength="5000">${lesson ? App.esc(lesson.content) : ''}</textarea>
        </label>
        <label class="field"><span class="field-label">Video link (for video lessons)</span>
          <input type="url" name="videoUrl" value="${lesson ? App.escAttr(lesson.videoUrl) : ''}" placeholder="https://…">
        </label>
        <label class="field"><span class="field-label">${lesson && lesson.materialName ? 'Replace the file' : 'Or upload a file'}</span>
          <input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf,.doc,.docx,.txt,.zip,video/mp4,video/webm">
        </label>
        <p class="form-help">Uploads are limited to 8 MB. Use a video link for longer recordings.${
          lesson
            ? ` Uploading a new file replaces the existing attachment${
                lesson.materialName ? ` (${App.esc(lesson.materialName)})` : ''
              }. Leave the file field empty to keep it.`
            : ''
        }</p>
        <div class="oc-modal-actions">
          <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
          <button type="submit" class="btn btn-primary">${lesson ? 'Save lesson' : 'Add lesson'}</button>
        </div>
      </form>
    `);
    if (!dialog) return;
    const form = dialog.querySelector('[data-lesson-form]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        const body = {
          title: form.title.value.trim(),
          kind: form.kind.value,
          content: form.content.value.trim(),
          videoUrl: form.videoUrl.value.trim()
        };
        const file = form.file.files && form.file.files[0];
        if (file) {
          body.attachment = { name: file.name, dataUrl: await readFile(file) };
        }
        await App.api(
          lesson ? `/api/lessons/${lesson.id}` : `/api/courses/${courseId}/lessons`,
          { method: lesson ? 'PATCH' : 'POST', body }
        );
        App.closeModal();
        App.toast(lesson ? 'Lesson updated.' : 'Lesson added.');
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
        button.disabled = false;
      }
    });
  }

  function readFile(file) {
    if (file.size > 8 * 1024 * 1024) {
      return Promise.reject(new Error('Choose a file smaller than 8 MB.'));
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('We could not read that file.'));
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
  }

  // ---------------------------------------------------------------------------
  // Membership panel
  // ---------------------------------------------------------------------------

  async function membershipPanel() {
    const data = await App.api('/api/subscription');
    App.state.currency = data.currency || currency();
    const subscription = data.subscription;
    const activePaid =
      subscription.status === 'active' &&
      subscription.plan !== 'free' &&
      (!subscription.expiresAt || Date.parse(subscription.expiresAt) > Date.now());
    return `<section class="feed-card">
      <div class="page-head">
        <h1>Membership</h1>
        <p>Your current plan: <strong>${App.esc(subscription.planName)}</strong> · ${App.esc(subscription.status)}</p>
      </div>
      <div class="learning-grid">
        ${(data.plans || [])
          .map(
            (plan) => `<article class="course-card">
              <div class="course-badges">
                <span class="course-badge is-price">${plan.amount === 0 ? 'Free' : `${money(plan.amount, { minor: true })} / ${plan.period}`}</span>
              </div>
              <h3>${App.esc(plan.name)}</h3>
              <p class="course-summary">${App.esc(plan.description)}</p>
              ${
                subscription.plan === plan.id && subscription.status === 'active'
                  ? '<span class="status-badge status-verified">Current plan</span>'
                  : plan.id === 'free' && activePaid
                    ? '<p class="form-help">Your paid plan is active. Ask an administrator to cancel it before switching to the free plan.</p>'
                    : `<button type="button" class="btn btn-secondary btn-sm" data-subscribe="${plan.id}">${
                        plan.id === 'free' ? 'Use the free plan' : 'Request this plan'
                      }</button>`
              }
            </article>`
          )
          .join('')}
      </div>
      <h2 class="section-title">Payment history</h2>
      ${
        data.payments && data.payments.length
          ? `<div class="admin-table-wrap"><table class="admin-table">
              <thead><tr><th>Plan</th><th>Amount</th><th>Status</th><th>Requested</th></tr></thead>
              <tbody>${data.payments
                .map(
                  (payment) => `<tr>
                    <td>${App.esc(payment.planName)}</td>
                    <td>${money(payment.amount, { minor: true })}</td>
                    <td>${App.esc(payment.status)}</td>
                    <td>${App.esc(App.fullDate(payment.createdAt))}</td>
                  </tr>`
                )
                .join('')}</tbody>
            </table></div>`
          : '<p class="admin-muted">No payments yet.</p>'
      }
      <p class="form-help">Payments are confirmed by an administrator, so no card details are collected in the app.</p>
    </section>`;
  }

  // ---------------------------------------------------------------------------
  // Learning catalogue
  // ---------------------------------------------------------------------------

  App.pages.learning = async function learning({ query }) {
    App.loading('Loading the learning section…');
    const tab = query.get('tab') || 'courses';

    if (tab === 'membership') {
      try {
        const html = await membershipPanel();
        App.render(html);
        document.title = 'Membership — Optical Community';
      } catch (error) {
        App.error(error.message, () => App.pages.learning({ query }));
      }
      return;
    }

    const params = new URLSearchParams();
    if (query.get('search')) params.set('search', query.get('search'));
    if (query.get('category')) params.set('category', query.get('category'));
    if (tab === 'enrolled' || tab === 'mine') params.set('tab', tab);

    let data;
    try {
      data = await App.api(`/api/courses?${params}`);
    } catch (error) {
      App.error(error.message, () => App.pages.learning({ query }));
      return;
    }
    const courses = data.courses || [];
    const showCreate = data.canTeach && tab !== 'enrolled';

    const html = `<div class="app-layout">
      <div class="app-feed">
        <div class="page-head">
          <h1>Learning</h1>
          <p>Optical courses, study materials, training programmes and live classes.</p>
        </div>
        ${tabs(tab, [
          { id: 'courses', label: 'Explore courses', href: '/learning' },
          { id: 'enrolled', label: 'My learning', href: '/learning?tab=enrolled' },
          ...(data.canTeach ? [{ id: 'mine', label: 'Courses I teach', href: '/learning?tab=mine' }] : []),
          { id: 'live', label: 'Live classes', href: '/live' },
          { id: 'membership', label: 'Membership', href: '/learning?tab=membership' }
        ])}
        ${
          tab === 'courses'
            ? `<form class="network-search" method="get" action="/learning" role="search">
                <div class="search-input">
                  <input type="search" name="search" value="${App.escAttr(
                    query.get('search') || ''
                  )}" placeholder="Search courses" aria-label="Search courses">
                </div>
                <select name="category" aria-label="Course category">
                  <option value="">All categories</option>
                  ${data.categories
                    .map(
                      (category) =>
                        `<option value="${App.escAttr(category)}"${
                          query.get('category') === category ? ' selected' : ''
                        }>${App.esc(category)}</option>`
                    )
                    .join('')}
                </select>
                <button class="btn btn-primary" type="submit">Search</button>
              </form>`
            : ''
        }
        ${
          courses.length
            ? `<div class="learning-grid">${courses.map(courseCard).join('')}</div>`
            : App.empty({
                icon: '🎓',
                title:
                  tab === 'enrolled'
                    ? 'You have not enrolled in a course yet'
                    : tab === 'mine'
                    ? 'You have not created a course yet'
                    : 'No courses published yet',
                text:
                  tab === 'mine'
                    ? 'Trainers and administrators can publish optical courses with lessons, materials and certificates.'
                    : 'Courses created by optical trainers will appear here.',
                action:
                  tab === 'enrolled'
                    ? '<a class="btn btn-secondary" href="/learning">Browse courses</a>'
                    : ''
              })
        }
        ${
          data.certificates && data.certificates.length
            ? `<h2 class="section-title">Your certificates</h2>
               <div class="learning-grid">${data.certificates
                 .map(
                   (certificate) => `<article class="course-card">
                      <div class="course-badges"><span class="course-badge">Certificate</span></div>
                      <h3>${App.esc(certificate.courseTitle)}</h3>
                      <p class="course-summary">Issued ${App.esc(App.fullDate(certificate.issuedAt))}</p>
                      <a class="btn btn-secondary btn-sm" href="/certificate/${encodeURIComponent(
                        certificate.code
                      )}">View certificate</a>
                      <a class="btn btn-secondary btn-sm" href="/api/certificates/${encodeURIComponent(
                        certificate.code
                      )}/pdf">Download PDF</a>
                    </article>`
                 )
                 .join('')}</div>`
            : ''
        }
      </div>
      <aside class="app-rail">
        ${
          showCreate
            ? `<section class="side-card rail-card">
                <h2>Teach on Optical Community</h2>
                <p>Create a course, add lessons and materials, then schedule a live class.</p>
                <button type="button" class="btn btn-primary btn-sm btn-block" data-new-course>Create a course</button>
              </section>`
            : ''
        }
        <section class="side-card rail-card">
          <h2>How learning works</h2>
          <ul class="plain-list">
            <li>Enrol in any course and work through its lessons at your own pace.</li>
            <li>Trainers can add notes, videos and downloadable materials.</li>
            <li>Complete every lesson to receive a verifiable certificate code.</li>
            <li>Join live classes for questions and discussion with the trainer.</li>
          </ul>
        </section>
      </aside>
    </div>`;

    App.render(html);
    document.title = 'Learning — Optical Community';
    App.COURSE_CATEGORIES = data.categories || App.COURSE_CATEGORIES || [];
    App.COURSE_LEVELS = data.levels || App.COURSE_LEVELS || ['Beginner', 'Intermediate', 'Advanced'];
    App.state.currency = App.state.currency || 'USD';

    document.querySelectorAll('[data-new-course]').forEach((button) =>
      button.addEventListener('click', () => courseModal())
    );
  };

  // ---------------------------------------------------------------------------
  // Course detail
  // ---------------------------------------------------------------------------

  App.pages.course = async function course({ params }) {
    App.loading('Loading the course…');
    let data;
    try {
      data = await App.api(`/api/courses/${params.id}`);
    } catch (error) {
      App.error(error.message, () => App.pages.course({ params }));
      return;
    }
    const item = data.course;
    const lessons = data.lessons || [];

    App.render(`<div class="app-layout">
      <div class="app-feed">
        <a class="back-link" href="/learning">← All courses</a>
        <article class="feed-card">
          <div class="page-head">
            <div class="course-badges">
              <span class="course-badge">${App.esc(item.category)}</span>
              <span class="course-badge">${App.esc(item.level)}</span>
              <span class="course-badge is-price">${App.esc(coursePrice(item))}</span>
              ${item.isPublished ? '' : '<span class="status-badge status-pending">Draft</span>'}
            </div>
            <h1>${App.esc(item.title)}</h1>
            <p>${App.esc(item.summary || '')}</p>
            <div class="course-instructor">
              ${App.avatar(item.instructor, 'app-avatar-sm')}
              <span>Trainer: <a href="/profile/${item.instructor.id}">${App.esc(item.instructor.name)}</a></span>
            </div>
          </div>
          <div class="job-detail-actions">
            ${
              item.canManage
                ? `<button type="button" class="btn btn-secondary" data-edit-course>Edit course</button>
                   <button type="button" class="btn btn-secondary" data-add-lesson>Add lesson</button>
                   <button type="button" class="btn btn-ghost" data-toggle-course>${item.isPublished ? 'Unpublish' : 'Publish'}</button>`
                : item.enrolled
                ? ''
                : item.canEnroll
                ? `<button type="button" class="btn btn-primary" data-enroll>Enrol in this course</button>`
                : item.membershipRequired
                ? `<a class="btn btn-secondary" href="/learning?tab=membership">Membership required</a>`
                : ''
            }
            ${
              data.certificate
                ? `<a class="btn btn-primary" href="/certificate/${encodeURIComponent(
                    data.certificate.code
                  )}">View certificate</a>`
                : ''
            }
          </div>
                      ${
              item.membershipRequired
                ? '<p class="qa-meta">An active paid membership is required before you can enrol in this course.</p>'
                : ''
            }
            ${
              item.enrolled && item.lessonCount
                ? `<div class="course-progress-block">
                  <div class="progress-track"><i class="w-${item.progress}"></i></div>
                  <span class="qa-meta">${item.completedLessons} of ${item.lessonCount} lessons complete · ${item.progress}%</span>
                </div>`
              : ''
          }
          ${item.description ? `<section class="job-section"><h2>About this course</h2><p class="pre-wrap">${App.esc(item.description)}</p></section>` : ''}
          <section class="job-section">
            <h2>Lessons</h2>
            ${
              lessons.length
                ? `<div class="lesson-list">${lessons
                    .map(
                      (lesson, index) => `<div class="lesson-row${lesson.completed ? ' is-done' : ''}">
                        <span class="lesson-kind">${App.esc(lesson.kind)}</span>
                        <div class="lesson-copy">
                          <strong>${index + 1}. ${App.esc(lesson.title)}</strong>
                          <span>${lesson.completed ? 'Completed' : 'Not completed yet'}</span>
                        </div>
                        ${item.canManage ? `<button type="button" class="btn btn-ghost btn-xs" data-move-lesson-up="${lesson.id}" ${index === 0 ? 'disabled' : ''} aria-label="Move lesson up">↑</button>
                        <button type="button" class="btn btn-ghost btn-xs" data-move-lesson-down="${lesson.id}" ${index === lessons.length - 1 ? 'disabled' : ''} aria-label="Move lesson down">↓</button>` : ''}
                        <button type="button" class="btn btn-secondary btn-xs" data-open-lesson="${lesson.id}">${lesson.completed ? 'Review' : 'Open'}</button>
                      </div>`
                    )
                    .join('')}</div>`
                : '<p class="admin-muted">This course has no lessons yet.</p>'
            }
          </section>
        </article>
      </div>
      <aside class="app-rail">
        <section class="side-card rail-card">
          <h2>Course information</h2>
          <ul class="plain-list">
            <li>${lessons.length} lesson${lessons.length === 1 ? '' : 's'}</li>
            <li>${item.enrollmentCount} enrolled</li>
            <li>Certificate after every lesson is complete</li>
            <li>Trainer: ${App.esc(item.instructor.name)}</li>
          </ul>
          <a class="rail-link" href="/live">See live classes</a>
        </section>
      </aside>
    </div>`);
    document.title = `${item.title} — Optical Community`;

    const apply = () => App.pages.course({ params });
    document.querySelectorAll('[data-open-lesson]').forEach((button) =>
      button.addEventListener('click', () => {
        const lesson = lessons.find((entry) => entry.id === Number(button.dataset.openLesson));
        if (lesson) {
          lessonModal(lesson, {
            enrolled: item.enrolled,
            canManage: item.canManage,
            courseId: item.id
          });
        }
      })
    );
    document.querySelectorAll('[data-move-lesson-up], [data-move-lesson-down]').forEach((button) => {
      button.addEventListener('click', async () => {
        const lessonId = Number(button.dataset.moveLessonUp || button.dataset.moveLessonDown);
        const direction = button.hasAttribute('data-move-lesson-up') ? -1 : 1;
        const currentIndex = lessons.findIndex((entry) => entry.id === lessonId);
        const targetIndex = currentIndex + direction;
        if (currentIndex < 0 || targetIndex < 0 || targetIndex >= lessons.length) return;
        const ordered = lessons.map((entry) => entry.id);
        [ordered[currentIndex], ordered[targetIndex]] = [ordered[targetIndex], ordered[currentIndex]];
        const controls = document.querySelectorAll('[data-move-lesson-up], [data-move-lesson-down]');
        controls.forEach((control) => { control.disabled = true; });
        try {
          await App.api(`/api/courses/${item.id}/lessons/order`, {
            method: 'PATCH',
            body: { lessonIds: ordered }
          });
          apply();
        } catch (error) {
          App.toast(error.message || 'Could not reorder lessons.', 'error');
          apply();
        }
      });
    });
    const enroll = document.querySelector('[data-enroll]');
    if (enroll) {
      enroll.addEventListener('click', async () => {
        enroll.disabled = true;
        try {
          await App.api(`/api/courses/${item.id}/enroll`, { method: 'POST', body: {} });
          App.toast('You are enrolled. Open a lesson to start learning.');
          App.reloadRoute();
        } catch (error) {
          App.toast(error.message, 'error');
          enroll.disabled = false;
        }
      });
    }
    const edit = document.querySelector('[data-edit-course]');
    if (edit) edit.addEventListener('click', () => courseModal(item));
    const addLesson = document.querySelector('[data-add-lesson]');
    if (addLesson) addLesson.addEventListener('click', () => lessonFormModal(item.id));
    const toggle = document.querySelector('[data-toggle-course]');
    if (toggle) {
      toggle.addEventListener('click', async () => {
        toggle.disabled = true;
        try {
          await App.api(`/api/courses/${item.id}`, {
            method: 'PATCH',
            body: { isPublished: !item.isPublished }
          });
          App.toast(item.isPublished ? 'Course unpublished.' : 'Course published.');
          apply();
        } catch (error) {
          App.toast(error.message, 'error');
          toggle.disabled = false;
        }
      });
    }
  };

  // ---------------------------------------------------------------------------
  // Live classes
  // ---------------------------------------------------------------------------

  function liveCard(item) {
    const scheduled = App.fullDate(item.scheduledAt);
    const time = new Date(item.scheduledAt).toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit'
    });
    return `<article class="live-card">
      <div class="live-card-main">
        ${item.isLive ? '<span class="live-flag"><i></i>Live now</span>' : ''}
        <h3><a href="/live/${item.id}">${App.esc(item.title)}</a></h3>
        <div class="live-meta">
          <span>${App.esc(scheduled)} · ${App.esc(time)}</span>
          <span>${item.durationMinutes} minutes</span>
          <span>${App.esc(item.trainer.name)}</span>
          ${item.courseTitle ? `<span>${App.esc(item.courseTitle)}</span>` : ''}
          <span>${item.attendeeCount} joined</span>
        </div>
        ${
          item.status === 'ended' || item.recordingUrl
            ? `<p class="qa-meta">${item.recordingUrl ? 'Recording available' : 'Class ended'}</p>`
            : ''
        }
      </div>
      <div>
        <a class="btn btn-primary btn-sm" href="/live/${item.id}">${
          item.isLive ? 'Join class' : item.status === 'ended' ? 'Open class' : 'View class'
        }</a>
      </div>
    </article>`;
  }

  function localDateTimeInput(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (number) => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
      date.getHours()
    )}:${pad(date.getMinutes())}`;
  }

  function liveClassModal(courses, liveClass = null) {
    const editing = Boolean(liveClass);
    const dialog = App.modal(`
      <div class="oc-modal-head">
        <h2>${editing ? 'Edit live class' : 'Schedule a live class'}</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <form data-live-form>
        <label class="field"><span class="field-label">Class title</span>
          <input name="title" maxlength="140" required value="${editing ? App.escAttr(liveClass.title) : ''}" placeholder="e.g. Contact lens fitting workshop">
        </label>
        <div class="form-grid">
          <label class="field"><span class="field-label">Date and time</span>
            <input type="datetime-local" name="scheduledAt" required value="${editing ? App.escAttr(localDateTimeInput(liveClass.scheduledAt)) : ''}">
          </label>
          ${
            editing
              ? `<label class="field"><span class="field-label">Duration (minutes)</span>
                  <input type="number" value="${liveClass.durationMinutes}" disabled>
                </label>`
              : `<label class="field"><span class="field-label">Duration (minutes)</span>
                  <input type="number" name="durationMinutes" min="15" max="480" value="60" required>
                </label>`
          }
        </div>
        ${
          editing
            ? `<label class="field"><span class="field-label">Related course</span>
                <input type="text" value="${App.escAttr(liveClass.courseTitle || 'No course')}" disabled>
              </label>`
            : `<label class="field"><span class="field-label">Related course (optional)</span>
                <select name="courseId">
                  <option value="">No course</option>
                  ${courses
                    .map((course) => `<option value="${course.id}">${App.esc(course.title)}</option>`)
                    .join('')}
                </select>
              </label>`
        }
        <label class="field"><span class="field-label">Meeting link (optional)</span>
          <input type="url" name="meetingUrl" placeholder="${editing ? 'Leave blank to keep the current video room' : 'https://…'}">
        </label>
        <label class="field"><span class="field-label">Description</span>
          <textarea name="description" rows="3" maxlength="3000">${editing ? App.esc(liveClass.description) : ''}</textarea>
        </label>
        <p class="form-help">${
          editing
            ? 'Leave the meeting link blank to keep the current video room. Status, duration, course and existing attendance, chat and questions stay the same.'
            : 'Leave the meeting link blank and a video room is created automatically. Students join from the class page and can ask questions in the chat.'
        }</p>
        <div class="oc-modal-actions">
          <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
          <button type="submit" class="btn btn-primary">${editing ? 'Save changes' : 'Schedule class'}</button>
        </div>
      </form>
    `);
    if (!dialog) return;
    const form = dialog.querySelector('[data-live-form]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        if (editing) {
          const body = {
            title: form.title.value.trim(),
            description: form.description.value.trim(),
            meetingUrl: form.meetingUrl.value.trim(),
            scheduledAt: new Date(form.scheduledAt.value).toISOString()
          };
          await App.api(`/api/live-classes/${liveClass.id}`, { method: 'PATCH', body });
          App.closeModal();
          App.toast('Live class updated.');
          if (document.querySelector('[data-live-panels]')) {
            await loadLiveRoom(liveClass.id);
          } else {
            App.reloadRoute();
          }
          return;
        }
        const body = {};
        new FormData(form).forEach((value, key) => {
          body[key] = typeof value === 'string' ? value.trim() : value;
        });
        if (body.scheduledAt) body.scheduledAt = new Date(body.scheduledAt).toISOString();
        const data = await App.api('/api/live-classes', { method: 'POST', body });
        App.closeModal();
        App.toast('Live class scheduled.');
        window.location.assign(`/live/${data.liveClass.id}`);
      } catch (error) {
        App.toast(error.message, 'error');
        button.disabled = false;
      }
    });
  }

  App.pages.live = async function live({ query }) {
    App.loading('Loading live classes…');
    const tab = query.get('tab') || 'upcoming';
    let data;
    try {
      data = await App.api(`/api/live-classes?tab=${encodeURIComponent(tab)}`);
    } catch (error) {
      App.error(error.message, () => App.pages.live({ query }));
      return;
    }
    const classes = data.classes || [];
    let courses = [];
    if (data.canTeach) {
      try {
        const mine = await App.api('/api/courses?tab=mine');
        courses = mine.courses || [];
      } catch {
        courses = [];
      }
    }

    App.render(`<div class="app-layout">
      <div class="app-feed">
        <div class="page-head">
          <h1>Live classes</h1>
          <p>Join optical training sessions, ask questions and watch recordings.</p>
        </div>
        ${tabs(tab, [
          { id: 'upcoming', label: 'Upcoming', href: '/live' },
          { id: 'past', label: 'Past and recordings', href: '/live?tab=past' },
          ...(data.canTeach ? [{ id: 'mine', label: 'My classes', href: '/live?tab=mine' }] : []),
          { id: 'courses', label: 'Courses', href: '/learning' }
        ])}
        ${
          classes.length
            ? `<div class="live-list">${classes.map(liveCard).join('')}</div>`
            : App.empty({
                icon: '🎥',
                title: tab === 'past' ? 'No past classes yet' : 'No live classes scheduled',
                text:
                  tab === 'mine'
                    ? 'Schedule a class and your students can join from here.'
                    : 'Trainers will announce upcoming sessions here.'
              })
        }
      </div>
      <aside class="app-rail">
        ${
          data.canTeach
            ? `<section class="side-card rail-card">
                <h2>Teach a live class</h2>
                <p>Run a session with live chat and student questions. Recordings can be shared afterwards.</p>
                <button type="button" class="btn btn-primary btn-sm btn-block" data-new-live>Schedule a class</button>
              </section>`
            : ''
        }
        <section class="side-card rail-card">
          <h2>Joining a class</h2>
          <p>Open the class page, press Join, and the video room opens in a new tab. Chat and questions stay inside Optical Community.</p>
        </section>
      </aside>
    </div>`);
    document.title = 'Live classes — Optical Community';
    const button = document.querySelector('[data-new-live]');
    if (button) button.addEventListener('click', () => liveClassModal(courses));
  };

  function trainerStatusActions(status) {
    if (status === 'scheduled') {
      return [
        { status: 'live', label: 'Start class' },
        { status: 'cancelled', label: 'Cancel class' }
      ];
    }
    if (status === 'live') {
      return [
        { status: 'ended', label: 'End class' },
        { status: 'cancelled', label: 'Cancel class' }
      ];
    }
    return [];
  }

  function renderLivePanels(container, data) {
    const item = data.liveClass;
    container.innerHTML = `
      <section class="live-stage">
        <div>
          ${item.isLive ? '<span class="live-flag"><i></i>Live now</span>' : ''}
          <h1>${App.esc(item.title)}</h1>
          <p>${App.esc(App.fullDate(item.scheduledAt))} · ${item.durationMinutes} minutes</p>
          <p>Trainer: ${App.esc(item.trainer.name)}${item.courseTitle ? ` · ${App.esc(item.courseTitle)}` : ''}</p>
        </div>
        ${item.description ? `<p>${App.esc(item.description)}</p>` : ''}
        <div class="live-stage-actions">
          ${
            item.status === 'cancelled'
              ? '<span class="status-badge status-danger">Cancelled</span>'
              : item.status === 'ended'
              ? '<span class="status-badge status-muted">Ended</span>'
              : `<button type="button" class="btn btn-secondary" data-join-live="${item.id}">${
                  data.attending ? 'Rejoin video room' : 'Join video room'
                }</button>`
          }
          ${
            item.recordingUrl
              ? `<a class="btn btn-secondary" href="${App.escAttr(item.recordingUrl)}" target="_blank" rel="noopener noreferrer">Watch recording</a>`
              : ''
          }
          ${
            item.canManage
              ? `${item.status === 'scheduled' ? '<button type="button" class="btn btn-secondary" data-live-edit>Edit class</button>' : ''}
                 ${trainerStatusActions(item.status)
                  .map(
                    (action) =>
                      `<button type="button" class="btn btn-secondary" data-live-status="${action.status}">${action.label}</button>`
                  )
                  .join('')}
                 <button type="button" class="btn btn-secondary" data-live-recording>Set recording link</button>`
              : ''
          }
        </div>
      </section>
      <section class="feed-card">
        <div class="chat-panel-head"><h2>Live chat</h2><span class="qa-meta">${item.attendeeCount} joined</span></div>
        <div class="live-chat-list" data-live-chat>
          ${
            data.chat.length
              ? data.chat
                  .map(
                    (message) => `<div class="live-chat-item"><strong>${App.esc(
                      message.author.name
                    )}</strong>${App.esc(message.body)}</div>`
                  )
                  .join('')
              : '<p class="chat-empty">No chat messages yet.</p>'
          }
        </div>
        ${
          item.status === 'ended' || item.status === 'cancelled'
            ? '<p class="chat-empty">This class has ended.</p>'
            : `<form class="chat-composer" data-live-chat-form>
                <input type="text" name="body" maxlength="1000" placeholder="Message the class…" aria-label="Message the class" autocomplete="off">
                <button class="btn btn-primary btn-sm" type="submit">Send</button>
              </form>`
        }
      </section>
      <section class="feed-card">
        <div class="chat-panel-head"><h2>Questions</h2><span class="qa-meta">${data.questions.length} asked</span></div>
        <div class="qa-list" data-live-questions>
          ${
            data.questions.length
              ? data.questions
                  .map(
                    (question) => `<article class="qa-item">
                      <p>${App.esc(question.question)}</p>
                      <span class="qa-meta">${App.esc(question.asker.name)} · ${App.esc(
                      App.timeAgo(question.createdAt)
                    )}</span>
                      ${
                        question.answer
                          ? `<div class="qa-answer"><strong>Trainer:</strong> ${App.esc(question.answer)}</div>`
                          : question.canAnswer
                          ? `<div class="qa-answer"><form data-answer-form data-question-id="${question.id}">
                              <input type="text" name="answer" maxlength="2000" placeholder="Answer this question" aria-label="Answer question">
                              <button class="btn btn-primary btn-xs" type="submit">Answer</button>
                            </form></div>`
                          : '<p class="qa-meta">Awaiting a trainer answer.</p>'
                      }
                    </article>`
                  )
                  .join('')
              : '<p class="chat-empty">No questions yet.</p>'
          }
        </div>
        ${
          item.status === 'ended' || item.status === 'cancelled'
            ? ''
            : `<form class="chat-composer" data-live-question-form>
                <input type="text" name="question" maxlength="1000" placeholder="Ask the trainer a question…" aria-label="Ask a question" autocomplete="off">
                <button class="btn btn-primary btn-sm" type="submit">Ask</button>
              </form>`
        }
      </section>`;
    const editButton = container.querySelector('[data-live-edit]');
    if (editButton) {
      editButton.addEventListener('click', () => liveClassModal([], item));
    }
  }

  async function loadLiveRoom(id) {
    const data = await App.api(`/api/live-classes/${id}`);
    const container = document.querySelector('[data-live-panels]');
    if (!container) return data;

    // Keep anything the member is typing when the poll re-renders the room.
    const active = document.activeElement;
    const oldChat = container.querySelector('[data-live-chat-form] input');
    const oldQuestion = container.querySelector('[data-live-question-form] input');
    const chatValue = oldChat ? oldChat.value : '';
    const questionValue = oldQuestion ? oldQuestion.value : '';
    const chatFocused = Boolean(oldChat && active === oldChat);
    const questionFocused = Boolean(oldQuestion && active === oldQuestion);

    renderLivePanels(container, data);

    const newChat = container.querySelector('[data-live-chat-form] input');
    const newQuestion = container.querySelector('[data-live-question-form] input');
    if (newChat && chatValue) newChat.value = chatValue;
    if (newQuestion && questionValue) newQuestion.value = questionValue;
    if (chatFocused && newChat) newChat.focus();
    if (questionFocused && newQuestion) newQuestion.focus();

    const chatList = container.querySelector('[data-live-chat]');
    if (chatList) chatList.scrollTop = chatList.scrollHeight;
    return data;
  }

  App.pages.liveClass = async function liveClass({ params }) {
    App.loading('Loading the class…');
    App.render(`<div class="app-feed">
      <a class="back-link" href="/live">← All live classes</a>
      <div data-live-panels>
        <div class="app-loading"><span class="spinner spinner-dark" aria-hidden="true"></span><span>Loading the class…</span></div>
      </div>
    </div>`);
    try {
      await loadLiveRoom(params.id);
    } catch (error) {
      App.error(error.message, () => App.pages.liveClass({ params }));
      return;
    }
    document.title = 'Live class — Optical Community';
    if (livePoll) window.clearInterval(livePoll);
    livePoll = window.setInterval(() => {
      if (document.hidden) return;
      if (!document.querySelector('[data-live-panels]')) {
        window.clearInterval(livePoll);
        livePoll = null;
        return;
      }
      loadLiveRoom(params.id).catch(() => {});
    }, 8000);
  };

  // ---------------------------------------------------------------------------
  // Certificates
  // ---------------------------------------------------------------------------

  App.pages.certificate = async function certificate({ params }) {
    App.loading('Loading certificate…');
    let data;
    try {
      data = await App.api(`/api/certificates/${encodeURIComponent(params.code)}`);
    } catch (error) {
      App.error(error.message, () => App.pages.certificate({ params }));
      return;
    }
    const certificate = data.certificate;
    App.render(`<div class="narrow-layout">
      <a class="back-link" href="/learning?tab=enrolled">← Back to learning</a>
      <div class="certificate-card">
        <div class="certificate-seal" aria-hidden="true">OC</div>
        <p class="qa-meta">Optical Community · Certificate of completion</p>
        <h1>${App.esc(certificate.courseTitle)}</h1>
        <p class="qa-meta">${App.esc(certificate.category)}</p>
        <p class="certificate-name">${App.esc(certificate.recipientName)}</p>
        <p>has completed this course on Optical Community.</p>
        <p class="qa-meta">Issued ${App.esc(App.fullDate(certificate.issuedAt))}</p>
        <span class="certificate-code">${App.esc(certificate.code)}</span>
      </div>
      <div class="oc-modal-actions" style="justify-content:center;">
        <a class="btn btn-primary" href="/api/certificates/${encodeURIComponent(certificate.code)}/pdf">Download PDF</a>
      </div>
      <p class="form-help">Only the certificate owner and administrators can verify this certificate with the code above.</p>
    </div>`);
    document.title = `Certificate — ${certificate.courseTitle}`;
  };

  // ---------------------------------------------------------------------------
  // My job applications
  // ---------------------------------------------------------------------------

  function applicationBadge(status) {
    const map = {
      submitted: ['status-pending', 'Application received'],
      shortlisted: ['status-verified', 'Shortlisted'],
      accepted: ['status-verified', 'Accepted'],
      rejected: ['status-muted', 'Not selected']
    };
    const [className, label] = map[status] || ['status-muted', status];
    return `<span class="status-badge ${className}">${App.esc(label)}</span>`;
  }

  App.pages.applications = async function applications() {
    App.loading('Loading your applications…');
    let data;
    try {
      data = await App.api('/api/applications/mine');
    } catch (error) {
      App.error(error.message, () => App.pages.applications());
      return;
    }
    const applications = data.applications || [];
    App.render(`<div class="narrow-layout">
      <div class="page-head">
        <h1>My job applications</h1>
        <p>Track every optical vacancy you have applied for.</p>
      </div>
      ${
        applications.length
          ? `<div class="live-list">${applications
              .map(
                (application) => `<article class="live-card">
                  <div class="live-card-main">
                    <h3><a href="/jobs/${application.jobId}">${App.esc(application.jobTitle)}</a></h3>
                    <div class="live-meta">
                      <span>${App.esc(application.companyName)}</span>
                      <span>Applied ${App.esc(App.fullDate(application.createdAt))}</span>
                    </div>
                    ${application.note ? `<p class="course-summary">Your note: ${App.esc(application.note)}</p>` : ''}
                    <p class="course-summary resume-summary">${
                      application.resume
                        ? `Resume: <a href="${App.escAttr(application.resume.url)}" download>${App.esc(
                            application.resume.name
                          )}</a>`
                        : 'No resume attached'
                    }</p>
                    ${
                      (application.answers || []).length
                        ? `<div class="job-answer-list application-answers">${application.answers
                            .map(
                              (answer) =>
                                `<div class="application-answer"><strong>${App.esc(answer.label)}</strong><p class="pre-wrap">${App.esc(
                                  answer.answer || '—'
                                )}</p></div>`
                            )
                            .join('')}</div>`
                        : ''
                    }
                  </div>
                  <div>${applicationBadge(application.status)}</div>
                </article>`
              )
              .join('')}</div>`
          : App.empty({
              icon: '💼',
              title: 'No applications yet',
              text: 'Browse verified optical jobs and apply directly from the job page.',
              action: '<a class="btn btn-primary" href="/jobs">Browse jobs</a>'
            })
      }
      <p class="form-help">Employers can view your profile, headline, skills and contact details when you apply.</p>
    </div>`);
    document.title = 'My job applications — Optical Community';
  };

  // ---------------------------------------------------------------------------
  // Delegated interactions
  // ---------------------------------------------------------------------------

  document.addEventListener('submit', async (event) => {
    const chatForm = event.target.closest('[data-live-chat-form]');
    if (chatForm) {
      event.preventDefault();
      const input = chatForm.querySelector('[name="body"]');
      const body = input.value.trim();
      if (!body) return;
      const id = window.location.pathname.split('/').filter(Boolean).pop();
      try {
        await App.api(`/api/live-classes/${id}/chat`, { method: 'POST', body: { body } });
        input.value = '';
        await loadLiveRoom(id);
      } catch (error) {
        App.toast(error.message, 'error');
      }
      return;
    }

    const questionForm = event.target.closest('[data-live-question-form]');
    if (questionForm) {
      event.preventDefault();
      const input = questionForm.querySelector('[name="question"]');
      const question = input.value.trim();
      if (question.length < 5) {
        App.toast('Write your question in at least 5 characters.', 'error');
        return;
      }
      const id = window.location.pathname.split('/').filter(Boolean).pop();
      try {
        await App.api(`/api/live-classes/${id}/questions`, { method: 'POST', body: { question } });
        input.value = '';
        App.toast('Question sent to the trainer.');
        await loadLiveRoom(id);
      } catch (error) {
        App.toast(error.message, 'error');
      }
      return;
    }

    const answerForm = event.target.closest('[data-answer-form]');
    if (answerForm) {
      event.preventDefault();
      const input = answerForm.querySelector('[name="answer"]');
      const answer = input.value.trim();
      if (!answer) return;
      const id = window.location.pathname.split('/').filter(Boolean).pop();
      try {
        await App.api(
          `/api/live-classes/${id}/questions/${answerForm.dataset.questionId}`,
          { method: 'PATCH', body: { answer } }
        );
        await loadLiveRoom(id);
      } catch (error) {
        App.toast(error.message, 'error');
      }
    }
  });

  document.addEventListener('click', async (event) => {
    const subscribe = event.target.closest('[data-subscribe]');
    if (subscribe) {
      subscribe.disabled = true;
      try {
        const data = await App.api('/api/subscription/subscribe', {
          method: 'POST',
          body: { plan: subscribe.dataset.subscribe }
        });
        App.toast(
          data.message || 'Your plan was updated.',
          data.message ? 'success' : 'success'
        );
        App.reloadRoute();
      } catch (error) {
        App.toast(error.message, 'error');
        subscribe.disabled = false;
      }
      return;
    }

    const join = event.target.closest('[data-join-live]');
    if (join) {
      join.disabled = true;
      try {
        const data = await App.api(`/api/live-classes/${join.dataset.joinLive}/join`, {
          method: 'POST',
          body: {}
        });
        if (data.meetingUrl) {
          window.open(data.meetingUrl, '_blank', 'noopener');
        } else {
          App.toast('The trainer has not added a video room yet.', 'error');
        }
        join.disabled = false;
        await loadLiveRoom(join.dataset.joinLive);
      } catch (error) {
        App.toast(error.message, 'error');
        join.disabled = false;
      }
      return;
    }

    const statusButton = event.target.closest('[data-live-status]');
    if (statusButton) {
      statusButton.disabled = true;
      const id = window.location.pathname.split('/').filter(Boolean).pop();
      const nextStatus = statusButton.dataset.liveStatus;
      try {
        await App.api(`/api/live-classes/${id}`, {
          method: 'PATCH',
          body: { status: nextStatus }
        });
        App.toast(
          nextStatus === 'live'
            ? 'Class started.'
            : nextStatus === 'ended'
            ? 'Class ended.'
            : nextStatus === 'cancelled'
            ? 'Class cancelled.'
            : 'Class updated.'
        );
        await loadLiveRoom(id);
      } catch (error) {
        App.toast(error.message, 'error');
        statusButton.disabled = false;
      }
      return;
    }

    const recording = event.target.closest('[data-live-recording]');
    if (recording) {
      const dialog = App.modal(`
        <div class="oc-modal-head">
          <h2>Recording link</h2>
          <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
        </div>
        <form data-recording-form>
          <label class="field"><span class="field-label">Recording URL</span>
            <input type="url" name="recordingUrl" required placeholder="https://…">
          </label>
          <p class="form-help">Students can watch the recording from the class page after it ends.</p>
          <div class="oc-modal-actions">
            <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
            <button type="submit" class="btn btn-primary">Save link</button>
          </div>
        </form>
      `);
      if (!dialog) return;
      const form = dialog.querySelector('[data-recording-form]');
      form.addEventListener('submit', async (submitEvent) => {
        submitEvent.preventDefault();
        const id = window.location.pathname.split('/').filter(Boolean).pop();
        try {
          await App.api(`/api/live-classes/${id}`, {
            method: 'PATCH',
            body: { recordingUrl: form.recordingUrl.value.trim() }
          });
          App.closeModal();
          App.toast('Recording link saved.');
          await loadLiveRoom(id);
        } catch (error) {
          App.toast(error.message, 'error');
        }
      });
    }
  });

  window.addEventListener('beforeunload', () => {
    if (livePoll) window.clearInterval(livePoll);
  });
})();
