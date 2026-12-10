'use strict';

/* Home feed, post composer and notifications pages. */

(function () {
  const App = window.OCApp;
  if (!App) return;

  const icon = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1V10Z"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    briefcase: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 12h18M12 12v3"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.89a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z"/></svg>',
    create: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M12 8v8M8 12h8"/></svg>',
    dashboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>'
  };

  App.icons = icon;

  function profileSidebar(user, counts) {
    return `<aside class="app-sidebar">
      <section class="side-card profile-mini">
        <div class="profile-mini-cover"></div>
        <a class="profile-mini-body" href="/profile">
          ${App.avatar(user, 'app-avatar-lg')}
          <strong>${App.esc(user.name)}</strong>
          <span class="profile-mini-role">${App.esc(user.roleLabel || App.roleLabel(user.role))}</span>
          ${user.headline ? `<span class="profile-mini-headline">${App.esc(user.headline)}</span>` : ''}
          ${user.location ? `<span class="profile-mini-location">${App.esc(user.location)}</span>` : ''}
        </a>
        <dl class="profile-mini-stats">
          <div><dt>Connections</dt><dd>${counts.connections || 0}</dd></div>
          <div><dt>Invitations</dt><dd>${counts.incoming || 0}</dd></div>
        </dl>
        <a class="side-link" href="/profile">View profile ${icon.arrow}</a>
        ${user.isAdmin ? `<a class="side-link" href="/admin">${icon.settings} Admin dashboard</a>` : ''}
      </section>

      <nav class="side-card side-nav" aria-label="Shortcuts">
        <a href="/network">${icon.users}<span>My Network</span><b>${counts.incoming ? counts.incoming : ''}</b></a>
        <a href="/jobs">${icon.briefcase}<span>Jobs</span></a>
        <a href="/notifications">${icon.bell}<span>Notifications</span></a>
        <a href="/create">${icon.create}<span>Create post</span></a>
        <a href="/dashboard">${icon.dashboard}<span>Dashboard</span></a>
        <a href="/settings">${icon.settings}<span>Settings</span></a>
      </nav>

      <p class="side-footnote">Optical Community · Professional network for the optical industry</p>
    </aside>`;
  }

  function composerCard(user) {
    return `<section class="feed-card composer" data-composer>
      <div class="composer-top">
        ${App.avatar(user, 'app-avatar-md')}
        <button type="button" class="composer-trigger" data-composer-open>Start a post in the Optical Community…</button>
      </div>
      <div class="composer-actions">
        <button type="button" data-composer-open>${icon.image}<span>Photo</span></button>
        <a href="/create">${icon.arrow}<span>Full editor</span></a>
      </div>
      <form class="composer-form" data-post-form hidden>
        <label class="sr-only" for="composerText">Write a post</label>
        <textarea id="composerText" name="content" rows="4" maxlength="3000" placeholder="Share an update, ask a clinical question, or celebrate a milestone…"></textarea>
        <div class="composer-preview" data-image-preview hidden>
          <img alt="Selected image preview">
          <button type="button" class="image-remove" data-remove-image aria-label="Remove image">×</button>
        </div>
        <div class="composer-foot">
          <label class="composer-attach" title="Add a photo">
            ${icon.image}<span>Add photo</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" data-image-input hidden>
          </label>
          <span class="composer-count" data-char-count>0 / 3000</span>
          <div class="composer-buttons">
            <button type="button" class="btn btn-ghost btn-sm" data-composer-cancel>Cancel</button>
            <button type="submit" class="btn btn-primary btn-sm">Post</button>
          </div>
        </div>
      </form>
    </section>`;
  }

  function samplePreview() {
    return `<section class="sample-preview" aria-label="Sample community post preview">
      <div class="sample-label"><span>Preview</span> Example of a community post — sample content, not a real member</div>
      <article class="sample-card">
        <div class="sample-head">
          <span class="app-avatar app-avatar-md sample-avatar">AO</span>
          <div>
            <strong>Amara Okafor</strong>
            <span>Optometrist · Nairobi, Kenya</span>
            <span class="post-time">2h</span>
          </div>
        </div>
        <p>Just finished a paediatric refraction workshop with 18 community health workers. Screening children early changes outcomes for years. Happy to share the checklist we used — comment if you would like a copy.</p>
        <div class="sample-reactions">42 reactions · 9 comments</div>
      </article>
      <p class="sample-note">This preview is shown so the feed is never empty. Once members post, real community updates replace it.</p>
    </section>`;
  }

  function rightRail(people) {
    const suggestions = people.slice(0, 4);
    return `<aside class="app-rail">
      <section class="side-card rail-card">
        <div class="rail-head"><h2>People to connect with</h2><a href="/network">See all</a></div>
        <ul class="people-mini">
          ${
            suggestions.length
              ? suggestions
                  .map(
                    (person) => `<li>
                      <a class="people-mini-link" href="/profile/${person.id}">
                        ${App.avatar(person, 'app-avatar-sm')}
                        <span><strong>${App.esc(person.name)}</strong><small>${App.esc(person.headline || person.roleLabel)}</small></span>
                      </a>
                      <button type="button" class="mini-connect" data-connect="${person.id}">Connect</button>
                    </li>`
                  )
                  .join('')
              : `<li class="rail-empty">No other members yet. Invite a colleague to join you.</li>`
          }
        </ul>
      </section>

      <section class="side-card rail-card rail-jobs">
        <div class="rail-head"><h2>Optical careers</h2><a href="/jobs">Jobs</a></div>
        <p>Verified roles from approved optical employers.</p>
        <a class="btn btn-secondary btn-sm btn-block" href="/jobs">Browse jobs</a>
      </section>

      <section class="side-card rail-card rail-guidelines">
        <h2>Community guidelines</h2>
        <p>Protect patient privacy and keep posts professional.</p>
        <a class="rail-link" href="/settings">Manage your settings</a>
      </section>
      <p class="side-footnote">© <span data-current-year></span> Optical Community</p>
    </aside>`;
  }

  function feedShell(user, counts, people) {
    const roleLabel = (window.OCRole && window.OCRole.label) ? window.OCRole.label(user.role) : (user.roleLabel || App.roleLabel(user.role));
    const roleConfig = window.OCRole ? window.OCRole.config(user.role) : null;
    const actions = (roleConfig && Array.isArray(roleConfig.actions) && roleConfig.actions.length)
      ? roleConfig.actions
      : [
          { label: 'My Network', hint: 'Connect with peers', href: '/network' },
          { label: 'Jobs', hint: 'Open roles', href: '/jobs' },
          { label: 'Messages', hint: 'Chat', href: '/messages' },
          { label: 'Notifications', hint: 'Alerts', href: '/notifications' }
        ];
    return `<div class="app-layout">
      ${profileSidebar(user, counts)}
      <div class="app-feed">
        <section class="feed-card feed-section" aria-labelledby="homeRoleTitle">
          <div class="section-head-row"><h2 id="homeRoleTitle">Role</h2></div>
          <p class="profile-mini-role" style="font-size:1rem;font-weight:600;">${App.esc(roleLabel)}</p>
        </section>
        <section class="feed-card feed-section" aria-labelledby="homeQuickActionsTitle">
          <div class="section-head-row"><h2 id="homeQuickActionsTitle">Actions</h2></div>
          <ul class="role-actions">
            ${actions.map((a) => `<li><a href="${App.escAttr(a.href)}"><strong>${App.esc(a.label)}</strong><span>${App.esc(a.hint || '')}</span></a></li>`).join('')}
          </ul>
        </section>
        <section class="feed-card feed-section" aria-labelledby="homePostsTitle">
          <div class="section-head-row"><h2 id="homePostsTitle">Feed</h2><a href="/create">New post</a></div>
          <div class="feed" data-home-posts>
            <div class="app-loading"><span class="spinner spinner-dark" aria-hidden="true"></span><span>Loading posts…</span></div>
          </div>
        </section>
      </div>
      ${rightRail(people)}
    </div>
    <a class="app-fab" href="/create" aria-label="Create a post">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
    </a>`;
  }
  async function loadFeed(container, { author, showSample = true, emptyText } = {}) {
    const limit = 10;
    let before = null;
    let done = false;

    async function page() {
      const params = new URLSearchParams({ limit: String(limit) });
      if (before) params.set('before', String(before));
      if (author) params.set('author', String(author));
      const data = await App.api(`/api/posts?${params}`);
      const posts = data.posts || [];
      if (!posts.length && !before) {
        if (showSample) {
          container.innerHTML = samplePreview();
        } else {
          container.innerHTML = App.empty({
            icon: '✍',
            title: emptyText || 'No posts yet',
            text: author ? 'Posts from this member will appear here.' : 'Be the first to share an update.'
          });
        }
        done = true;
        return;
      }
      if (before) {
        const loader = container.querySelector('[data-load-more-wrap]');
        if (loader) loader.remove();
      }
      const html = posts.map((post) => App.postCard(post)).join('');
      container.insertAdjacentHTML('beforeend', html);
      if (posts.length < limit || !data.nextBefore) {
        done = true;
      } else {
        before = data.nextBefore;
        container.insertAdjacentHTML(
          'beforeend',
          '<div class="load-more-wrap" data-load-more-wrap><button type="button" class="btn btn-secondary" data-load-more>Load more posts</button></div>'
        );
      }
    }

    container.innerHTML = '';
    await page();
    container.addEventListener('click', async (event) => {
      if (!event.target.closest('[data-load-more]')) return;
      const button = event.target.closest('[data-load-more]');
      button.disabled = true;
      try {
        await page();
      } catch (error) {
        App.toast(error.message, 'error');
      }
    });
    return { done };
  }

  App.loadFeed = loadFeed;
  App.loadSidebarData = loadSidebarData;

  function setupComposer() {
    const composer = document.querySelector('[data-composer]');
    if (!composer) return;
    const form = composer.querySelector('[data-post-form]');
    const textarea = form.querySelector('textarea');
    const preview = form.querySelector('[data-image-preview]');
    const image = preview.querySelector('img');
    const fileInput = form.querySelector('[data-image-input]');
    let imageData = '';

    function open() {
      form.hidden = false;
      composer.querySelector('.composer-top').hidden = true;
      composer.querySelector('.composer-actions').hidden = true;
      textarea.focus();
    }

    function reset() {
      form.reset();
      form.hidden = true;
      imageData = '';
      preview.hidden = true;
      composer.querySelector('.composer-top').hidden = false;
      composer.querySelector('.composer-actions').hidden = false;
      form.querySelector('[data-char-count]').textContent = '0 / 3000';
      const submit = form.querySelector('[type="submit"]');
      if (submit) submit.disabled = false;
    }

    composer.querySelectorAll('[data-composer-open]').forEach((button) =>
      button.addEventListener('click', open)
    );
    form.querySelector('[data-composer-cancel]').addEventListener('click', reset);
    textarea.addEventListener('input', () => {
      form.querySelector('[data-char-count]').textContent = `${textarea.value.length} / 3000`;
    });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        imageData = await App.readImage(file, 1600);
        image.src = imageData;
        preview.hidden = false;
      } catch (error) {
        App.toast(error.message, 'error');
        fileInput.value = '';
      }
    });
    form.querySelector('[data-remove-image]').addEventListener('click', () => {
      imageData = '';
      fileInput.value = '';
      preview.hidden = true;
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const content = textarea.value.trim();
      if (!content && !imageData) {
        App.toast('Write something or add an image before posting.', 'error');
        return;
      }
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        const data = await App.api('/api/posts', {
          method: 'POST',
          body: { content, image: imageData || undefined }
        });
        const feed = document.querySelector('[data-feed]');
        if (feed) {
          const sample = feed.querySelector('.sample-preview');
          if (sample) sample.remove();
          feed.insertAdjacentHTML('afterbegin', App.postCard(data.post));
        }
        reset();
        App.toast('Your post is live.');
      } catch (error) {
        App.toast(error.message, 'error');
        submit.disabled = false;
      }
    });
  }

  async function loadSidebarData() {
    const [network, jobs] = await Promise.allSettled([
      App.api('/api/network'),
      App.api('/api/jobs')
    ]);
    const people = network.status === 'fulfilled' ? network.value.people || [] : [];
    const counts = network.status === 'fulfilled' ? network.value.counts : App.state.counts;
    App.state.counts = counts || App.state.counts;
    if (jobs.status === 'fulfilled') App.state.jobs = jobs.value.jobs || [];
    return { people, counts: App.state.counts };
  }

  App.pages.dashboard = async function dashboard({ user }) {
    App.loading('Preparing your dashboard…');
    let people = [];
    let counts = App.state.counts;
    try {
      const data = await loadSidebarData();
      people = data.people;
      counts = data.counts;
    } catch {
      /* sidebar is optional */
    }
    const roleWorkspace = (window.OCRole && typeof window.OCRole.dashboard === 'function')
      ? window.OCRole.dashboard(user, { counts })
      : '';
    App.render(`<div class="app-layout">
      ${profileSidebar(user, counts)}
      <div class="app-feed">
        <div class="feed-welcome">
          <h1>Your dashboard</h1>
          <p>Role workspace and shortcuts.</p>
        </div>
        ${roleWorkspace}
        <p><a class="btn btn-secondary" href="/home">Back to feed</a></p>
      </div>
      ${rightRail(people)}
    </div>`);
    document.title = 'Dashboard — Optical Community';
  };


  async function loadCompanyFeed(container) {
    try {
      const data = await App.api('/api/posts?limit=20');
      const companyRoles = ['company', 'shop_owner', 'trainer', 'recruiter'];
      const posts = (data.posts || []).filter((post) => companyRoles.includes(post.author && post.author.role));
      if (!posts.length) {
        container.innerHTML = App.empty({
          icon: '🏢',
          title: 'No company updates yet',
          text: 'Connect with optical companies, trainers and recruiters to see their updates here.'
        });
        return;
      }
      container.innerHTML = posts.slice(0, 4).map((post) => App.postCard(post)).join('');
    } catch (error) {
      container.innerHTML = '<p class="form-help">' + App.esc(error.message) + '</p>';
    }
  }

  function renderHomeJobs(container) {
    const jobs = (App.state.jobs || []).slice(0, 3);
    if (!jobs.length) {
      container.innerHTML = App.empty({
        icon: '💼',
        title: 'No open roles right now',
        text: 'Optical companies, trainers and recruiters will publish vacancies here.',
        action: '<a class="btn btn-secondary" href="/jobs">Browse jobs</a>'
      });
      return;
    }
    container.innerHTML = '<div class="job-list">' + jobs.map((job) => (App.jobCard ? App.jobCard(job) : '')).join('') + '</div>';
  }

  App.pages.home = async function home({ user }) {
    App.loading('Preparing your community…');
    let people = [];
    let counts = App.state.counts;
    try {
      const data = await loadSidebarData();
      people = data.people;
      counts = data.counts;
    } catch {
      /* sidebar is optional; the feed still loads */
    }

    App.render(feedShell(user, counts, people));
    document.title = 'Home — Optical Community';
    try {
      await loadConnectedPosts(document.querySelector('[data-home-posts]'), people);
    } catch (error) {
      const postsFeed = document.querySelector('[data-home-posts]');
      if (postsFeed) postsFeed.innerHTML = '<p class="form-help">' + App.esc(error.message) + '</p>';
    }

  };

  async function loadConnectedPosts(container, people) {
    if (!container) return;
    try {
      const [postsData, networkData] = await Promise.all([
        App.api('/api/posts?limit=20'),
        App.api('/api/network')
      ]);
      const networkPeople = (networkData && networkData.people) ? networkData.people : (people || []);
      const connectedIds = new Set(networkPeople.filter((p) => p.connectionStatus === 'connected').map((p) => p.id));
      const companyRoles = ['company', 'shop_owner', 'trainer', 'recruiter'];
      const posts = (postsData.posts || []).filter((post) => {
        const role = post.author && post.author.role;
        return companyRoles.includes(role) || connectedIds.has(post.userId);
      });
      if (!posts.length) {
        container.innerHTML = App.empty({
          icon: '📰',
          title: 'No posts from your network yet',
          text: 'Connect with people and companies to see their updates here.'
        });
        return;
      }
      container.innerHTML = posts.map((post) => App.postCard(post)).join('');
    } catch (error) {
      container.innerHTML = '<p class="form-help">' + App.esc(error.message) + '</p>';
    }
  }

  App.pages.create = async function create({ user }) {
    App.render(`<div class="narrow-layout">
      <a class="back-link" href="/home">← Back to feed</a>
      <section class="feed-card composer-page">
        <div class="composer-page-head">
          ${App.avatar(user, 'app-avatar-md')}
          <div><strong>${App.esc(user.name)}</strong><span>${App.esc(user.roleLabel || App.roleLabel(user.role))}</span></div>
        </div>
        <form data-create-form>
          <label class="sr-only" for="createContent">Write a post</label>
          <textarea id="createContent" name="content" rows="8" maxlength="3000" placeholder="Share an update, ask a clinical question, celebrate a milestone or start a discussion with the optical community…"></textarea>
          <div class="composer-preview" data-image-preview hidden>
            <img alt="Selected image preview">
            <button type="button" class="image-remove" data-remove-image aria-label="Remove image">×</button>
          </div>
          <div class="composer-foot composer-foot-page">
            <label class="composer-attach">
              ${icon.image}<span>Add photo</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" data-image-input hidden>
            </label>
            <span class="composer-count" data-char-count>0 / 3000</span>
            <button type="submit" class="btn btn-primary">Publish post</button>
          </div>
        </form>
      </section>
      <section class="side-card tips-card">
        <h2>Posting tips</h2>
        <ul>
          <li>Protect patient privacy — never post identifiable clinical details.</li>
          <li>Ask clear questions; include context such as equipment or setting.</li>
          <li>Credit the source when sharing research or training material.</li>
          <li>Recruitment posts belong in the <a href="/jobs">Jobs</a> section.</li>
        </ul>
      </section>
    </div>`);
    document.title = 'Create a post — Optical Community';

    const form = document.querySelector('[data-create-form]');
    const textarea = form.querySelector('textarea');
    const preview = form.querySelector('[data-image-preview]');
    const image = preview.querySelector('img');
    const fileInput = form.querySelector('[data-image-input]');
    let imageData = '';

    textarea.addEventListener('input', () => {
      form.querySelector('[data-char-count]').textContent = `${textarea.value.length} / 3000`;
    });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        imageData = await App.readImage(file, 1600);
        image.src = imageData;
        preview.hidden = false;
      } catch (error) {
        App.toast(error.message, 'error');
        fileInput.value = '';
      }
    });
    form.querySelector('[data-remove-image]').addEventListener('click', () => {
      imageData = '';
      fileInput.value = '';
      preview.hidden = true;
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const content = textarea.value.trim();
      if (!content && !imageData) {
        App.toast('Write something or add an image before posting.', 'error');
        return;
      }
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        const data = await App.api('/api/posts', {
          method: 'POST',
          body: { content, image: imageData || undefined }
        });
        window.location.assign(`/home#post-${data.post.id}`);
      } catch (error) {
        App.toast(error.message, 'error');
        submit.disabled = false;
      }
    });
  };

  const NOTIFICATION_META = {
    like: { icon: '♥', tone: 'like' },
    comment: { icon: '💬', tone: 'comment' },
    reply: { icon: '↩', tone: 'comment' },
    share: { icon: '↗', tone: 'share' },
    connection_request: { icon: '＋', tone: 'connection' },
    connection_accepted: { icon: '✓', tone: 'connection' },
    job_access: { icon: '★', tone: 'job' },
    job_decision: { icon: '★', tone: 'job' },
    job_removed: { icon: '!', tone: 'warning' },
    moderation: { icon: '!', tone: 'warning' },
    report: { icon: '⚑', tone: 'warning' },
    admin: { icon: '◆', tone: 'admin' }
  };

  App.pages.notifications = async function notifications() {
    App.loading('Loading notifications…');
    let data;
    try {
      data = await App.api('/api/notifications');
    } catch (error) {
      App.error(error.message, () => App.pages.notifications({}));
      return;
    }
    const list = data.notifications || [];
    const unread = list.filter((item) => !item.isRead).length;

    App.render(`<div class="narrow-layout">
      <div class="page-head-row">
        <div><h1>Notifications</h1><p>${unread ? `${unread} unread update${unread === 1 ? '' : 's'}` : 'You are all caught up.'}</p></div>
        ${unread ? '<button type="button" class="btn btn-secondary btn-sm" data-mark-all>Mark all as read</button>' : ''}
      </div>
      <section class="feed-card notification-list">
        ${
          list.length
            ? list
                .map((item) => {
                  const meta = NOTIFICATION_META[item.type] || { icon: '•', tone: 'default' };
                  return `<button type="button" class="notification${item.isRead ? '' : ' is-unread'}" data-notification-id="${item.id}" data-link="${App.escAttr(item.link)}">
                    <span class="notif-icon notif-${meta.tone}" aria-hidden="true">${meta.icon}</span>
                    <span class="notif-copy">
                      <strong>${App.esc(item.title)}</strong>
                      ${item.body ? `<span>${App.esc(item.body)}</span>` : ''}
                      <small>${App.esc(App.timeAgo(item.createdAt))}</small>
                    </span>
                    ${item.isRead ? '' : '<span class="notif-dot" aria-label="Unread"></span>'}
                  </button>`;
                })
                .join('')
            : App.empty({
                icon: '🔔',
                title: 'No notifications yet',
                text: 'Likes, comments, connection requests and job updates will appear here.'
              })
        }
      </section>
    </div>`);
    document.title = 'Notifications — Optical Community';

    document.querySelectorAll('[data-notification-id]').forEach((button) => {
      button.addEventListener('click', async () => {
        const id = button.dataset.notificationId;
        const link = button.dataset.link;
        try {
          await App.api(`/api/notifications/${id}/read`, { method: 'POST', body: {} });
          button.classList.remove('is-unread');
          const dot = button.querySelector('.notif-dot');
          if (dot) dot.remove();
          App.refreshUnread();
        } catch {
          /* navigation still works */
        }
        if (link) window.location.assign(link);
      });
    });

    const markAll = document.querySelector('[data-mark-all]');
    if (markAll) {
      markAll.addEventListener('click', async () => {
        markAll.disabled = true;
        try {
          await App.api('/api/notifications/read-all', { method: 'POST', body: {} });
          document.querySelectorAll('.notification.is-unread').forEach((item) => {
            item.classList.remove('is-unread');
            const dot = item.querySelector('.notif-dot');
            if (dot) dot.remove();
          });
          App.refreshUnread();
          App.toast('All notifications marked as read.');
        } catch (error) {
          App.toast(error.message, 'error');
          markAll.disabled = false;
        }
      });
    }
  };

  App.pages.notfound = async function notfound() {
    App.render(
      `<div class="state-card"><div class="state-icon" aria-hidden="true">404</div>
        <h2>Page not found</h2>
        <p>The page you asked for does not exist.</p>
        <a class="btn btn-primary" href="/home">Go to your feed</a></div>`
    );
    document.title = 'Page not found — Optical Community';
  };

  // Connection buttons shown in the right rail.
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-connect]');
    if (!button) return;
    if (button.disabled) return;
    button.disabled = true;
    try {
      const data = await App.api(`/api/connections/${button.dataset.connect}/request`, {
        method: 'POST',
        body: {}
      });
      button.textContent = data.status === 'connected' ? 'Connected' : 'Pending';
      button.classList.add('is-sent');
      App.toast(data.status === 'connected' ? 'You are now connected.' : 'Connection request sent.');
    } catch (error) {
      App.toast(error.message, 'error');
      button.disabled = false;
    }
  });
})();
