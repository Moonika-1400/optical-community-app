'use strict';

/* Messages — personal and group chat with images, documents and videos. */

(function () {
  const App = window.OCApp;
  if (!App) return;

  const ATTACHMENT_LIMITS = {
    image: 3 * 1024 * 1024,
    document: 5 * 1024 * 1024,
    video: 8 * 1024 * 1024
  };

  let pollTimer = null;
  let activeConversation = null;
  let lastMessageId = 0;
  let pendingAttachment = null;

  function attachmentKind(file) {
    if (/^image\//i.test(file.type)) return 'image';
    if (/^video\//i.test(file.type)) return 'video';
    return 'document';
  }

  function readAttachment(file) {
    const kind = attachmentKind(file);
    if (file.size > ATTACHMENT_LIMITS[kind]) {
      return Promise.reject(
        new Error(
          `That ${kind} is too large. The limit is ${Math.round(ATTACHMENT_LIMITS[kind] / (1024 * 1024))} MB.`
        )
      );
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('We could not read that file.'));
      reader.onload = () => resolve({ name: file.name, dataUrl: String(reader.result) });
      reader.readAsDataURL(file);
    });
  }

  function attachmentHtml(attachment) {
    if (!attachment) return '';
    const path = App.escAttr(attachment.path);
    const name = App.esc(attachment.name || 'Attachment');
    if (attachment.type === 'image') {
      return `<img src="${path}" alt="${name}" loading="lazy">`;
    }
    if (attachment.type === 'video') {
      return `<video src="${path}" controls preload="metadata"></video>`;
    }
    return `<a class="chat-file" href="${path}" download="${name}" target="_blank" rel="noopener">
      <span aria-hidden="true">📄</span><span>${name}</span></a>`;
  }

  function messageHtml(message) {
    const body = message.body ? `<div>${App.esc(message.body).replace(/\n/g, '<br>')}</div>` : '';
    return `<div class="chat-row${message.mine ? ' is-mine' : ''}" data-msg-id="${message.id}">
      ${message.mine ? '' : App.avatar(message.author, 'app-avatar-xs')}
      <div>
        <div class="chat-bubble">${body}${attachmentHtml(message.attachment)}</div>
        <div class="chat-meta">${message.mine ? 'You' : App.esc(message.author.name)} · ${App.esc(
      App.timeAgo(message.createdAt)
    )}</div>
      </div>
    </div>`;
  }

  function previewText(conversation) {
    if (conversation.lastMessage) return conversation.lastMessage;
    if (conversation.lastAttachmentType === 'image') return 'Photo';
    if (conversation.lastAttachmentType === 'video') return 'Video';
    if (conversation.lastAttachmentType === 'document') return 'Document';
    return 'No messages yet';
  }

  function conversationItem(conversation) {
    const member = conversation.otherMember;
    const avatar = conversation.type === 'group'
      ? `<span class="app-avatar app-avatar-sm" aria-hidden="true">${App.esc(
          String(conversation.title || 'GC').slice(0, 2).toUpperCase()
        )}</span>`
      : App.avatar(member || { name: conversation.title }, 'app-avatar-sm');
    return `<a class="chat-list-item${
      activeConversation === conversation.id ? ' is-active' : ''
    }" href="/messages?c=${conversation.id}" data-conversation-id="${conversation.id}">
      ${avatar}
      <span class="chat-list-copy">
        <strong>${App.esc(conversation.title)}</strong>
        <span>${App.esc(previewText(conversation))}</span>
      </span>
      ${
        conversation.unreadCount
          ? `<span class="chat-unread">${conversation.unreadCount}</span>`
          : ''
      }
    </a>`;
  }

  function threadHead(conversation) {
    return `<div class="chat-thread-head">
      <div>
        <strong>${App.esc(conversation.title)}</strong>
        <span>${
          conversation.type === 'group'
            ? `${conversation.members.length} members`
            : conversation.otherMember
            ? App.esc(conversation.otherMember.roleLabel)
            : 'Personal chat'
        }</span>
      </div>
      ${
        conversation.type === 'group'
          ? '<button type="button" class="btn btn-ghost btn-xs" data-add-member>Add member</button>'
          : conversation.otherMember
          ? `<a class="btn btn-ghost btn-xs" href="/profile/${conversation.otherMember.id}">View profile</a>`
          : ''
      }
    </div>`;
  }

  function composerHtml() {
    return `<form class="chat-composer" data-chat-form>
        <label class="chat-attach" title="Attach an image, document or video">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21 12-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8L13 4.5a3.7 3.7 0 0 1 5.2 5.2L9.8 18a1.8 1.8 0 0 1-2.6-2.6l7.6-7.5"/></svg>
          <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.doc,.docx,.txt,.zip,video/mp4,video/webm" data-chat-file hidden>
          <span class="sr-only">Attach a file</span>
        </label>
        <input type="text" name="body" maxlength="4000" placeholder="Write a message…" aria-label="Write a message" autocomplete="off">
        <button type="submit" class="btn btn-primary btn-sm">Send</button>
      </form>
      <p class="chat-pending" data-chat-pending hidden></p>`;
  }

  function scrollThread() {
    const container = document.querySelector('[data-chat-messages]');
    if (container) container.scrollTop = container.scrollHeight;
  }

  function appendMessages(messages) {
    const container = document.querySelector('[data-chat-messages]');
    if (!container || !messages.length) return;
    const empty = container.querySelector('[data-chat-empty]');
    if (empty) empty.remove();
    container.insertAdjacentHTML('beforeend', messages.map(messageHtml).join(''));
    lastMessageId = messages[messages.length - 1].id;
    scrollThread();
  }

  let conversationsCache = [];

  async function loadConversations() {
    const data = await App.api('/api/chat/conversations');
    conversationsCache = data.conversations || [];
    return conversationsCache;
  }

  function renderList() {
    const list = document.querySelector('[data-chat-list]');
    if (!list) return;
    if (!conversationsCache.length) {
      list.innerHTML = `<div class="chat-empty">
        No conversations yet.<br>Start a personal or group chat with someone in the community.
      </div>`;
      return;
    }
    list.innerHTML = conversationsCache.map(conversationItem).join('');
  }

  function renderThreadShell(conversation, messages) {
    const thread = document.querySelector('[data-chat-thread]');
    if (!thread) return;
    thread.innerHTML = `${threadHead(conversation)}
      <div class="chat-messages" data-chat-messages>
        ${
          messages.length
            ? messages.map(messageHtml).join('')
            : '<p class="chat-empty" data-chat-empty>No messages yet. Say hello.</p>'
        }
      </div>
      ${composerHtml()}`;
    bindComposer(conversation);
    scrollThread();
  }

  function renderThreadPlaceholder() {
    const thread = document.querySelector('[data-chat-thread]');
    if (!thread) return;
    thread.innerHTML = `<div class="chat-empty">
      Choose a conversation, or start a new personal or group chat.
    </div>`;
  }

  async function openConversation(id) {
    activeConversation = Number(id);
    lastMessageId = 0;
    pendingAttachment = null;
    renderList();
    const thread = document.querySelector('[data-chat-thread]');
    if (thread) {
      thread.innerHTML = `<div class="app-loading"><span class="spinner spinner-dark" aria-hidden="true"></span><span>Loading conversation…</span></div>`;
    }
    try {
      const data = await App.api(`/api/chat/conversations/${id}/messages`);
      const messages = data.messages || [];
      lastMessageId = messages.length ? messages[messages.length - 1].id : 0;
      renderThreadShell(data.conversation, messages);
      await App.api(`/api/chat/conversations/${id}/read`, { method: 'POST', body: {} });
      const list = await loadConversations();
      const current = list.find((conversation) => conversation.id === activeConversation);
      if (current) {
        const head = document.querySelector('.chat-thread-head strong');
        if (head) head.textContent = current.title;
      }
      renderList();
      App.refreshUnread();
    } catch (error) {
      if (thread) thread.innerHTML = `<div class="chat-empty">${App.esc(error.message)}</div>`;
    }
  }

  function bindComposer(conversation) {
    const form = document.querySelector('[data-chat-form]');
    if (!form) return;
    const fileInput = form.querySelector('[data-chat-file]');
    const pending = document.querySelector('[data-chat-pending]');

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        pendingAttachment = await readAttachment(file);
        pending.hidden = false;
        pending.textContent = `Ready to send: ${pendingAttachment.name}`;
      } catch (error) {
        App.toast(error.message, 'error');
        fileInput.value = '';
      }
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      const body = form.body.value.trim();
      if (!body && !pendingAttachment) return;
      button.disabled = true;
      try {
        const data = await App.api(`/api/chat/conversations/${conversation.id}/messages`, {
          method: 'POST',
          body: {
            body,
            attachment: pendingAttachment
              ? { name: pendingAttachment.name, dataUrl: pendingAttachment.dataUrl }
              : undefined
          }
        });
        form.body.value = '';
        fileInput.value = '';
        pendingAttachment = null;
        pending.hidden = true;
        appendMessages([data.message]);
        await loadConversations();
        renderList();
      } catch (error) {
        App.toast(error.message, 'error');
      } finally {
        button.disabled = false;
      }
    });
  }

  function startPolling() {
    if (pollTimer) window.clearInterval(pollTimer);
    pollTimer = window.setInterval(async () => {
      if (document.hidden || !activeConversation) return;
      const thread = document.querySelector('[data-chat-thread]');
      if (!thread) {
        window.clearInterval(pollTimer);
        pollTimer = null;
        return;
      }
      try {
        const data = await App.api(
          `/api/chat/conversations/${activeConversation}/messages?after=${lastMessageId}`
        );
        if (data.messages && data.messages.length) {
          appendMessages(data.messages);
          await App.api(`/api/chat/conversations/${activeConversation}/read`, {
            method: 'POST',
            body: {}
          });
        }
        await loadConversations();
        renderList();
      } catch {
        /* keep the existing thread on a transient error */
      }
    }, 6000);
  }

  // ---------------------------------------------------------------------------
  // New conversation / add member modal
  // ---------------------------------------------------------------------------

  function peopleRow(person, { checkbox = false } = {}) {
    return `<label class="chat-picker-row">
      ${
        checkbox
          ? `<input type="checkbox" name="member" value="${person.id}">`
          : `<input type="radio" name="member" value="${person.id}">`
      }
      ${App.avatar(person, 'app-avatar-sm')}
      <span><strong>${App.esc(person.name)}</strong><br><span class="qa-meta">${App.esc(
      person.roleLabel || ''
    )}</span></span>
    </label>`;
  }

  async function loadPeople(container, search, checkbox) {
    try {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      const data = await App.api(`/api/network?${params}`);
      const people = (data.people || []).filter((person) => person.id !== App.state.user.id);
      container.innerHTML = people.length
        ? people.slice(0, 40).map((person) => peopleRow(person, { checkbox })).join('')
        : '<p class="chat-empty">No members found.</p>';
    } catch (error) {
      container.innerHTML = `<p class="chat-empty">${App.esc(error.message)}</p>`;
    }
  }

  function openNewChatModal() {
    const dialog = App.modal(`
      <div class="oc-modal-head">
        <h2>New conversation</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <form data-new-chat-form>
        <label class="field">
          <span class="field-label">Chat type</span>
          <select name="type">
            <option value="direct">Personal chat</option>
            <option value="group">Group chat</option>
          </select>
        </label>
        <label class="field" data-group-title hidden>
          <span class="field-label">Group name</span>
          <input name="title" maxlength="100" placeholder="e.g. Contact lens study group">
        </label>
        <div class="field">
          <span class="field-label">Members</span>
          <input type="search" data-people-search placeholder="Search by name, role or organization" aria-label="Search members">
          <div class="chat-picker-list" data-people-list><p class="chat-empty">Loading members…</p></div>
        </div>
        <p class="form-help" data-chat-help>Choose one member for a personal chat. Group chats can include several members.</p>
        <div class="oc-modal-actions">
          <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
          <button type="submit" class="btn btn-primary">Start chat</button>
        </div>
      </form>
    `);
    if (!dialog) return;
    const form = dialog.querySelector('[data-new-chat-form]');
    const list = dialog.querySelector('[data-people-list]');
    const search = dialog.querySelector('[data-people-search]');
    const titleField = dialog.querySelector('[data-group-title]');
    const help = dialog.querySelector('[data-chat-help]');

    loadPeople(list, '', false);
    let searchTimer = null;
    search.addEventListener('input', () => {
      window.clearTimeout(searchTimer);
      const groupMode = form.type.value === 'group';
      searchTimer = window.setTimeout(() => loadPeople(list, search.value.trim(), groupMode), 250);
    });
    form.type.addEventListener('change', () => {
      const groupMode = form.type.value === 'group';
      titleField.hidden = !groupMode;
      help.textContent = groupMode
        ? 'Choose the members to include. You will be the group creator.'
        : 'Choose one member for a personal chat.';
      loadPeople(list, search.value.trim(), groupMode);
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const groupMode = form.type.value === 'group';
      const selected = Array.from(form.querySelectorAll('[name="member"]:checked')).map((input) =>
        Number(input.value)
      );
      if (!selected.length) {
        App.toast('Choose at least one member.', 'error');
        return;
      }
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        const data = await App.api('/api/chat/conversations', {
          method: 'POST',
          body: {
            type: groupMode ? 'group' : 'direct',
            memberIds: selected,
            title: groupMode ? form.title.value.trim() : ''
          }
        });
        App.closeModal();
        window.location.assign(`/messages?c=${data.conversation.id}`);
      } catch (error) {
        App.toast(error.message, 'error');
        button.disabled = false;
      }
    });
  }

  function openAddMemberModal(conversation) {
    const dialog = App.modal(`
      <div class="oc-modal-head">
        <h2>Add to ${App.esc(conversation.title)}</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <form data-add-member-form>
        <div class="field">
          <span class="field-label">Member</span>
          <input type="search" data-people-search placeholder="Search members" aria-label="Search members">
          <div class="chat-picker-list" data-people-list><p class="chat-empty">Loading members…</p></div>
        </div>
        <div class="oc-modal-actions">
          <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
          <button type="submit" class="btn btn-primary">Add member</button>
        </div>
      </form>
    `);
    if (!dialog) return;
    const form = dialog.querySelector('[data-add-member-form]');
    const list = dialog.querySelector('[data-people-list]');
    const search = dialog.querySelector('[data-people-search]');
    loadPeople(list, '', false);
    let timer = null;
    search.addEventListener('input', () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => loadPeople(list, search.value.trim(), false), 250);
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const selected = form.querySelector('[name="member"]:checked');
      if (!selected) {
        App.toast('Choose a member first.', 'error');
        return;
      }
      try {
        await App.api(`/api/chat/conversations/${conversation.id}/members`, {
          method: 'POST',
          body: { userId: Number(selected.value) }
        });
        App.closeModal();
        App.toast('Member added to the group.');
        openConversation(conversation.id);
      } catch (error) {
        App.toast(error.message, 'error');
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Page
  // ---------------------------------------------------------------------------

  App.pages.messages = async function messages({ query }) {
    App.loading('Loading your messages…');
    let conversations;
    try {
      conversations = await loadConversations();
    } catch (error) {
      App.error(error.message, () => App.pages.messages({ query }));
      return;
    }

    App.render(`<div class="chat-layout">
      <section class="chat-panel">
        <div class="chat-panel-head">
          <h1>Messages</h1>
          <button type="button" class="btn btn-primary btn-xs" data-new-chat>New chat</button>
        </div>
        <div class="chat-list" data-chat-list></div>
      </section>
      <section class="chat-thread" data-chat-thread></section>
    </div>`);
    document.title = 'Messages — Optical Community';
    renderList();
    renderThreadPlaceholder();

    const requested = Number.parseInt(query.get('c'), 10);
    const initial = Number.isFinite(requested)
      ? requested
      : conversations.length
      ? conversations[0].id
      : null;
    if (initial) await openConversation(initial);

    startPolling();
  };

  document.addEventListener('click', (event) => {
    const newChat = event.target.closest('[data-new-chat]');
    if (newChat) {
      openNewChatModal();
      return;
    }
    const addMember = event.target.closest('[data-add-member]');
    if (addMember && activeConversation) {
      const conversation = conversationsCache.find((item) => item.id === activeConversation);
      if (conversation) openAddMemberModal(conversation);
      return;
    }
    const item = event.target.closest('[data-conversation-id]');
    if (item && document.querySelector('[data-chat-thread]')) {
      event.preventDefault();
      const id = Number(item.dataset.conversationId);
      window.history.replaceState({}, '', `/messages?c=${id}`);
      openConversation(id);
    }
  });

  window.addEventListener('beforeunload', () => {
    if (pollTimer) window.clearInterval(pollTimer);
  });
})();
