'use strict';

/* Optical Community — authenticated app core.
   Shared utilities, app shell behaviour, router and community post UI. */

window.OCApp = window.OCApp || { pages: {}, state: {} };

(function () {
  const App = window.OCApp;
  const view = document.getElementById('appView');
  const modalRoot = document.getElementById('modalRoot');
  const toastStack = document.getElementById('toastStack');
  if (!view) return;

  const ROLE_LABELS = {
    student: 'Optical Student',
    optometrist: 'Optometrist',
    optician: 'Optician',
    optical_technician: 'Optical Technician',
    shop_owner: 'Optical Shop Owner',
    company: 'Optical Company',
    trainer: 'Trainer / Educator',
    recruiter: 'Recruiter',
    professional: 'Optical Professional',
    employer: 'Employer'
  };

  App.ROLE_LABELS = ROLE_LABELS;
  App.ROLE_OPTIONS = [
    'student',
    'optometrist',
    'optician',
    'optical_technician',
    'shop_owner',
    'company',
    'trainer',
    'recruiter'
  ];
  App.JOB_TYPES = ['Full-time', 'Part-time', 'Internship', 'Training'];
  App.COURSE_CATEGORIES = [
    'Optometry',
    'Opticianry',
    'Contact Lenses',
    'Optical Lab',
    'Clinical Skills',
    'Practice Management',
    'Sales & Service',
    'Continuing Education'
  ];
  App.COURSE_LEVELS = ['Beginner', 'Intermediate', 'Advanced'];
  App.JOB_CATEGORIES = [
    'Optometry',
    'Opticianry',
    'Optical Sales',
    'Lab & Manufacturing',
    'Clinical Support',
    'Education & Training',
    'Management',
    'Recruitment'
  ];

  App.state = {
    user: null,
    unread: 0,
    counts: { connections: 0, incoming: 0, outgoing: 0 }
  };

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  const escapeMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(
      /[&<>"']/g,
      (character) => escapeMap[character]
    );
  }

  function escAttr(value) {
    return esc(value);
  }

  // Web image paths are stored as site-relative URLs such as
  // /uploads/posts/... . Turn them into absolute URLs so the browser resolves
  // them against the application origin in every preview context.
  function assetUrl(value) {
    const path = String(value === null || value === undefined ? '' : value).trim();
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
    return `${window.location.origin}${path.startsWith('/') ? path : `/${path}`}`;
  }

  function initials(name) {
    return window.OC.initials(name);
  }

  function roleLabel(role) {
    return ROLE_LABELS[role] || 'Optical Professional';
  }

  function parseDate(value) {
    if (!value) return null;
    const normal = String(value).includes('T') ? value : String(value).replace(' ', 'T') + 'Z';
    const date = new Date(normal);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function timeAgo(value) {
    const date = parseDate(value);
    if (!date) return '';
    const seconds = Math.round((Date.now() - date.getTime()) / 1000);
    if (seconds < 45) return 'Just now';
    if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}m`;
    if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
    if (seconds < 604800) return `${Math.round(seconds / 86400)}d`;
    if (seconds < 2592000) return `${Math.round(seconds / 604800)}w`;
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);
  }

  function fullDate(value) {
    const date = parseDate(value);
    if (!date) return '';
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }).format(date);
  }

  function api(url, options) {
    return window.OC.api(url, options);
  }

  function avatar(user, extraClass = '') {
    const source = user && user.profilePicture;
    const name = (user && user.name) || 'Optical Community';
    const classes = `app-avatar ${extraClass}`.trim();
    if (source) {
      return `<span class="${classes}"><img src="${escAttr(source)}" alt="" loading="lazy"></span>`;
    }
    return `<span class="${classes}" aria-hidden="true">${esc(initials(name))}</span>`;
  }

  function toast(message, tone = 'success') {
    if (!toastStack) return;
    const node = document.createElement('div');
    node.className = `oc-toast oc-toast-${tone}`;
    node.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    node.innerHTML = `<span>${esc(message)}</span><button type="button" aria-label="Dismiss">×</button>`;
    node.querySelector('button').addEventListener('click', () => node.remove());
    toastStack.appendChild(node);
    window.setTimeout(() => node.remove(), 5000);
  }

  function render(html, { scroll = true } = {}) {
    view.innerHTML = html;
    if (scroll) window.scrollTo({ top: 0, behavior: 'instant' in document.documentElement.style ? 'instant' : 'auto' });
  }

  function loading(label = 'Loading…') {
    render(
      `<div class="app-loading" role="status" aria-live="polite">
        <span class="spinner spinner-dark" aria-hidden="true"></span>
        <span>${esc(label)}</span>
      </div>`
    );
  }

  function errorState(message, retry) {
    render(
      `<div class="state-card">
        <div class="state-icon state-icon-error" aria-hidden="true">!</div>
        <h2>Something went wrong</h2>
        <p>${esc(message || 'We could not load this page.')}</p>
        <button type="button" class="btn btn-secondary" data-retry>Try again</button>
      </div>`
    );
    const button = view.querySelector('[data-retry]');
    if (button && retry) button.addEventListener('click', retry);
  }

  function emptyState({ icon = '✦', title, text = '', action = '' }) {
    return `<div class="state-card">
      <div class="state-icon" aria-hidden="true">${esc(icon)}</div>
      <h2>${esc(title)}</h2>
      ${text ? `<p>${esc(text)}</p>` : ''}
      ${action}
    </div>`;
  }

  let modalTrigger = null;
  let lastOutsideTrigger = null;
  let lastModalFocus = null;
  let modalTitleCounter = 0;

  function isModalControlVisible(element) {
    if (!element || !element.isConnected) return false;
    if (element.hidden || element.closest('[hidden]') || element.disabled) return false;
    if (element.getAttribute('aria-hidden') === 'true') return false;
    const closedDetails = element.closest('details:not([open])');
    if (closedDetails && closedDetails.querySelector(':scope > summary') !== element) return false;
    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (typeof element.checkVisibility === 'function' && !element.checkVisibility({ checkVisibilityCSS: true })) return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  }

  function activeDialog() {
    if (!modalRoot || modalRoot.hidden) return null;
    return modalRoot.querySelector('.oc-modal');
  }

  function dialogFocusable(dialog) {
    return Array.from(
      dialog.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter(isModalControlVisible);
  }

  function focusDialogContainer(dialog) {
    if (!dialog) return;
    if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
    dialog.focus({ preventScroll: true });
  }

  function nameDialog(dialog) {
    const heading = dialog.querySelector('.oc-modal-head h2, .oc-modal-head h1, .oc-modal-head h3, h1, h2, h3');
    if (!heading) return;
    let id = heading.id;
    const owner = id ? document.getElementById(id) : null;
    if (!id || (owner && owner !== heading)) {
      do {
        id = 'oc-modal-title-' + ++modalTitleCounter;
      } while (document.getElementById(id));
      heading.id = id;
    }
    dialog.setAttribute('aria-labelledby', id);
  }

  function initialModalFocus(dialog) {
    const explicit = dialog.querySelector('[autofocus]');
    if (isModalControlVisible(explicit)) return explicit;
    const fields = Array.from(
      dialog.querySelectorAll(
        'input:not([type="hidden"]):not([type="file"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([disabled]), textarea:not([disabled]), select:not([disabled])'
      )
    ).filter((element) => isModalControlVisible(element) && element.getAttribute('tabindex') !== '-1');
    if (fields.length) return fields[0];
    const actions = Array.from(
      dialog.querySelectorAll('.oc-modal-actions button:not([disabled]), .oc-modal-actions a[href]')
    ).filter(isModalControlVisible);
    return (
      actions.find((element) => element.classList.contains('btn-secondary') && !element.matches('[data-confirm]')) ||
      actions.find((element) => !element.matches('[data-confirm], .btn-danger, .danger-text, .icon-btn')) ||
      null
    );
  }

  document.addEventListener('click', (event) => {
    if (!event.target || typeof event.target.closest !== 'function') return;
    const trigger = event.target.closest('button, a[href], [role="button"], summary, input[type="submit"], input[type="button"]');
    if (trigger && !trigger.closest('#modalRoot')) lastOutsideTrigger = trigger;
  }, true);

  function openModal(html) {
    if (!modalRoot) return null;
    const alreadyOpen = Boolean(activeDialog());
    if (!alreadyOpen) {
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement) {
        modalTrigger = active;
      } else {
        modalTrigger = lastOutsideTrigger && lastOutsideTrigger.isConnected ? lastOutsideTrigger : null;
      }
    }
    modalRoot.hidden = false;
    modalRoot.innerHTML = `<div class="oc-modal-backdrop" data-modal-close></div>
      <div class="oc-modal" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
    document.body.classList.add('modal-open');
    const dialog = modalRoot.querySelector('.oc-modal');
    lastModalFocus = null;
    nameDialog(dialog);
    if (!dialog.hasAttribute('aria-label') && !dialog.hasAttribute('aria-labelledby')) {
      dialog.setAttribute('aria-label', 'Dialog');
    }
    const target = initialModalFocus(dialog);
    window.setTimeout(() => {
      if (!dialog.isConnected || modalRoot.hidden) return;
      if (target && isModalControlVisible(target)) target.focus({ preventScroll: true });
      else focusDialogContainer(dialog);
    }, 40);
    return dialog;
  }

  function restoreModalFocus() {
    let target = modalTrigger;
    modalTrigger = null;
    if (!target || typeof target.focus !== 'function') return;
    if (target === document.body || target === document.documentElement) return;
    if (!isModalControlVisible(target)) {
      // Menu actions live inside a closed <details>; return focus to its summary.
      const details = typeof target.closest === 'function' ? target.closest('details') : null;
      const summary = details ? details.querySelector(':scope > summary') : null;
      target = summary && isModalControlVisible(summary) ? summary : null;
    }
    if (target) target.focus();
  }

  function closeModal() {
    if (!modalRoot) return;
    const hadModal = !modalRoot.hidden || modalRoot.innerHTML !== '';
    modalRoot.hidden = true;
    modalRoot.innerHTML = '';
    document.body.classList.remove('modal-open');
    if (hadModal) restoreModalFocus();
  }

  document.addEventListener('keydown', (event) => {
    const dialog = activeDialog();
    if (!dialog) return;
    if (event.key === 'Escape') {
      if (event.defaultPrevented) return;
      event.preventDefault();
      closeModal();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = dialogFocusable(dialog);
    const active = document.activeElement;
    if (!focusable.length) {
      event.preventDefault();
      focusDialogContainer(dialog);
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!dialog.contains(active) || active === dialog) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  });

  document.addEventListener('focusin', (event) => {
    const dialog = activeDialog();
    if (!dialog) {
      lastModalFocus = null;
      return;
    }
    if (dialog.contains(event.target)) {
      if (event.target !== dialog) lastModalFocus = event.target;
      return;
    }
    if (lastModalFocus && dialog.contains(lastModalFocus) && isModalControlVisible(lastModalFocus)) {
      lastModalFocus.focus({ preventScroll: true });
      return;
    }
    const focusable = dialogFocusable(dialog);
    if (focusable.length) focusable[0].focus({ preventScroll: true });
    else focusDialogContainer(dialog);
  });

  function confirmDialog(message, { title = 'Please confirm', confirmLabel = 'Confirm', danger = true } = {}) {
    return new Promise((resolve) => {
      const dialog = openModal(`
        <div class="oc-modal-head">
          <h2>${esc(title)}</h2>
          <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
        </div>
        <p class="oc-modal-text">${esc(message)}</p>
        <div class="oc-modal-actions">
          <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm>${esc(confirmLabel)}</button>
        </div>
      `);
      if (!dialog) return resolve(false);
      const finish = (value) => {
        closeModal();
        resolve(value);
      };
      dialog.querySelector('[data-confirm]').addEventListener('click', () => finish(true));
      dialog.querySelectorAll('[data-modal-close]').forEach((element) => {
        element.addEventListener('click', () => finish(false));
      });
    });
  }

  // Reads an image file and downsizes it in the browser so uploads stay small.
  function readImage(file, maxDimension = 1600) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('Choose an image first.'));
      if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
        return reject(new Error('Choose a JPEG, PNG or WebP image.'));
      }
      if (file.size > 8 * 1024 * 1024) {
        return reject(new Error('Choose an image smaller than 8 MB.'));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('We could not read that image.'));
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error('That image could not be opened.'));
        image.onload = () => {
          const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
          const width = Math.max(1, Math.round(image.width * scale));
          const height = Math.max(1, Math.round(image.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext('2d');
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, width, height);
          context.drawImage(image, 0, 0, width, height);
          const output =
            file.type === 'image/png' ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.88);
          resolve(output);
        };
        image.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  // ---------------------------------------------------------------------------
  // Post card
  // ---------------------------------------------------------------------------

  function postCard(post) {
    const author = post.author || {};
    const link = `/profile/${post.userId}`;
    const ownerActions = [];
    if (post.canEdit) ownerActions.push('<button type="button" data-post-edit>Edit post</button>');
    if (post.canDelete) ownerActions.push('<button type="button" data-post-delete>Delete post</button>');
    if (!post.canEdit) ownerActions.push('<button type="button" data-post-report>Report post</button>');

    return `<article class="feed-card post-card" id="post-${post.id}" data-post-id="${post.id}">
      <header class="post-head">
        <a class="post-author" href="${link}">
          ${avatar(author, 'app-avatar-md')}
          <span class="post-author-copy">
            <strong>${esc(author.name || 'Community member')}</strong>
            <span class="post-author-role">${esc(roleLabel(author.role))}</span>
            ${author.headline ? `<span class="post-author-headline">${esc(author.headline)}</span>` : ''}
            <span class="post-time"><time datetime="${escAttr(post.createdAt)}">${esc(timeAgo(post.createdAt))}</time>${post.updatedAt ? ' · edited' : ''}</span>
          </span>
        </a>
        <details class="post-menu">
          <summary aria-label="Post options">⋯</summary>
          <div class="post-menu-panel">
            ${ownerActions.join('')}
          </div>
        </details>
      </header>
      ${author.isAdmin ? '<span class="admin-chip">Admin</span>' : ''}
      ${post.content ? `<div class="post-content">${esc(post.content)}</div>` : ''}
      ${post.imagePath ? `<div class="post-image"><img src="${escAttr(assetUrl(post.imagePath))}" alt="Image shared by ${escAttr(author.name || 'a member')}" loading="lazy"></div>` : ''}
      <div class="post-stats">
        <span data-like-count>${post.likeCount || 0} ${post.likeCount === 1 ? 'reaction' : 'reactions'}</span>
        <span><span data-comment-count>${post.commentCount || 0}</span> comments · <span data-share-count>${post.shareCount || 0}</span> shares</span>
      </div>
      <div class="post-actions">
        <button type="button" class="post-action${post.likedByMe ? ' is-active' : ''}" data-post-like aria-pressed="${post.likedByMe ? 'true' : 'false'}">
          <svg viewBox="0 0 24 24" fill="${post.likedByMe ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.3a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14Z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>
          <span>Like</span>
        </button>
        <button type="button" class="post-action" data-post-comments-toggle>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.4-.7L3 21l1.8-5.6a8.4 8.4 0 1 1 16.2-3.9Z"/></svg>
          <span>Comment</span>
        </button>
        <button type="button" class="post-action" data-post-share>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M16 6l-4-4-4 4M12 2v14"/></svg>
          <span>Share</span>
        </button>
      </div>
      <div class="post-comments" data-post-comments hidden>
        <div class="comment-list" data-comment-list>
          <div class="comment-loading"><span class="spinner spinner-dark" aria-hidden="true"></span></div>
        </div>
        <form class="comment-form" data-comment-form>
          <div class="comment-replying" data-replying hidden>
            Replying to <strong data-replying-name></strong>
            <button type="button" data-cancel-reply aria-label="Cancel reply">×</button>
          </div>
          <div class="comment-input-row">
            ${avatar(App.state.user, 'app-avatar-sm')}
            <input type="text" name="comment" maxlength="1000" placeholder="Add a comment…" aria-label="Add a comment" autocomplete="off">
            <button type="submit" class="btn btn-primary btn-sm">Send</button>
          </div>
          <input type="hidden" name="parentId" value="">
        </form>
      </div>
    </article>`;
  }

  function commentItem(comment) {
    return `<div class="comment${comment.parentId ? ' comment-reply' : ''}" data-comment-id="${comment.id}">
      <a href="/profile/${comment.userId}">${avatar(comment.author, 'app-avatar-xs')}</a>
      <div class="comment-body">
        <div class="comment-bubble">
          <a class="comment-name" href="/profile/${comment.userId}">${esc(comment.author.name)}</a>
          <span class="comment-role">${esc(comment.author.roleLabel || '')}</span>
          <p>${esc(comment.content)}</p>
        </div>
        <div class="comment-meta">
          <time>${esc(timeAgo(comment.createdAt))}</time>
          <button type="button" data-comment-reply data-comment-name="${escAttr(comment.author.name)}">Reply</button>
          ${comment.canDelete ? '<button type="button" data-comment-delete>Delete</button>' : ''}
        </div>
      </div>
    </div>`;
  }

  function renderComments(container, comments) {
    if (!comments.length) {
      container.innerHTML = '<p class="comment-empty">No comments yet. Start the conversation.</p>';
      return;
    }
    const parents = new Map();
    comments.forEach((comment) => {
      if (!comment.parentId) parents.set(comment.id, []);
    });
    const roots = [];
    comments.forEach((comment) => {
      if (!comment.parentId) roots.push(comment);
      else if (parents.has(comment.parentId)) parents.get(comment.parentId).push(comment);
      else roots.push(comment);
    });
    let html = '';
    roots.forEach((comment) => {
      html += commentItem(comment);
      const replies = parents.get(comment.id) || [];
      replies.forEach((reply) => {
        html += commentItem(reply);
      });
    });
    container.innerHTML = html;
  }

  async function loadComments(card) {
    const list = card.querySelector('[data-comment-list]');
    if (!list) return;
    const id = card.dataset.postId;
    try {
      const data = await api(`/api/posts/${id}/comments`);
      renderComments(list, data.comments || []);
    } catch (error) {
      list.innerHTML = `<p class="comment-empty">${esc(error.message)}</p>`;
    }
  }

  function setPostCard(post) {
    const existing = document.getElementById(`post-${post.id}`);
    if (!existing) return;
    const wrapper = document.createElement('div');
    wrapper.innerHTML = postCard(post);
    const replacement = wrapper.firstElementChild;
    existing.replaceWith(replacement);
    if (replacement.classList.contains('post-card')) {
      const comments = replacement.querySelector('[data-post-comments]');
      if (comments) comments.hidden = true;
    }
  }

  function updatePostStats(card, post) {
    card.querySelector('[data-like-count]').textContent =
      `${post.likeCount} ${post.likeCount === 1 ? 'reaction' : 'reactions'}`;
    card.querySelector('[data-comment-count]').textContent = String(post.commentCount);
    card.querySelector('[data-share-count]').textContent = String(post.shareCount);
  }

  async function refreshPostCard(card) {
    const id = card.dataset.postId;
    try {
      const data = await api(`/api/posts/${id}`);
      return data.post || null;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Global delegated interactions
  // ---------------------------------------------------------------------------

  document.addEventListener('click', async (event) => {
    const closeButton = event.target.closest('[data-modal-close]');
    if (closeButton) {
      closeModal();
      return;
    }

    const retry = event.target.closest('[data-retry]');
    if (retry) {
      window.location.reload();
      return;
    }

    const menuLink = event.target.closest('.post-menu-panel button');
    if (menuLink) {
      const details = menuLink.closest('details');
      if (details) details.open = false;
    }

    const likeButton = event.target.closest('[data-post-like]');
    if (likeButton) {
      const card = likeButton.closest('[data-post-id]');
      if (!card || likeButton.dataset.busy) return;
      likeButton.dataset.busy = '1';
      try {
        const data = await api(`/api/posts/${card.dataset.postId}/like`, {
          method: 'POST',
          body: {}
        });
        likeButton.classList.toggle('is-active', data.liked);
        likeButton.setAttribute('aria-pressed', String(data.liked));
        likeButton.querySelector('svg').setAttribute('fill', data.liked ? 'currentColor' : 'none');
        card.querySelector('[data-like-count]').textContent =
          `${data.likeCount} ${data.likeCount === 1 ? 'reaction' : 'reactions'}`;
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        delete likeButton.dataset.busy;
      }
      return;
    }

    const commentToggle = event.target.closest('[data-post-comments-toggle]');
    if (commentToggle) {
      const card = commentToggle.closest('[data-post-id]');
      const panel = card.querySelector('[data-post-comments]');
      const willOpen = panel.hidden;
      panel.hidden = !willOpen;
      if (willOpen) {
        await loadComments(card);
        const input = panel.querySelector('input[name="comment"]');
        if (input) input.focus({ preventScroll: true });
      }
      return;
    }

    const replyButton = event.target.closest('[data-comment-reply]');
    if (replyButton) {
      const card = replyButton.closest('[data-post-id]');
      const comment = replyButton.closest('[data-comment-id]');
      const form = card.querySelector('[data-comment-form]');
      form.querySelector('[name="parentId"]').value = comment.dataset.commentId;
      form.querySelector('[data-replying]').hidden = false;
      form.querySelector('[data-replying-name]').textContent = replyButton.dataset.commentName;
      form.querySelector('[name="comment"]').focus({ preventScroll: true });
      return;
    }

    const cancelReply = event.target.closest('[data-cancel-reply]');
    if (cancelReply) {
      const form = cancelReply.closest('[data-comment-form]');
      form.querySelector('[name="parentId"]').value = '';
      form.querySelector('[data-replying]').hidden = true;
      return;
    }

    const deleteComment = event.target.closest('[data-comment-delete]');
    if (deleteComment) {
      const card = deleteComment.closest('[data-post-id]');
      const comment = deleteComment.closest('[data-comment-id]');
      const ok = await confirmDialog('Delete this comment? This cannot be undone.', {
        confirmLabel: 'Delete',
        title: 'Delete comment'
      });
      if (!ok) return;
      try {
        await api(`/api/comments/${comment.dataset.commentId}`, { method: 'DELETE' });
        await loadComments(card);
        const post = await refreshPostCard(card);
        if (post) updatePostStats(card, post);
        toast('Comment deleted.');
      } catch (error) {
        toast(error.message, 'error');
      }
      return;
    }

    const shareButton = event.target.closest('[data-post-share]');
    if (shareButton) {
      const card = shareButton.closest('[data-post-id]');
      const id = card.dataset.postId;
      try {
        const data = await api(`/api/posts/${id}/share`, { method: 'POST', body: {} });
        card.querySelector('[data-share-count]').textContent = String(data.shareCount);
        const url = `${window.location.origin}${window.location.pathname}#post-${id}`;
        if (navigator.share) {
          await navigator.share({ title: 'Optical Community post', url });
        } else if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(url);
          toast('Post link copied to your clipboard.');
        } else {
          openModal(`<div class="oc-modal-head"><h2>Share post</h2>
            <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button></div>
            <p class="oc-modal-text">Copy this link to share the post:</p>
            <input class="modal-input" type="text" value="${escAttr(url)}" readonly>
            <div class="oc-modal-actions"><button type="button" class="btn btn-primary" data-modal-close>Done</button></div>`);
          const input = modalRoot.querySelector('input');
          if (input) {
            input.select();
            document.execCommand('copy');
            toast('Post link copied.');
          }
        }
      } catch (error) {
        if (error && error.name === 'AbortError') return;
        toast(error.message, 'error');
      }
      return;
    }

    const editButton = event.target.closest('[data-post-edit]');
    if (editButton) {
      const card = editButton.closest('[data-post-id]');
      const id = card.dataset.postId;
      const content = card.querySelector('.post-content');
      const image = card.querySelector('.post-image img');
      let editImageData = '';
      openModal(`
        <div class="oc-modal-head">
          <h2>Edit your post</h2>
          <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
        </div>
        <form data-edit-post-form>
          <label class="field">
            <span class="field-label">Post</span>
            <textarea name="content" rows="5" maxlength="3000">${esc(content ? content.textContent : '')}</textarea>
          </label>
          ${
            image
              ? `<div class="edit-current-image"><img src="${escAttr(assetUrl(image.getAttribute('src')))}" alt="Current post image"><label class="check-row"><input type="checkbox" name="removeImage"> Remove the current image</label></div>`
              : ''
          }
          <label class="composer-attach edit-attach" title="Add or replace a photo">
            <span>${image ? 'Replace photo' : 'Add photo'}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" data-edit-image-input hidden>
          </label>
          <div class="composer-preview" data-edit-image-preview hidden>
            <img alt="Selected replacement image preview">
            <button type="button" class="image-remove" data-edit-remove-image aria-label="Remove selected image">×</button>
          </div>
          <div class="oc-modal-actions">
            <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
            <button type="submit" class="btn btn-primary">Save changes</button>
          </div>
        </form>
      `);
      const form = modalRoot.querySelector('[data-edit-post-form]');
      const editInput = form.querySelector('[data-edit-image-input]');
      const editPreview = form.querySelector('[data-edit-image-preview]');
      const editPreviewImage = editPreview.querySelector('img');
      editInput.addEventListener('change', async () => {
        const file = editInput.files && editInput.files[0];
        if (!file) return;
        try {
          editImageData = await App.readImage(file, 1600);
          editPreviewImage.src = editImageData;
          editPreview.hidden = false;
          if (form.removeImage) form.removeImage.checked = false;
        } catch (error) {
          toast(error.message, 'error');
          editInput.value = '';
        }
      });
      form.querySelector('[data-edit-remove-image]').addEventListener('click', () => {
        editImageData = '';
        editInput.value = '';
        editPreview.hidden = true;
      });
      form.addEventListener('submit', async (submitEvent) => {
        submitEvent.preventDefault();
        const button = form.querySelector('[type="submit"]');
        button.disabled = true;
        const body = { content: form.content.value };
        if (editImageData) body.image = editImageData;
        if (form.removeImage && form.removeImage.checked) body.removeImage = true;
        try {
          const data = await api(`/api/posts/${id}`, { method: 'PATCH', body });
          closeModal();
          setPostCard(data.post);
          toast('Post updated.');
        } catch (error) {
          toast(error.message, 'error');
          button.disabled = false;
        }
      });
      return;
    }

    const deleteButton = event.target.closest('[data-post-delete]');
    if (deleteButton) {
      const card = deleteButton.closest('[data-post-id]');
      const ok = await confirmDialog('Delete this post? This cannot be undone.', {
        confirmLabel: 'Delete',
        title: 'Delete post'
      });
      if (!ok) return;
      try {
        await api(`/api/posts/${card.dataset.postId}`, { method: 'DELETE' });
        card.remove();
        toast('Post deleted.');
      } catch (error) {
        toast(error.message, 'error');
      }
      return;
    }

    const reportButton = event.target.closest('[data-post-report]');
    if (reportButton) {
      const card = reportButton.closest('[data-post-id]');
      openReportModal('post', card.dataset.postId);
    }
  });

  document.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-comment-form]');
    if (!form) return;
    event.preventDefault();
    const card = form.closest('[data-post-id]');
    const input = form.querySelector('[name="comment"]');
    const content = input.value.trim();
    if (!content) return;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const parentId = Number.parseInt(form.querySelector('[name="parentId"]').value, 10);
      await api(`/api/posts/${card.dataset.postId}/comments`, {
        method: 'POST',
        body: { content, parentId: Number.isFinite(parentId) ? parentId : null }
      });
      input.value = '';
      form.querySelector('[name="parentId"]').value = '';
      form.querySelector('[data-replying]').hidden = true;
      await loadComments(card);
      const post = await refreshPostCard(card);
      if (post) updatePostStats(card, post);
      else {
        const count = card.querySelector('[data-comment-count]');
        count.textContent = String(Number(count.textContent) + 1);
      }
      toast('Comment added.');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  function openReportModal(targetType, targetId) {
    const dialog = openModal(`
      <div class="oc-modal-head">
        <h2>Report ${esc(targetType)}</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <p class="oc-modal-text">Tell the administrators what is wrong. Reports are confidential.</p>
      <form data-report-form>
        <label class="field">
          <span class="field-label">Reason</span>
          <textarea name="reason" rows="4" maxlength="1000" placeholder="e.g. Spam, misleading job, harassment…" required></textarea>
        </label>
        <div class="oc-modal-actions">
          <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
          <button type="submit" class="btn btn-primary">Send report</button>
        </div>
      </form>
    `);
    const form = dialog.querySelector('[data-report-form]');
    form.addEventListener('submit', async (submitEvent) => {
      submitEvent.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        const data = await api('/api/reports', {
          method: 'POST',
          body: { targetType, targetId: Number(targetId), reason: form.reason.value }
        });
        closeModal();
        toast(data.message || 'Thank you. An administrator will review this report.');
      } catch (error) {
        toast(error.message, 'error');
        button.disabled = false;
      }
    });
  }

  App.openReportModal = openReportModal;

  // ---------------------------------------------------------------------------
  // Notification badge
  // ---------------------------------------------------------------------------

  function applyUnreadCounts(counts = {}) {
    if (counts.notificationUnread !== undefined) {
      const value = Math.max(0, Number(counts.notificationUnread) || 0);
      App.state.unread = value;
      document.querySelectorAll('[data-notif-badge]').forEach((badge) => {
        badge.textContent = String(value);
        badge.hidden = !value;
      });
    }
    if (counts.chatUnread !== undefined) {
      const value = Math.max(0, Number(counts.chatUnread) || 0);
      App.state.chatUnread = value;
      document.querySelectorAll('[data-chat-badge]').forEach((badge) => {
        badge.textContent = String(value);
        badge.hidden = !value;
      });
    }
  }

  document.addEventListener('oc:realtime-event', (event) => {
    const detail = (event && event.detail) || {};
    const type = detail.event;
    const data = detail.data || {};
    if (type === 'notification:new') {
      applyUnreadCounts({ notificationUnread: data.notificationUnread });
    } else if (type === 'notification:unread') {
      applyUnreadCounts({ notificationUnread: data.count });
    } else if (type === 'notification:read') {
      applyUnreadCounts({ notificationUnread: data.count });
      const markRead = (node) => {
        if (!node) return;
        node.classList.remove('is-unread');
        const dot = node.querySelector('.notif-dot');
        if (dot) dot.remove();
      };
      if (data.all) {
        document.querySelectorAll('.notification.is-unread').forEach(markRead);
      } else if (data.id) {
        document
          .querySelectorAll(`[data-notification-id="${Number(data.id)}"]`)
          .forEach(markRead);
      }
    }
  });

  async function refreshUnread() {
    try {
      const data = await api('/api/notifications/unread-count');
      applyUnreadCounts({ notificationUnread: data.count || 0 });
    } catch {
      /* not critical */
    }
    try {
      const chat = await api('/api/chat/unread-count');
      applyUnreadCounts({ chatUnread: chat.count || 0 });
    } catch {
      /* not critical */
    }
  }

  // ---------------------------------------------------------------------------
  // Routing
  // ---------------------------------------------------------------------------

  function currentPath() {
    const path = window.location.pathname.replace(/\/+$/, '');
    return path || '/';
  }

  function setActiveNav(section) {
    document.querySelectorAll('[data-nav]').forEach((link) => {
      const isActive = link.dataset.nav === section;
      link.classList.toggle('is-active', isActive);
      if (isActive) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    // Highlight the mobile "More" toggle when a secondary destination is active.
    const secondary = ['jobs', 'learning', 'create', 'profile'];
    document.querySelectorAll('.app-dock-more').forEach((menu) => {
      menu.classList.toggle('is-active', secondary.includes(section));
    });
  }

  function resolveRoute(path) {
    const parts = path.split('/').filter(Boolean);
    if (path === '/' ) return { name: 'home', params: {} };
    if (path === '/dashboard') return { name: 'home', params: {} };
    if (parts[0] === 'home') return { name: 'home', params: {} };
    if (parts[0] === 'network') return { name: 'network', params: {} };
    if (parts[0] === 'jobs') return { name: parts[1] ? 'job' : 'jobs', params: { id: parts[1] } };
    if (parts[0] === 'create') return { name: 'create', params: {} };
    if (parts[0] === 'notifications') return { name: 'notifications', params: {} };
    if (parts[0] === 'profile') return { name: 'profile', params: { id: parts[1] } };
    if (parts[0] === 'organization') return { name: 'organization', params: { id: parts[1] } };
    if (parts[0] === 'settings') return { name: 'settings', params: {} };
    if (parts[0] === 'applications') return { name: 'applications', params: {} };
    if (parts[0] === 'messages') return { name: 'messages', params: { id: parts[1] } };
    if (parts[0] === 'learning') {
      return { name: parts[1] ? 'course' : 'learning', params: { id: parts[1] } };
    }
    if (parts[0] === 'live') {
      return { name: parts[1] ? 'liveClass' : 'live', params: { id: parts[1] } };
    }
    if (parts[0] === 'certificate') return { name: 'certificate', params: { code: parts[1] } };
    if (parts[0] === 'admin') return { name: 'admin', params: { tab: parts[1] || 'overview' } };
    return { name: 'notfound', params: {} };
  }

  App.requireUser = function requireUser() {
    if (!App.state.user) {
      window.location.replace('/login?next=' + encodeURIComponent(currentPath()));
      return false;
    }
    return true;
  };

  App.go = function go(path, { replace = false } = {}) {
    if (replace) window.location.replace(path);
    else window.location.assign(path);
  };

  App.render = render;
  App.loading = loading;
  App.error = errorState;
  App.empty = emptyState;
  App.api = api;
  App.avatar = avatar;
  App.esc = esc;
  App.escAttr = escAttr;
  App.timeAgo = timeAgo;
  App.fullDate = fullDate;
  App.roleLabel = roleLabel;
  App.toast = toast;
  App.modal = openModal;
  App.closeModal = closeModal;
  App.confirm = confirmDialog;
  App.readImage = readImage;
  App.postCard = postCard;
  App.refreshUnread = refreshUnread;
  App.applyUnreadCounts = applyUnreadCounts;
  App.setActiveNav = setActiveNav;

  let currentRoute = '';
  async function router() {
    if (!App.state.user) return;
    const route = resolveRoute(currentPath());
    const page = App.pages[route.name] || App.pages.notfound;
    if (!page) return;
    currentRoute = route.name;
    const navSection = {
      job: 'jobs',
      organization: 'profile',
      applications: 'jobs',
      course: 'learning',
      live: 'learning',
      liveClass: 'learning',
      certificate: 'learning'
    };
    setActiveNav(navSection[route.name] || route.name);
    try {
      await page({ user: App.state.user, params: route.params, query: new URLSearchParams(window.location.search) });
    } catch (error) {
      console.error(error);
      errorState(error.message || 'We could not load this page.', router);
    }
    if (route.name === 'home' && window.location.hash.startsWith('#post-')) {
      const node = document.getElementById(window.location.hash.slice(1));
      if (node) node.scrollIntoView({ block: 'center' });
    }
  }

  App.reloadRoute = router;

  // Handle in-app navigation without full reloads where supported.
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-app-link]');
    if (!link) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    window.history.pushState({}, '', link.getAttribute('href'));
    router();
  });

  window.addEventListener('popstate', router);

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  async function boot() {
    let user = null;
    try {
      const data = await api('/api/me');
      user = data.user;
    } catch (error) {
      if (error.status === 401) {
        window.location.replace('/login?next=' + encodeURIComponent(currentPath()));
        return;
      }
      render(`<div class="state-card"><h2>Connection problem</h2>
        <p>${esc(error.message || 'We could not reach the server.')}</p>
        <button class="btn btn-secondary" data-retry>Try again</button></div>`);
      return;
    }

    App.state.user = user;
    window.OC.refreshAuthNav();
    refreshUnread();
    if (window.OCRealtime) window.OCRealtime.start();
    window.setInterval(refreshUnread, 60000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshUnread();
    });

    const paths = {
      home: '/home',
      network: '/network',
      jobs: '/jobs',
      create: '/create',
      notifications: '/notifications',
      profile: '/profile',
      settings: '/settings'
    };
    // Keep the mobile tab bar labels pointing at the section root.
    document.querySelectorAll('[data-nav]').forEach((link) => {
      const target = paths[link.dataset.nav];
      if (target && link.closest('.app-dock')) link.setAttribute('href', target);
    });

    await router();
  }

  // Wait until every page module has registered itself. `app-core.js` is loaded
  // before the feature modules, so booting on DOMContentLoaded avoids a race
  // where a direct visit to /admin or /profile falls back to "not found".
  if (document.readyState === 'complete') {
    boot();
  } else {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  }
})();
