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
        <p>Verified roles from approved optical companies, shop owners, trainers and recruiters.</p>
        <a class="btn btn-secondary btn-sm btn-block" href="/jobs">Browse jobs</a>
      </section>

      <section class="side-card rail-card rail-guidelines">
        <h2>Community guidelines</h2>
        <p>Be professional, protect patient privacy, credit sources, and keep recruitment honest.</p>
        <a class="rail-link" href="/settings">Manage your settings</a>
      </section>
      <p class="side-footnote">© <span data-current-year></span> Optical Community</p>
    </aside>`;
  }

  function feedShell(user, counts, people) {
    return `<div class="app-layout">
      ${profileSidebar(user, counts)}
      <div class="app-feed">
        <div class="feed-welcome">
          <h1>Welcome back, ${App.esc(window.OC.firstName(user.name))}</h1>
          <p>Your professional home for optometry, opticianry, optical retail and recruitment.</p>
        </div>
        <section class="stories-bar" data-stories-bar aria-label="Stories">
          <div class="stories-list" data-stories-list aria-live="polite">
            <div class="stories-loading" role="status">
              <span class="spinner spinner-dark" aria-hidden="true"></span>
              <span>Loading stories…</span>
            </div>
          </div>
        </section>
        ${composerCard(user)}
        <div class="feed" data-feed>
          <div class="app-loading"><span class="spinner spinner-dark" aria-hidden="true"></span><span>Loading community posts…</span></div>
        </div>
      </div>
      ${rightRail(people)}
    </div>`;
  }

  async function loadFeed(container, { author, showSample = true, emptyText, emptyHelp } = {}) {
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
        container.innerHTML = App.empty({
          icon: '✍',
          title: emptyText || 'No posts yet',
          text:
            emptyHelp !== undefined
              ? emptyHelp
              : author
                ? 'Posts from this member will appear here.'
                : 'Be the first to share an update.'
        });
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
        button.disabled = false;
      }
    });
    return { done };
  }

  App.loadFeed = loadFeed;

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

  const STORY_ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4,video/webm';
  const STORY_CAPTION_MAX = 300;
  const STORY_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
  const STORY_VIDEO_MAX_BYTES = 8 * 1024 * 1024;
  const STORY_IMAGE_DURATION_MS = 5000;
  const STORY_FILE_RULES = {
    'image/jpeg': { kind: 'image', extensions: ['jpg', 'jpeg'], max: STORY_IMAGE_MAX_BYTES },
    'image/png': { kind: 'image', extensions: ['png'], max: STORY_IMAGE_MAX_BYTES },
    'image/webp': { kind: 'image', extensions: ['webp'], max: STORY_IMAGE_MAX_BYTES },
    'video/mp4': { kind: 'video', extensions: ['mp4'], max: STORY_VIDEO_MAX_BYTES },
    'video/webm': { kind: 'video', extensions: ['webm'], max: STORY_VIDEO_MAX_BYTES }
  };
  let storyData = [];

  function storyInitials(name) {
    if (window.OC && typeof window.OC.initials === 'function') return window.OC.initials(name);
    return 'OC';
  }

  function storyFaceContent(person) {
    const picture = person && person.profilePicture;
    if (picture) return `<img src="${App.escAttr(picture)}" alt="">`;
    return `<span>${App.esc(storyInitials(person && person.name))}</span>`;
  }

  function storyFace(person, extraClass = '') {
    return `<span class="story-face ${extraClass}">${storyFaceContent(person)}</span>`;
  }

  function formatStorySize(bytes) {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function validateStoryFile(file) {
    if (!file) return 'Choose a photo or video first.';
    const mime = String(file.type || '').toLowerCase();
    const rule = STORY_FILE_RULES[mime];
    if (!rule) return 'Choose a JPEG, PNG or WebP image, or an MP4 or WebM video.';
    const name = String(file.name || '');
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
    if (!rule.extensions.includes(ext)) return 'The file name does not match its type.';
    if (file.size <= 0) return 'The selected file is empty.';
    if (file.size > rule.max) {
      return rule.kind === 'image'
        ? 'Images must be 3 MB or smaller.'
        : 'Videos must be 8 MB or smaller.';
    }
    return '';
  }

  function trapFocus(container, event) {
    const nodes = Array.from(
      container.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter((node) => !node.hidden && !node.closest('[hidden]') && node.getClientRects().length > 0);
    if (!nodes.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !container.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !container.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  function groupStories(stories, currentUserId) {
    const map = new Map();
    for (const story of stories) {
      const key = String(story.userId);
      if (!map.has(key)) {
        map.set(key, {
          userId: story.userId,
          authorName: story.authorName || 'Community member',
          authorPicture: story.authorPicture || '',
          stories: []
        });
      }
      map.get(key).stories.push(story);
    }
    const groups = Array.from(map.values());
    for (const group of groups) {
      group.stories.sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
      group.viewed = group.stories.every((story) => story.viewed);
      group.latest = Math.max(...group.stories.map((story) => Date.parse(story.createdAt) || 0), 0);
    }
    groups.sort((a, b) => {
      const aOwn = String(a.userId) === String(currentUserId);
      const bOwn = String(b.userId) === String(currentUserId);
      if (aOwn !== bOwn) return aOwn ? -1 : 1;
      if (a.viewed !== b.viewed) return a.viewed ? 1 : -1;
      return b.latest - a.latest;
    });
    return groups;
  }

  function renderStoriesRow() {
    const list = document.querySelector('[data-stories-list]');
    if (!list) return;
    const user = App.state.user || {};
    const groups = groupStories(storyData, user.id);
    const ownGroup = groups.find((group) => String(group.userId) === String(user.id));
    const others = groups.filter((group) => String(group.userId) !== String(user.id));
    let html = '';
    if (ownGroup) {
      html += `<div class="story-item is-own">
        <button type="button" class="story-bubble is-own" data-story-open-user="${App.escAttr(ownGroup.userId)}" aria-label="View your story">
          ${storyFace({ name: ownGroup.authorName || user.name, profilePicture: ownGroup.authorPicture || user.profilePicture })}
        </button>
        <button type="button" class="story-add-badge" data-story-add aria-label="Add story" title="Add story"><span aria-hidden="true">+</span></button>
        <span class="story-name">Your story</span>
      </div>`;
    } else {
      html += `<div class="story-item is-own">
        <button type="button" class="story-bubble is-own story-add-main" data-story-add aria-label="Add story" title="Add story">
          <span class="story-face story-face-add">
            ${storyFaceContent({ name: user.name, profilePicture: user.profilePicture })}
            <span class="story-plus" aria-hidden="true">+</span>
          </span>
        </button>
        <span class="story-name">Add story</span>
      </div>`;
    }
    if (!others.length) {
      html += `<p class="stories-empty">${ownGroup ? 'No other stories yet.' : 'No stories yet. Add the first one.'}</p>`;
    }
    for (const group of others) {
      const unviewed = group.stories.filter((story) => !story.viewed).length;
      const label = `${group.authorName}: ${group.stories.length} ${group.stories.length === 1 ? 'story' : 'stories'}, ${unviewed ? `${unviewed} unviewed` : 'all viewed'}`;
      html += `<div class="story-item">
        <button type="button" class="story-bubble ${group.viewed ? 'is-viewed' : 'is-unviewed'}" data-story-open-user="${App.escAttr(group.userId)}" aria-label="View stories from ${App.escAttr(label)}">
          ${storyFace({ name: group.authorName, profilePicture: group.authorPicture })}
        </button>
        <span class="story-name">${App.esc(group.authorName)}</span>
      </div>`;
    }
    list.innerHTML = html;
  }

  async function loadStories({ silent = false } = {}) {
    const list = document.querySelector('[data-stories-list]');
    if (!list) return;
    if (!silent) {
      list.innerHTML = `<div class="stories-loading" role="status"><span class="spinner spinner-dark" aria-hidden="true"></span><span>Loading stories…</span></div>`;
    }
    try {
      const data = await App.api('/api/stories');
      storyData = data.stories || [];
      renderStoriesRow();
    } catch (error) {
      if (silent) return;
      list.innerHTML = `<div class="stories-error" role="alert"><span>We could not load stories.</span><button type="button" class="btn btn-secondary btn-sm" data-stories-retry>Try again</button></div>`;
    }
  }

  function readStoryFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('We could not read that file.'));
      reader.onload = () => {
        if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
          resolve(reader.result);
        } else {
          reject(new Error('We could not read that file.'));
        }
      };
      reader.readAsDataURL(file);
    });
  }

  function uploadStory(payload, { onProgress, onStart }) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      if (typeof onStart === 'function') onStart(xhr);
      xhr.open('POST', '/api/stories');
      xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
      };
      xhr.onerror = () =>
        reject(new Error('We could not reach the server. Check your connection and try again.'));
      xhr.onabort = () => {
        const error = new Error('Upload cancelled.');
        error.aborted = true;
        reject(error);
      };
      xhr.onload = () => {
        let data = {};
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch {
          data = {};
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
          return;
        }
        const error = new Error(data.error || 'Something went wrong. Please try again.');
        error.status = xhr.status;
        reject(error);
      };
      xhr.send(JSON.stringify(payload));
    });
  }

  function openStoryComposer() {
    if (document.querySelector('[data-story-composer]')) return;
    const restoreFocus = document.activeElement;
    const dialog = App.modal(`
      <div class="oc-modal-head story-composer-head">
        <div class="story-composer-heading">
          <h2 id="storyComposerTitle">Add to your story</h2>
          <p class="oc-modal-text">Your story is visible for 24 hours. Images up to 3 MB, videos up to 8 MB.</p>
        </div>
        <button type="button" class="story-composer-close" data-story-cancel aria-label="Close story composer"><span aria-hidden="true">×</span></button>
      </div>
      <form class="story-composer-form" data-story-form data-story-composer novalidate>
        <div class="story-composer-body">
          <input type="file" class="sr-only" accept="${STORY_ACCEPT}" data-story-file aria-label="Choose a photo or video">
          <div class="story-media-stage">
            <div class="story-dropzone">
              <button type="button" class="story-choose-btn" data-story-choose>
                <span class="story-initial-visual" aria-hidden="true">
                  <span class="story-initial-card story-initial-card-photo">
                    <span class="story-initial-card-art">${icon.image}</span>
                    <span class="story-initial-card-label">Photo</span>
                  </span>
                  <span class="story-initial-card story-initial-card-video">
                    <span class="story-initial-card-art"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg></span>
                    <span class="story-initial-card-label">Video</span>
                  </span>
                </span>
                <span class="story-choose-icon" aria-hidden="true">${icon.image}</span>
                <span class="story-choose-copy">
                  <strong data-story-choose-label>Choose a photo or video</strong>
                  <span class="story-choose-hint" data-story-file-name>JPEG, PNG, WebP, MP4 or WebM</span>
                  <span class="story-initial-helper">Select from your device</span>
                </span>
                <span class="story-choose-action" data-story-choose-action aria-hidden="true">Browse files</span>
              </button>
            </div>
            <div class="story-preview" data-story-preview hidden></div>
          </div>
          <div class="story-field">
            <div class="story-field-head">
              <label for="storyCaption">Caption <span class="story-optional">Optional</span></label>
              <span class="story-counter" data-story-caption-count>0 / ${STORY_CAPTION_MAX}</span>
            </div>
            <textarea id="storyCaption" name="caption" rows="3" maxlength="${STORY_CAPTION_MAX}" data-story-caption placeholder="Add a short caption…"></textarea>
          </div>
          <div class="story-upload" data-story-upload hidden>
            <div class="story-upload-head">
              <span class="story-upload-spinner" aria-hidden="true"></span>
              <span class="story-upload-label" data-story-progress-label role="status">Uploading… 0%</span>
            </div>
            <progress class="story-progress" max="100" value="0" data-story-progress aria-label="Story upload progress"></progress>
          </div>
          <p class="story-form-error" role="alert" data-story-error hidden></p>
        </div>
        <div class="story-composer-actions">
          <button type="button" class="btn btn-ghost story-cancel-btn" data-story-cancel>Cancel</button>
          <button type="submit" class="btn btn-primary story-share-btn" data-story-publish disabled>Share story</button>
        </div>
      </form>
    `);
    if (!dialog) return;
    dialog.classList.add('story-composer');
    dialog.setAttribute('aria-labelledby', 'storyComposerTitle');

    const form = dialog.querySelector('[data-story-form]');
    const fileInput = dialog.querySelector('[data-story-file]');
    const chooseBtn = dialog.querySelector('[data-story-choose]');
    const fileName = dialog.querySelector('[data-story-file-name]');
    const chooseLabel = dialog.querySelector('[data-story-choose-label]');
    const chooseAction = dialog.querySelector('[data-story-choose-action]');
    const preview = dialog.querySelector('[data-story-preview]');
    const captionInput = dialog.querySelector('[data-story-caption]');
    const captionCount = dialog.querySelector('[data-story-caption-count]');
    const uploadBox = dialog.querySelector('[data-story-upload]');
    const progress = dialog.querySelector('[data-story-progress]');
    const progressLabel = dialog.querySelector('[data-story-progress-label]');
    const errorBox = dialog.querySelector('[data-story-error]');
    const publish = dialog.querySelector('[data-story-publish]');
    const defaultHint = 'JPEG, PNG, WebP, MP4 or WebM';
    let selectedFile = null;
    let previewRequest = 0;
    let activeXhr = null;
    let uploading = false;
    let closed = false;

    function setError(message) {
      errorBox.textContent = message || '';
      errorBox.hidden = !message;
    }

    function clearPreview() {
      previewRequest += 1;
      selectedFile = null;
      preview.innerHTML = '';
      preview.hidden = true;
      preview.classList.remove('is-loading', 'is-video');
      fileInput.value = '';
      fileName.textContent = defaultHint;
      chooseLabel.textContent = 'Choose a photo or video';
      chooseAction.textContent = 'Browse files';
      dialog.classList.remove('has-media');
      publish.disabled = true;
    }

    function closeComposer() {
      if (closed) return;
      closed = true;
      if (activeXhr) {
        try {
          activeXhr.abort();
        } catch {
          /* the upload already finished */
        }
        activeXhr = null;
      }
      previewRequest += 1;
      document.removeEventListener('keydown', onKeydown);
      App.closeModal();
      if (restoreFocus && restoreFocus.isConnected && typeof restoreFocus.focus === 'function') {
        restoreFocus.focus();
      }
    }

    function onKeydown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeComposer();
      } else if (event.key === 'Tab') {
        trapFocus(dialog, event);
      }
    }

    document.addEventListener('keydown', onKeydown);
    dialog.querySelectorAll('[data-story-cancel]').forEach((button) => {
      button.addEventListener('click', closeComposer);
    });
    const backdrop = document.querySelector('#modalRoot .oc-modal-backdrop');
    if (backdrop) backdrop.addEventListener('click', closeComposer);

    chooseBtn.addEventListener('click', () => fileInput.click());
    captionInput.addEventListener('input', () => {
      const length = captionInput.value.length;
      captionCount.textContent = `${length} / ${STORY_CAPTION_MAX}`;
      captionCount.classList.toggle('is-near-limit', length >= STORY_CAPTION_MAX - 30);
    });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const message = validateStoryFile(file);
      if (message) {
        clearPreview();
        setError(message);
        App.toast(message, 'error');
        return;
      }
      setError('');
      clearPreview();
      selectedFile = file;
      fileName.textContent = `${file.name} · ${formatStorySize(file.size)}`;
      const rule = STORY_FILE_RULES[String(file.type || '').toLowerCase()];
      const requestId = previewRequest;
      if (rule.kind === 'video') {
        const card = document.createElement('div');
        card.className = 'story-video-preview';
        const kind = String(file.type).toLowerCase() === 'video/webm' ? 'WebM' : 'MP4';
        card.innerHTML = `<span class="story-video-play" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg></span>
          <strong>Video ready to share</strong>
          <span>${kind} video · ${formatStorySize(file.size)}</span>`;
        preview.classList.add('is-video');
        preview.appendChild(card);
        preview.hidden = false;
      } else {
        const node = document.createElement('img');
        node.alt = 'Selected story preview';
        preview.classList.add('is-loading');
        preview.appendChild(node);
        preview.hidden = false;
        readStoryFile(file)
          .then((dataUrl) => {
            if (requestId !== previewRequest || closed) return;
            node.src = dataUrl;
            preview.classList.remove('is-loading');
          })
          .catch(() => {
            if (requestId !== previewRequest || closed) return;
            preview.classList.remove('is-loading');
          });
      }
      dialog.classList.add('has-media');
      chooseLabel.textContent = 'Change photo or video';
      chooseAction.textContent = 'Replace';
      publish.disabled = false;
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (uploading) return;
      const file = selectedFile;
      const message = validateStoryFile(file);
      if (message) {
        setError(message);
        App.toast(message, 'error');
        return;
      }
      uploading = true;
      setError('');
      dialog.classList.add('is-uploading');
      publish.disabled = true;
      publish.textContent = 'Sharing…';
      chooseBtn.disabled = true;
      uploadBox.classList.remove('is-success');
      uploadBox.hidden = false;
      progress.value = 0;
      progressLabel.textContent = 'Uploading… 0%';
      try {
        const dataUrl = await readStoryFile(file);
        await uploadStory(
          { media: dataUrl, name: file.name, caption: captionInput.value.trim() },
          {
            onStart: (xhr) => {
              activeXhr = xhr;
            },
            onProgress: (percent) => {
              progress.value = percent;
              progressLabel.textContent = `Uploading… ${percent}%`;
            }
          }
        );
        uploading = false;
        activeXhr = null;
        dialog.classList.remove('is-uploading');
        dialog.classList.add('is-success');
        uploadBox.classList.add('is-success');
        progress.value = 100;
        progressLabel.textContent = 'Story shared successfully.';
        publish.textContent = 'Shared';
        await new Promise((resolve) => window.setTimeout(resolve, 650));
        if (!closed) closeComposer();
        App.toast('Story added.');
        await loadStories();
      } catch (error) {
        uploading = false;
        activeXhr = null;
        if (error && error.aborted) return;
        dialog.classList.remove('is-uploading', 'is-success');
        uploadBox.classList.remove('is-success');
        uploadBox.hidden = true;
        chooseBtn.disabled = false;
        publish.disabled = false;
        publish.textContent = 'Share story';
        const text = (error && error.message) || 'Could not add story.';
        setError(text);
        App.toast(text, 'error');
      }
    });
  }

  function openStoryViewer(groups, groupIndex, trigger) {
    if (document.querySelector('[data-story-viewer]')) return;
    const currentUserId = App.state.user && App.state.user.id;
    const state = {
      groups: groups.map((group) => ({ ...group, stories: group.stories.slice() })),
      groupIndex,
      storyIndex: 0,
      lastFocus: trigger || document.activeElement,
      lastFocusUser: trigger && trigger.dataset ? trigger.dataset.storyOpenUser : '',
      viewedIds: new Set(),
      viewedChanged: false,
      paused: false,
      imageElapsed: 0,
      tickTimer: null,
      lastTick: 0,
      currentVideo: null,
      viewersOpen: false,
      cleaningUp: false
    };
    const startGroup = state.groups[groupIndex];
    if (!startGroup) return;
    const firstUnviewed = startGroup.stories.findIndex(
      (story) => !story.viewed && String(story.userId) !== String(currentUserId)
    );
    state.storyIndex = firstUnviewed === -1 ? 0 : firstUnviewed;

    const overlay = document.createElement('div');
    overlay.className = 'story-viewer';
    overlay.dataset.storyViewer = '';
    overlay.innerHTML = `
      <div class="story-viewer-shell" role="dialog" aria-modal="true" aria-labelledby="storyViewerAuthor" tabindex="-1">
        <div class="story-progress-bars" data-story-progress-bars></div>
        <header class="story-viewer-head">
          <span class="story-viewer-avatar" data-story-viewer-avatar></span>
          <div class="story-viewer-meta">
            <strong id="storyViewerAuthor" data-story-viewer-author></strong>
            <time data-story-viewer-time></time>
          </div>
          <button type="button" class="story-icon-btn" data-story-viewers-toggle hidden>Viewers</button>
          <button type="button" class="story-icon-btn" data-story-delete hidden>Delete</button>
          <button type="button" class="story-icon-btn story-close-btn" data-story-close aria-label="Close stories">×</button>
        </header>
        <div class="story-stage">
          <button type="button" class="story-nav prev" data-story-prev aria-label="Previous story">‹</button>
          <div class="story-media" data-story-media></div>
          <button type="button" class="story-nav next" data-story-next aria-label="Next story">›</button>
          <div class="story-media-state" data-story-state hidden></div>
        </div>
        <footer class="story-viewer-foot">
          <p class="story-caption" data-story-caption hidden></p>
          <div class="story-viewer-controls">
            <span class="story-viewer-status" data-story-status></span>
            <button type="button" class="story-icon-btn" data-story-playpause aria-label="Pause story">Pause</button>
            <button type="button" class="story-icon-btn" data-story-mute hidden aria-label="Unmute video">Unmute</button>
          </div>
        </footer>
        <aside class="story-viewers-panel" data-story-viewers-panel hidden aria-label="Story viewers"></aside>
      </div>`;
    document.body.appendChild(overlay);
    document.body.classList.add('story-viewer-open');
    state.overlay = overlay;

    const dialog = overlay.querySelector('.story-viewer-shell');
    const mediaBox = overlay.querySelector('[data-story-media]');
    const stateBox = overlay.querySelector('[data-story-state]');
    const progressBars = overlay.querySelector('[data-story-progress-bars]');
    const avatarBox = overlay.querySelector('[data-story-viewer-avatar]');
    const authorEl = overlay.querySelector('[data-story-viewer-author]');
    const timeEl = overlay.querySelector('[data-story-viewer-time]');
    const captionEl = overlay.querySelector('[data-story-caption]');
    const statusEl = overlay.querySelector('[data-story-status]');
    const viewersToggle = overlay.querySelector('[data-story-viewers-toggle]');
    const deleteBtn = overlay.querySelector('[data-story-delete]');
    const playPauseBtn = overlay.querySelector('[data-story-playpause]');
    const muteBtn = overlay.querySelector('[data-story-mute]');
    const prevBtn = overlay.querySelector('[data-story-prev]');
    const nextBtn = overlay.querySelector('[data-story-next]');
    const viewersPanel = overlay.querySelector('[data-story-viewers-panel]');

    function currentGroup() {
      return state.groups[state.groupIndex];
    }

    function currentStory() {
      const group = currentGroup();
      return group ? group.stories[state.storyIndex] : null;
    }

    function updateProgressFill(ratio) {
      const fill = overlay.querySelector(`[data-story-progress-fill="${state.storyIndex}"]`);
      if (fill) fill.style.width = `${Math.max(0, Math.min(100, Math.round(ratio * 100)))}%`;
    }

    function setMediaState(kind, message) {
      stateBox.innerHTML = '';
      stateBox.hidden = false;
      if (kind === 'loading') {
        const spinner = document.createElement('span');
        spinner.className = 'spinner';
        spinner.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.textContent = message || 'Loading story…';
        stateBox.append(spinner, label);
        return;
      }
      const text = document.createElement('p');
      text.textContent = message || 'This story media could not be loaded.';
      const actions = document.createElement('div');
      actions.className = 'story-media-actions';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'story-icon-btn';
      retry.textContent = 'Try again';
      retry.addEventListener('click', () => renderCurrentStory());
      const next = document.createElement('button');
      next.type = 'button';
      next.className = 'story-icon-btn';
      next.textContent = 'Next story';
      next.addEventListener('click', () => goNext());
      actions.append(retry, next);
      stateBox.append(text, actions);
    }

    function hideMediaState() {
      stateBox.hidden = true;
      stateBox.innerHTML = '';
    }

    function syncControls() {
      const video = state.currentVideo;
      if (video) {
        playPauseBtn.textContent = state.paused ? 'Play' : 'Pause';
        playPauseBtn.setAttribute('aria-label', state.paused ? 'Play video' : 'Pause video');
        muteBtn.hidden = false;
        muteBtn.textContent = video.muted ? 'Unmute' : 'Mute';
        muteBtn.setAttribute('aria-label', video.muted ? 'Unmute video' : 'Mute video');
      } else {
        playPauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
        playPauseBtn.setAttribute('aria-label', state.paused ? 'Resume story' : 'Pause story');
        muteBtn.hidden = true;
      }
      prevBtn.disabled = state.groupIndex === 0 && state.storyIndex === 0;
    }

    function stopCurrentMedia() {
      if (state.tickTimer) {
        clearInterval(state.tickTimer);
        state.tickTimer = null;
      }
      const video = state.currentVideo;
      if (video) {
        video.pause();
        video.removeAttribute('src');
        try {
          video.load();
        } catch {
          /* the element is being removed */
        }
      }
      state.currentVideo = null;
      mediaBox.innerHTML = '';
    }

    function startTicker() {
      if (state.tickTimer) clearInterval(state.tickTimer);
      state.lastTick = Date.now();
      state.tickTimer = setInterval(() => {
        if (state.paused || document.hidden) {
          state.lastTick = Date.now();
          return;
        }
        const now = Date.now();
        const delta = Math.min(1000, now - state.lastTick);
        state.lastTick = now;
        const video = state.currentVideo;
        if (video) {
          const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
          if (!duration) return;
          updateProgressFill(video.currentTime / duration);
          if (video.ended) goNext();
          return;
        }
        state.imageElapsed += delta;
        const ratio = state.imageElapsed / STORY_IMAGE_DURATION_MS;
        updateProgressFill(ratio);
        if (ratio >= 1) goNext();
      }, 100);
    }

    function recordView(story) {
      if (String(story.userId) === String(currentUserId)) return;
      if (story.viewed || state.viewedIds.has(story.id)) return;
      state.viewedIds.add(story.id);
      App.api(`/api/stories/${story.id}/view`, { method: 'POST', body: {} })
        .then(() => {
          story.viewed = true;
          state.viewedChanged = true;
        })
        .catch(() => {
          state.viewedIds.delete(story.id);
        });
    }

    function closeViewersPanel() {
      state.viewersOpen = false;
      viewersPanel.hidden = true;
      viewersPanel.innerHTML = '';
    }

    function renderCurrentStory() {
      const group = currentGroup();
      const story = currentStory();
      if (!group || !story) {
        closeViewer();
        return;
      }
      stopCurrentMedia();
      closeViewersPanel();
      hideMediaState();
      state.paused = false;
      state.imageElapsed = 0;

      const isOwner = String(story.userId) === String(currentUserId);
      const isAdmin = Boolean(App.state.user && App.state.user.isAdmin);
      const canSeeViewCount = isOwner || isAdmin;
      const viewCount = Number(story.viewCount) || 0;

      progressBars.innerHTML = group.stories
        .map((_, index) => {
          const widthClass = index < state.storyIndex ? ' is-complete' : '';
          return `<span class="story-progress-seg"><span class="story-progress-fill${widthClass}" data-story-progress-fill="${index}"></span></span>`;
        })
        .join('');
      group.stories.forEach((_, index) => {
        if (index < state.storyIndex) {
          const fill = overlay.querySelector(`[data-story-progress-fill="${index}"]`);
          if (fill) fill.style.width = '100%';
        }
      });

      avatarBox.innerHTML = storyFaceContent({ name: story.authorName, profilePicture: story.authorPicture });
      authorEl.textContent = story.authorName || 'Community member';
      timeEl.textContent = App.timeAgo(story.createdAt);
      timeEl.title = App.fullDate(story.createdAt);
      timeEl.setAttribute('datetime', story.createdAt || '');
      if (story.caption) {
        captionEl.textContent = story.caption;
        captionEl.hidden = false;
      } else {
        captionEl.textContent = '';
        captionEl.hidden = true;
      }
      statusEl.textContent = canSeeViewCount
        ? `${viewCount} ${viewCount === 1 ? 'view' : 'views'}`
        : '';
      viewersToggle.hidden = !isOwner;
      viewersToggle.textContent = `Viewers (${viewCount})`;
      deleteBtn.hidden = !isOwner;
      prevBtn.disabled = state.groupIndex === 0 && state.storyIndex === 0;

      setMediaState('loading', 'Loading story…');
      if (story.mediaType === 'video') {
        const video = document.createElement('video');
        video.src = story.mediaPath;
        video.muted = true;
        video.defaultMuted = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('muted', '');
        video.autoplay = true;
        video.preload = 'auto';
        video.addEventListener('loadeddata', () => {
          if (state.currentVideo === video) hideMediaState();
        });
        video.addEventListener('play', () => {
          if (state.currentVideo !== video) return;
          state.paused = false;
          syncControls();
        });
        video.addEventListener('pause', () => {
          if (state.currentVideo !== video) return;
          state.paused = true;
          syncControls();
        });
        video.addEventListener('ended', () => {
          if (state.currentVideo === video) goNext();
        });
        video.addEventListener('error', () => {
          if (state.currentVideo === video) {
            setMediaState('error', 'This video could not be loaded.');
          }
        });
        video.addEventListener('click', () => togglePause());
        state.currentVideo = video;
        mediaBox.appendChild(video);
        syncControls();
        const playAttempt = video.play();
        if (playAttempt && typeof playAttempt.catch === 'function') {
          playAttempt.catch(() => {
            if (state.currentVideo !== video) return;
            state.paused = true;
            syncControls();
          });
        }
      } else {
        const image = document.createElement('img');
        image.alt = `Story from ${story.authorName || 'a community member'}`;
        image.decoding = 'async';
        image.addEventListener('load', () => {
          if (mediaBox.contains(image)) hideMediaState();
        });
        image.addEventListener('error', () => {
          if (mediaBox.contains(image)) {
            setMediaState('error', 'This image could not be loaded.');
          }
        });
        image.src = story.mediaPath;
        mediaBox.appendChild(image);
        syncControls();
      }
      recordView(story);
      startTicker();
    }

    function togglePause() {
      const video = state.currentVideo;
      if (video) {
        if (video.paused) {
          state.paused = false;
          const attempt = video.play();
          if (attempt && typeof attempt.catch === 'function') {
            attempt.catch(() => {
              state.paused = true;
              syncControls();
            });
          }
        } else {
          state.paused = true;
          video.pause();
        }
      } else {
        state.paused = !state.paused;
      }
      state.lastTick = Date.now();
      syncControls();
    }

    function goNext() {
      if (state.cleaningUp) return;
      const group = currentGroup();
      if (!group) return;
      if (state.storyIndex < group.stories.length - 1) {
        state.storyIndex += 1;
        renderCurrentStory();
        return;
      }
      if (state.groupIndex < state.groups.length - 1) {
        state.groupIndex += 1;
        state.storyIndex = 0;
        renderCurrentStory();
        return;
      }
      closeViewer();
    }

    function goPrev() {
      if (state.cleaningUp) return;
      const group = currentGroup();
      if (!group) return;
      if (state.storyIndex > 0) {
        state.storyIndex -= 1;
        renderCurrentStory();
        return;
      }
      if (state.groupIndex > 0) {
        state.groupIndex -= 1;
        const previous = currentGroup();
        state.storyIndex = previous ? previous.stories.length - 1 : 0;
        renderCurrentStory();
      }
    }

    async function loadViewers() {
      const story = currentStory();
      if (!story) return;
      viewersPanel.innerHTML = '<p class="story-viewers-note" role="status">Loading viewers…</p>';
      try {
        const data = await App.api(`/api/stories/${story.id}/viewers`);
        if (viewersPanel.hidden || currentStory() !== story) return;
        const viewers = data.viewers || [];
        viewersPanel.innerHTML = `
          <div class="story-viewers-head">
            <strong>Viewers</strong>
            <button type="button" class="story-icon-btn" data-story-viewers-close aria-label="Close viewers">×</button>
          </div>
          ${
            viewers.length
              ? `<ul class="story-viewers-list">${viewers
                  .map(
                    (viewer) => `<li>
                      <span class="story-viewer-avatar">${storyFaceContent({
                        name: viewer.name,
                        profilePicture: viewer.profilePicture
                      })}</span>
                      <span class="story-viewers-name">${App.esc(viewer.name || 'Member')}</span>
                      <small>${App.esc(App.timeAgo(viewer.viewedAt))}</small>
                    </li>`
                  )
                  .join('')}</ul>`
              : '<p class="story-viewers-note">No views yet.</p>'
          }`;
      } catch (error) {
        if (viewersPanel.hidden || currentStory() !== story) return;
        viewersPanel.innerHTML = `
          <div class="story-viewers-head">
            <strong>Viewers</strong>
            <button type="button" class="story-icon-btn" data-story-viewers-close aria-label="Close viewers">×</button>
          </div>
          <p class="story-viewers-note">${App.esc(error.message || 'Could not load viewers.')}</p>
          <button type="button" class="story-icon-btn" data-story-viewers-retry>Try again</button>`;
      }
    }

    function toggleViewers() {
      const story = currentStory();
      if (!story || String(story.userId) !== String(currentUserId)) return;
      if (state.viewersOpen) {
        closeViewersPanel();
        return;
      }
      state.viewersOpen = true;
      viewersPanel.hidden = false;
      loadViewers();
    }

    async function deleteCurrentStory() {
      const story = currentStory();
      if (!story || String(story.userId) !== String(currentUserId)) return;
      const confirmed = await App.confirm('Delete this story? This cannot be undone.', {
        title: 'Delete story',
        confirmLabel: 'Delete'
      });
      if (!confirmed) return;
      try {
        await App.api(`/api/stories/${story.id}`, { method: 'DELETE' });
        closeViewer({ refresh: false });
        App.toast('Story deleted.');
        await loadStories();
      } catch (error) {
        App.toast(error.message || 'Could not delete story.', 'error');
      }
    }

    function closeViewer({ refresh = true } = {}) {
      if (state.cleaningUp) return;
      state.cleaningUp = true;
      stopCurrentMedia();
      document.removeEventListener('keydown', onKeydown);
      overlay.remove();
      document.body.classList.remove('story-viewer-open');
      const openerId = state.lastFocusUser;
      const shouldRefresh = refresh && state.viewedChanged;
      if (shouldRefresh) {
        loadStories({ silent: true }).then(() => {
          if (!openerId) return;
          const fresh = Array.from(document.querySelectorAll('[data-story-open-user]')).find(
            (node) => node.dataset.storyOpenUser === openerId
          );
          if (fresh && typeof fresh.focus === 'function') fresh.focus();
        });
      } else if (state.lastFocus && state.lastFocus.isConnected && typeof state.lastFocus.focus === 'function') {
        state.lastFocus.focus();
      }
    }

    function onKeydown(event) {
      if (state.cleaningUp) return;
      if (document.querySelector('#modalRoot:not([hidden]) .oc-modal')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeViewer();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goPrev();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goNext();
      } else if (event.key === 'Tab') {
        trapFocus(dialog, event);
      } else if (event.key === ' ' || event.key === 'Spacebar') {
        const tag = (event.target && event.target.tagName) || '';
        if (['BUTTON', 'INPUT', 'TEXTAREA', 'A'].includes(tag)) return;
        event.preventDefault();
        togglePause();
      }
    }

    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closeViewer();
    });
    overlay.querySelector('[data-story-close]').addEventListener('click', () => closeViewer());
    prevBtn.addEventListener('click', goPrev);
    nextBtn.addEventListener('click', goNext);
    playPauseBtn.addEventListener('click', togglePause);
    muteBtn.addEventListener('click', () => {
      const video = state.currentVideo;
      if (!video) return;
      video.muted = !video.muted;
      syncControls();
    });
    viewersToggle.addEventListener('click', toggleViewers);
    deleteBtn.addEventListener('click', deleteCurrentStory);
    viewersPanel.addEventListener('click', (event) => {
      if (event.target.closest('[data-story-viewers-close]')) closeViewersPanel();
      if (event.target.closest('[data-story-viewers-retry]')) loadViewers();
    });

    document.addEventListener('keydown', onKeydown);
    renderCurrentStory();
    const closeButton = overlay.querySelector('[data-story-close]');
    if (closeButton) closeButton.focus();
  }

  function setupStories() {
    const list = document.querySelector('[data-stories-list]');
    if (!list) return;
    list.addEventListener('click', (event) => {
      if (event.target.closest('[data-story-add]')) {
        event.preventDefault();
        openStoryComposer();
        return;
      }
      if (event.target.closest('[data-stories-retry]')) {
        loadStories();
        return;
      }
      const opener = event.target.closest('[data-story-open-user]');
      if (!opener) return;
      const groups = groupStories(storyData, App.state.user && App.state.user.id);
      const index = groups.findIndex(
        (group) => String(group.userId) === String(opener.dataset.storyOpenUser)
      );
      if (index === -1) return;
      openStoryViewer(groups, index, opener);
    });
    loadStories();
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
    setupComposer();
    setupStories();
    try {
      await loadFeed(document.querySelector('[data-feed]'));
    } catch (error) {
      document.querySelector('[data-feed]').innerHTML = App.empty({
        icon: '!',
        title: 'We could not load the feed',
        text: error.message,
        action: '<button class="btn btn-secondary" data-retry>Try again</button>'
      });
    }
  };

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

  let notificationsPageLoading = false;
  let notificationsRefreshTimer = null;
  let notificationsRefreshPending = false;

  function setNotificationsUnread(count) {
    const value = Math.max(0, Number(count) || 0);
    const summary = document.querySelector('[data-notifications-summary]');
    if (!summary) return;
    summary.textContent = value
      ? `${value} unread update${value === 1 ? '' : 's'}`
      : 'You are all caught up.';
    App.applyUnreadCounts({ notificationUnread: value });
    const markAll = document.querySelector('[data-mark-all]');
    if (markAll) {
      markAll.hidden = value === 0;
      markAll.disabled = value === 0;
      if (value === 0) markAll.removeAttribute('aria-busy');
    }
  }

  function scheduleNotificationsRefresh() {
    if (document.hidden || window.location.pathname.replace(/\/+$/, '') !== '/notifications') {
      return;
    }
    if (notificationsPageLoading) {
      notificationsRefreshPending = true;
      return;
    }
    if (notificationsRefreshTimer) return;
    notificationsRefreshTimer = window.setTimeout(() => {
      notificationsRefreshTimer = null;
      if (document.hidden || window.location.pathname.replace(/\/+$/, '') !== '/notifications') {
        return;
      }
      if (notificationsPageLoading) {
        notificationsRefreshPending = true;
        return;
      }
      App.pages.notifications({});
    }, 150);
  }

  App.pages.notifications = async function notifications() {
    if (notificationsPageLoading) return;
    notificationsPageLoading = true;
    try {
      App.loading('Loading notifications…');
      let data;
      try {
        data = await App.api('/api/notifications');
      } catch (error) {
        App.error(error.message, () => App.pages.notifications({}));
        return;
      }

      const list = data.notifications || [];
      const unread =
        data.unreadCount !== undefined
          ? Math.max(0, Number(data.unreadCount) || 0)
          : list.filter((item) => !item.isRead).length;
      App.applyUnreadCounts({ notificationUnread: unread });

      App.render(`<div class="narrow-layout">
      <div class="page-head-row">
        <div><h1>Notifications</h1><p data-notifications-summary>${unread ? `${unread} unread update${unread === 1 ? '' : 's'}` : 'You are all caught up.'}</p></div>
        <button type="button" class="btn btn-secondary btn-sm" data-mark-all${unread ? '' : ' hidden disabled'}>Mark all as read</button>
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
                      ${
                        item.unreadable
                          ? '<span>Message unavailable</span>'
                          : item.body
                            ? `<span>${App.esc(item.body)}</span>`
                            : ''
                      }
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
          button.disabled = true;
          button.setAttribute('aria-busy', 'true');
          try {
            const result = await App.api(`/api/notifications/${id}/read`, { method: 'POST', body: {} });
            button.classList.remove('is-unread');
            const dot = button.querySelector('.notif-dot');
            if (dot) dot.remove();
            const remaining = document.querySelectorAll('.notification.is-unread').length;
            setNotificationsUnread(result && result.count !== undefined ? result.count : remaining);
            try {
              await App.refreshUnread();
            } catch {
              /* badge refresh is not critical */
            }
          } catch (error) {
            button.disabled = false;
            button.removeAttribute('aria-busy');
            App.toast(error.message || 'Could not mark notification as read.', 'error');
            if (link) {
              try {
                await App.refreshUnread();
              } catch {
                /* badge refresh is not critical */
              }
              window.location.assign(link);
              return;
            }
            try {
              await App.pages.notifications({});
            } catch {
              /* keep the current view available for retry */
            }
            return;
          }
          button.removeAttribute('aria-busy');
          if (link) window.location.assign(link);
        });
      });

      const markAll = document.querySelector('[data-mark-all]');
      if (markAll) {
        markAll.addEventListener('click', async () => {
          markAll.disabled = true;
          markAll.setAttribute('aria-busy', 'true');
          try {
            const result = await App.api('/api/notifications/read-all', { method: 'POST', body: {} });
            document.querySelectorAll('.notification.is-unread').forEach((item) => {
              item.classList.remove('is-unread');
              const dot = item.querySelector('.notif-dot');
              if (dot) dot.remove();
            });
            setNotificationsUnread(result && result.count !== undefined ? result.count : 0);
            try {
              await App.refreshUnread();
            } catch {
              /* badge refresh is not critical */
            }
            App.toast('All notifications marked as read.');
          } catch (error) {
            markAll.disabled = false;
            App.toast(error.message, 'error');
          } finally {
            if (markAll.isConnected) markAll.removeAttribute('aria-busy');
          }
        });
      }
    } finally {
      notificationsPageLoading = false;
      if (notificationsRefreshPending) {
        notificationsRefreshPending = false;
        scheduleNotificationsRefresh();
      }
    }
  };

  document.addEventListener('oc:realtime-event', (event) => {
    const detail = (event && event.detail) || {};
    const data = detail.data || {};
    const onNotificationsPage =
      window.location.pathname.replace(/\/+$/, '') === '/notifications';
    if (detail.event === 'notification:new') {
      if (!onNotificationsPage || document.hidden) return;
      if (data.notificationUnread !== undefined) {
        setNotificationsUnread(data.notificationUnread);
      }
      scheduleNotificationsRefresh();
      return;
    }
    if (detail.event === 'notification:read' || detail.event === 'notification:unread') {
      if (!onNotificationsPage || document.hidden) return;
      if (data.count !== undefined) setNotificationsUnread(data.count);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (window.location.pathname.replace(/\/+$/, '') !== '/notifications') return;
    scheduleNotificationsRefresh();
  });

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
