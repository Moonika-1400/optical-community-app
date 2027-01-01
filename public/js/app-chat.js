'use strict';

/* Messages — personal and group chat with images, documents and videos. */

(function () {
  const App = window.OCApp;
  if (!App) return;

  const ATTACHMENT_LIMITS = {
    image: 3 * 1024 * 1024,
    document: 5 * 1024 * 1024,
    video: 8 * 1024 * 1024,
    audio: 5 * 1024 * 1024
  };

  // Voice messages. The recorder picks the first format the browser really
  // supports; the server accepts exactly these containers.
  const VOICE_MAX_SECONDS = 120;
  const VOICE_MIME_CANDIDATES = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4'
  ];
  const VOICE_EXTENSIONS = {
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/mp4': 'm4a',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav'
  };

  // One recording or preview at a time. The object holds the recorder, the
  // microphone stream, the temporary object URL and the timer so all three can
  // always be released again.
  let voice = null;
  let voiceSending = false;

  const Receipts = window.OCChatReceipts || null;

  let pollTimer = null;
  let activeConversation = null;
  let conversationLoadSeq = 0;
  let activeConversationType = 'direct';
  let lastMessageId = 0;
  let pendingAttachment = null;
  const failedSendStore =
    window.OCChatReceipts && typeof window.OCChatReceipts.createFailedSendStore === 'function'
      ? window.OCChatReceipts.createFailedSendStore()
      : null;
  const retryingFailedSends = new Set();
  function failedSendCountFor(conversationId) {
    return failedSendStore ? failedSendStore.hasForConversation(conversationId) : false;
  }

  // Delivery/read receipt state. Kept per conversation so a reconnect or a
  // conversation switch never re-acknowledges the same message.
  const deliveryQueues = new Map();
  const readRequests = new Map();
  const receiptCache = new Map();
  const refreshingReceipts = new Set();

  function attachmentKind(file) {
    const type = String(file.type || '').toLowerCase();
    if (/^image\//.test(type)) return 'image';
    if (/^video\//.test(type)) return 'video';
    if (/^audio\//.test(type)) return 'audio';
    return 'document';
  }

  function readAttachment(file, onProgress) {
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
      reader.onprogress = (event) => {
        if (event.lengthComputable && typeof onProgress === 'function') {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      reader.onload = () => resolve({ name: file.name, dataUrl: String(reader.result) });
      reader.readAsDataURL(file);
    });
  }

  function documentLabel(name) {
    const match = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ''));
    const ext = match ? match[1].toLowerCase() : '';
    return (
      {
        pdf: 'PDF document',
        doc: 'Word document',
        docx: 'Word document',
        txt: 'Text file',
        zip: 'ZIP archive'
      }[ext] || 'Document'
    );
  }

  function attachmentHtml(attachment) {
    if (!attachment) return '';
    const path = App.escAttr(attachment.path);
    const name = App.esc(attachment.name || 'Attachment');
    if (attachment.type === 'image') {
      return `<img src="${path}" alt="${name}" loading="lazy">`;
    }
    if (attachment.type === 'video') {
      return `<div class="chat-video">
        <video src="${path}" controls preload="metadata" playsinline></video>
        <div class="chat-attachment-meta">
          <span>${name}</span>
          <a class="chat-audio-download" href="${path}?download=1" download="${name}">Download</a>
        </div>
      </div>`;
    }
    if (attachment.type === 'audio') {
      return `<div class="chat-audio">
        <audio src="${path}" controls preload="metadata"></audio>
        <a class="chat-audio-download" href="${path}?download=1" download="${name}">Download</a>
      </div>`;
    }
    return `<a class="chat-file" href="${path}?download=1" download="${name}" target="_blank" rel="noopener">
      <span class="chat-file-icon" aria-hidden="true">📄</span>
      <span class="chat-file-copy"><strong>${name}</strong><small>${App.esc(
        documentLabel(attachment.name)
      )}</small></span></a>`;
  }

  function receiptHtml(message) {
    const isGroup = activeConversationType === 'group';
    return `<button type="button" class="chat-receipt is-sent" data-receipt-message="${message.id}"
      data-receipt-status="sent" title="Sent" aria-label="Message status: Sent">
      <span class="chat-receipt-ticks" aria-hidden="true">✓</span>
      ${
        isGroup
          ? `<span class="chat-receipt-label" data-receipt-label>…</span>`
          : ''
      }
    </button>`;
  }

  function messageHtml(message) {
    const body = message.unreadable
      ? '<div class="chat-unreadable">Message unavailable</div>'
      : message.body
        ? `<div>${App.esc(message.body).replace(/\n/g, '<br>')}</div>`
        : '';
    return `<div class="chat-row${message.mine ? ' is-mine' : ''}" data-msg-id="${message.id}">
      ${message.mine ? '' : App.avatar(message.author, 'app-avatar-xs')}
      <div>
        <div class="chat-bubble">${body}${attachmentHtml(message.attachment)}</div>
        <div class="chat-meta">${message.mine ? 'You' : App.esc(message.author.name)} · ${App.esc(
      App.timeAgo(message.createdAt)
    )}${message.mine ? receiptHtml(message) : ''}</div>
      </div>
    </div>`;
  }

  // -------------------------------------------------------------------------
  // Receipts: delivery acknowledgements, read acknowledgements and indicators
  // -------------------------------------------------------------------------

  function deliveryQueueFor(conversationId) {
    if (!Receipts) return null;
    let queue = deliveryQueues.get(conversationId);
    if (!queue) {
      queue = Receipts.createDeliveryQueue({
        post: (messageId) =>
          App.api(`/api/chat/conversations/${conversationId}/delivered`, {
            method: 'POST',
            body: { messageId }
          })
      });
      deliveryQueues.set(conversationId, queue);
    }
    return queue;
  }

  // Only ids from a successful server response are acknowledged. The queue
  // sends them one by one in order and stops if an earlier message is missing.
  function acknowledgeReceived(conversationId, messages) {
    const queue = deliveryQueueFor(conversationId);
    if (!queue || !messages || !messages.length) return;
    const ids = messages.map((message) => message.id).filter((id) => Number.isFinite(Number(id)));
    if (!ids.length) return;
    queue.push(ids).catch(() => {
      /* the next poll retries the pending ids */
    });
  }

  // Advances the read watermark only up to a message the user can see.
  async function acknowledgeRead(conversationId, messageId) {
    if (!Receipts || !messageId || document.hidden) return;
    const last = Number(readRequests.get(conversationId) || 0);
    const target = Receipts.nextReadTarget(last, [messageId]);
    if (!target) return;
    readRequests.set(conversationId, target);
    try {
      await App.api(`/api/chat/conversations/${conversationId}/read`, {
        method: 'POST',
        body: { messageId: target }
      });
    } catch {
      if (readRequests.get(conversationId) === target) readRequests.set(conversationId, last);
    }
  }

  function applyReceiptSummary(messageId, summary) {
    const node = document.querySelector(`[data-receipt-message="${messageId}"]`);
    if (!node || !Receipts) return;
    const status = Receipts.statusFor(summary);
    const label = Receipts.labelFor(summary, activeConversationType === 'group');
    node.dataset.receiptStatus = status;
    node.className = `chat-receipt is-${status}`;
    node.setAttribute('title', label);
    node.setAttribute('aria-label', `Message status: ${label}`);
    node.innerHTML = `<span class="chat-receipt-ticks" aria-hidden="true">${Receipts.ticksFor(
      status
    )}</span>${
      activeConversationType === 'group'
        ? `<span class="chat-receipt-label">${App.esc(label)}</span>`
        : ''
    }`;
  }

  // Fetches receipt summaries for the signed-in user's own messages. Results
  // are cached, so repeats and re-renders do not cause extra requests. Only
  // messages that are not final (read) are refreshed on later polls.
  async function refreshReceipts(conversationId) {
    if (!Receipts || refreshingReceipts.has(conversationId)) return;
    const container = document.querySelector('[data-chat-messages]');
    if (!container) return;
    let cache = receiptCache.get(conversationId);
    if (!cache) {
      cache = new Map();
      receiptCache.set(conversationId, cache);
    }
    const mine = Array.from(container.querySelectorAll('.chat-row.is-mine[data-msg-id]')).map(
      (row) => Number(row.dataset.msgId)
    );
    for (const id of mine) {
      if (cache.has(id)) applyReceiptSummary(id, cache.get(id));
    }
    const targets = [];
    for (const id of mine.slice(-40).reverse()) {
      if (cache.has(id) && cache.get(id).__final) continue;
      targets.push(id);
    }
    if (!targets.length) return;
    refreshingReceipts.add(conversationId);
    try {
      for (const id of targets.slice(0, 40)) {
        if (activeConversation !== conversationId) return;
        try {
          const summary = await App.api(
            `/api/chat/conversations/${conversationId}/messages/${id}/receipts`
          );
          const cached = { ...summary, __final: Receipts.statusFor(summary) === 'read' };
          cache.set(id, cached);
          applyReceiptSummary(id, cached);
        } catch {
          /* keep the last known indicator on a transient error */
        }
      }
    } finally {
      refreshingReceipts.delete(conversationId);
    }
  }

  function receiptErrorMessage(error) {
    const status = error && error.status;
    if (status === 403) return 'Only the sender can see who received or read this message.';
    if (status === 404) return 'This message is no longer available.';
    if (status === 0) return 'We could not reach the server. Check your connection and try again.';
    return 'We could not load the message status. Try again.';
  }

  function receiptPeople(list, emptyText) {
    if (!Array.isArray(list) || !list.length) {
      return `<p class="chat-receipts-empty">${App.esc(emptyText)}</p>`;
    }
    return `<ul class="chat-receipts-list">${list
      .map((person) => `<li>${App.avatar(person, 'app-avatar-xs')}<span>${App.esc(person.name)}</span></li>`)
      .join('')}</ul>`;
  }

  function receiptsBodyHtml(data) {
    const summary = Receipts.counts(data);
    const names = Array.isArray(data.deliveredBy) && Array.isArray(data.readBy);
    return `<div class="chat-receipts-modal">
      <div class="chat-receipts-summary">
        <span class="chat-receipts-chip">Delivered ${summary.delivered} of ${summary.total}</span>
        <span class="chat-receipts-chip">Read ${summary.read} of ${summary.total}</span>
      </div>
      ${
        names
          ? `            <div>
              <h3 class="chat-receipts-heading">Delivered to</h3>
              ${receiptPeople(data.deliveredBy, 'No one has received this message yet.')}
            </div>
            <div>
              <h3 class="chat-receipts-heading">Read by</h3>
              ${receiptPeople(data.readBy, 'No one has read this message yet.')}
            </div>`
          : '<p class="chat-receipts-empty">Only the sender can see which members received or read this message.</p>'
      }
    </div>`;
  }

  async function openReceiptsModal(conversationId, messageId) {
    const dialog = App.modal(`
      <div class="oc-modal-head">
        <h2>Message status</h2>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">×</button>
      </div>
      <div data-receipts-body>
        <div class="app-loading"><span class="spinner spinner-dark" aria-hidden="true"></span><span>Loading status…</span></div>
      </div>
    `);
    if (!dialog) return;
    const body = dialog.querySelector('[data-receipts-body]');
    try {
      const data = await App.api(
        `/api/chat/conversations/${conversationId}/messages/${messageId}/receipts`
      );
      if (body) body.innerHTML = receiptsBodyHtml(data);
      receiptCache.get(conversationId)?.set(messageId, {
        ...data,
        __final: Receipts.statusFor(data) === 'read'
      });
      applyReceiptSummary(messageId, data);
    } catch (error) {
      if (body) body.innerHTML = `<p class="chat-receipts-empty">${App.esc(receiptErrorMessage(error))}</p>`;
    }
  }

  function previewText(conversation) {
    if (conversation.lastMessageUnreadable) return 'Message unavailable';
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
      <button type="button" class="chat-back-btn" data-chat-back aria-label="Back to conversations">←</button>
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
        <label class="chat-attach" title="Attach an image, document, audio or video">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21 12-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8L13 4.5a3.7 3.7 0 0 1 5.2 5.2L9.8 18a1.8 1.8 0 0 1-2.6-2.6l7.6-7.5"/></svg>
          <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,application/zip,.pdf,.doc,.docx,.txt,.zip,video/mp4,video/webm,.mp4,.webm,audio/webm,audio/ogg,audio/mp4,audio/mpeg,audio/wav,audio/x-m4a,audio/x-wav,.mp3,.m4a,.ogg,.wav" data-chat-file hidden>
          <span class="sr-only">Attach a file</span>
        </label>
        <button type="button" class="chat-attach" data-chat-record title="Record a voice message" aria-label="Record a voice message">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 19v3"/></svg>
        </button>
        <input type="text" name="body" maxlength="4000" placeholder="Write a message…" aria-label="Write a message" autocomplete="off">
        <button type="submit" class="btn btn-primary btn-sm">Send</button>
      </form>
      <div class="chat-voice" data-chat-voice hidden>
        <div class="chat-voice-row" data-voice-recording hidden>
          <span class="chat-voice-dot" aria-hidden="true"></span>
          <span class="chat-voice-status" role="status">Recording…</span>
          <span class="chat-voice-time" data-voice-time>0:00</span>
          <button type="button" class="btn btn-secondary btn-xs" data-voice-stop>Stop</button>
          <button type="button" class="btn btn-ghost btn-xs" data-voice-discard>Discard</button>
        </div>
        <div class="chat-voice-row" data-voice-preview hidden>
          <audio controls preload="metadata" data-voice-audio></audio>
          <button type="button" class="btn btn-ghost btn-xs" data-voice-discard>Discard</button>
          <button type="button" class="btn btn-primary btn-xs" data-voice-send>Send</button>
        </div>
        <p class="chat-voice-note" data-voice-note hidden></p>
      </div>
      <div class="chat-pending" data-chat-pending hidden>
        <div class="chat-pending-preview" data-chat-pending-preview></div>
        <div class="chat-pending-meta">
          <span data-chat-pending-text></span>
          <button type="button" class="btn btn-ghost btn-xs" data-chat-pending-remove hidden>Remove</button>
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Voice messages
  // ---------------------------------------------------------------------------

  function voiceElements() {
    return {
      panel: document.querySelector('[data-chat-voice]'),
      recording: document.querySelector('[data-voice-recording]'),
      preview: document.querySelector('[data-voice-preview]'),
      audio: document.querySelector('[data-voice-audio]'),
      time: document.querySelector('[data-voice-time]'),
      note: document.querySelector('[data-voice-note]')
    };
  }

  function voiceSupported() {
    return Boolean(
      window.MediaRecorder &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === 'function' &&
        window.isSecureContext
    );
  }

  function formatClock(seconds) {
    const total = Math.max(0, Math.round(seconds));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  function setVoiceNote(text) {
    const { note } = voiceElements();
    if (!note) return;
    note.hidden = !text;
    note.textContent = text || '';
  }

  function stopVoiceTimer() {
    if (voice && voice.timer) {
      window.clearInterval(voice.timer);
      voice.timer = null;
    }
  }

  function releaseVoiceStream() {
    if (!voice || !voice.stream) return;
    voice.stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        /* the track is already closed */
      }
    });
    voice.stream = null;
  }

  function revokeVoiceUrl() {
    if (voice && voice.url) {
      URL.revokeObjectURL(voice.url);
      voice.url = null;
    }
  }

  function resetVoiceUi() {
    const el = voiceElements();
    if (el.panel) el.panel.hidden = true;
    if (el.recording) el.recording.hidden = true;
    if (el.preview) el.preview.hidden = true;
    if (el.audio) {
      el.audio.pause();
      el.audio.removeAttribute('src');
    }
    if (el.time) el.time.textContent = '0:00';
    setVoiceNote('');
  }

  // Releases the microphone, the timer and the temporary object URL. Safe to
  // call at any time: on discard, after sending, on conversation change and on
  // page unload.
  function discardVoice() {
    stopVoiceTimer();
    if (voice) {
      voice.discarded = true;
      if (voice.recorder && voice.recorder.state !== 'inactive') {
        try {
          voice.recorder.stop();
        } catch {
          /* recorder already stopped */
        }
      }
      releaseVoiceStream();
      revokeVoiceUrl();
      voice = null;
    }
    resetVoiceUi();
  }

  function microphoneError(error) {
    const name = String((error && error.name) || '');
    if (/NotAllowed|Security|Permission/i.test(name)) {
      return 'Microphone access is blocked. Allow it in your browser settings and try again.';
    }
    if (/NotFound|DevicesNotFound/i.test(name)) {
      return 'No microphone was found on this device. You can attach an audio file instead.';
    }
    if (/NotReadable|TrackStart/i.test(name)) {
      return 'The microphone is in use by another app. Close it and try again.';
    }
    return 'We could not start the microphone. You can attach an audio file instead.';
  }

  async function startVoice(conversation) {
    const el = voiceElements();
    if (!el.panel || voice) return;
    el.panel.hidden = false;
    if (!voiceSupported()) {
      setVoiceNote(
        'Voice recording is not supported in this browser. You can attach an audio file instead.'
      );
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      setVoiceNote(microphoneError(error));
      return;
    }
    const mime = VOICE_MIME_CANDIDATES.find(
      (type) => window.MediaRecorder.isTypeSupported && window.MediaRecorder.isTypeSupported(type)
    );
    let recorder;
    try {
      recorder = new window.MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      setVoiceNote(
        'Voice recording is not supported in this browser. You can attach an audio file instead.'
      );
      return;
    }

    const chunks = [];
    const startedAt = Date.now();
    const entry = {
      recorder,
      stream,
      chunks,
      startedAt,
      url: null,
      blob: null,
      mime: '',
      timer: null,
      discarded: false
    };
    voice = entry;

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size) chunks.push(event.data);
    });
    recorder.addEventListener('stop', () => {
      stopVoiceTimer();
      releaseVoiceStream();
      if (entry.discarded) return;
      const type = String(recorder.mimeType || mime || '').split(';')[0].trim().toLowerCase();
      if (!VOICE_EXTENSIONS[type]) {
        setVoiceNote('This browser made a recording format we cannot send. Try attaching an audio file instead.');
        discardVoice();
        return;
      }
      const blob = new Blob(chunks, { type });
      if (!blob.size) {
        setVoiceNote('The recording was empty. Try again.');
        discardVoice();
        return;
      }
      if (blob.size > ATTACHMENT_LIMITS.audio) {
        setVoiceNote('The recording is too large. The limit is 5 MB. Record a shorter message.');
        discardVoice();
        return;
      }
      entry.blob = blob;
      entry.mime = type;
      entry.url = URL.createObjectURL(blob);
      const els = voiceElements();
      if (els.recording) els.recording.hidden = true;
      if (els.preview) els.preview.hidden = false;
      if (els.audio) els.audio.src = entry.url;
      setVoiceNote(`Ready to send · ${formatClock((Date.now() - startedAt) / 1000)}`);
    });

    el.recording.hidden = false;
    el.preview.hidden = true;
    if (el.time) el.time.textContent = '0:00';
    setVoiceNote('');
    try {
      recorder.start(250);
    } catch {
      discardVoice();
      setVoiceNote('We could not start the microphone. You can attach an audio file instead.');
      el.panel.hidden = false;
      return;
    }
    entry.timer = window.setInterval(() => {
      const seconds = (Date.now() - startedAt) / 1000;
      const time = document.querySelector('[data-voice-time]');
      if (time) time.textContent = formatClock(seconds);
      if (seconds >= VOICE_MAX_SECONDS && recorder.state === 'recording') stopVoice();
    }, 250);
  }

  function stopVoice() {
    if (!voice || !voice.recorder || voice.discarded) return;
    stopVoiceTimer();
    if (voice.recorder.state === 'recording') voice.recorder.stop();
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('We could not read the recording.'));
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(blob);
    });
  }

  async function sendVoice(conversation) {
    if (!voice || !voice.blob || voiceSending) return;
    const entry = voice;
    const el = voiceElements();
    const sendButton = el.preview && el.preview.querySelector('[data-voice-send]');
    const discardButton = el.preview && el.preview.querySelector('[data-voice-discard]');
    voiceSending = true;
    if (sendButton) {
      sendButton.disabled = true;
      sendButton.textContent = 'Sending…';
    }
    if (discardButton) discardButton.disabled = true;
    setVoiceNote('Sending voice message…');
    try {
      const dataUrl = await blobToDataUrl(entry.blob);
      const data = await App.api(`/api/chat/conversations/${conversation.id}/messages`, {
        method: 'POST',
        body: {
          body: '',
          attachment: {
            name: `voice-message.${VOICE_EXTENSIONS[entry.mime]}`,
            dataUrl
          }
        }
      });
      if (voice === entry) discardVoice();
      appendMessages([data.message]);
      await loadConversations();
      renderList();
    } catch (error) {
      App.toast(error.message, 'error');
      setVoiceNote('The voice message was not sent. Try again or discard it.');
      if (sendButton) {
        sendButton.disabled = false;
        sendButton.textContent = 'Send';
      }
      if (discardButton) discardButton.disabled = false;
    } finally {
      voiceSending = false;
    }
  }

  function scrollThread() {
    const container = document.querySelector('[data-chat-messages]');
    if (container) container.scrollTop = container.scrollHeight;
  }

  function appendMessages(messages) {
    const container = document.querySelector('[data-chat-messages]');
    if (!container || !messages || !messages.length) return;
    // SSE, the send response and a fallback poll can all report the same
    // message. Message ids are unique, so an id already on screen is skipped.
    const seen = new Set(
      Array.from(container.querySelectorAll('[data-msg-id]')).map((node) =>
        Number(node.dataset.msgId)
      )
    );
    const fresh = [];
    for (const message of messages) {
      const id = Number(message && message.id);
      if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
      seen.add(id);
      fresh.push(message);
    }
    if (!fresh.length) return;
    const empty = container.querySelector('[data-chat-empty]');
    if (empty) empty.remove();
    container.insertAdjacentHTML('beforeend', fresh.map(messageHtml).join(''));
    for (const message of fresh) {
      const id = Number(message.id);
      if (id > lastMessageId) lastMessageId = id;
    }
    for (const message of fresh) {
      const cache = receiptCache.get(activeConversation);
      if (message.mine && cache && cache.has(message.id)) {
        applyReceiptSummary(message.id, cache.get(message.id));
      }
    }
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
    const orderedConversations = [...conversationsCache].sort((a, b) => {
      const aTime = Date.parse(a && a.lastAt ? a.lastAt : 0) || 0;
      const bTime = Date.parse(b && b.lastAt ? b.lastAt : 0) || 0;
      return bTime - aTime;
    });
    list.innerHTML = orderedConversations.map(conversationItem).join('');
  }

  function renderThreadShell(conversation, messages) {
    const thread = document.querySelector('[data-chat-thread]');
    if (!thread) return;
    activeConversationType = conversation.type === 'group' ? 'group' : 'direct';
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

  function closeThread() {
    activeConversation = null;
    renderThreadPlaceholder();
    const layout = document.querySelector('.chat-layout');
    if (layout) layout.classList.remove('is-thread-open');
    try { window.history.replaceState({}, '', '/messages'); } catch (e) { /* ignore */ }
  }

  async function openConversation(id) {
    const requestedId = Number(id);
    const loadSeq = ++conversationLoadSeq;
    // A recording belongs to the thread it was started in.
    discardVoice();
    activeConversation = requestedId;
    activeConversationType = 'direct';
    lastMessageId = 0;
    pendingAttachment = null;
    renderList();
    const thread = document.querySelector('[data-chat-thread]');
    if (thread) {
      thread.innerHTML = `<div class="app-loading"><span class="spinner spinner-dark" aria-hidden="true"></span><span>Loading conversation…</span></div>`;
    }
    try {
      const data = await App.api(`/api/chat/conversations/${id}/messages`);
      if (loadSeq !== conversationLoadSeq || activeConversation !== requestedId) return;
      const messages = data.messages || [];
      lastMessageId = messages.length ? messages[messages.length - 1].id : 0;
      renderThreadShell(data.conversation, messages);
      renderFailedMessagesFor(requestedId);
      const layout = document.querySelector('.chat-layout');
      if (layout) layout.classList.add('is-thread-open');
      // The messages above are on screen now, so they can be acknowledged.
      acknowledgeReceived(id, messages);
      await acknowledgeRead(id, lastMessageId);
      if (loadSeq !== conversationLoadSeq || activeConversation !== requestedId) return;
      refreshReceipts(id);
      const list = await loadConversations();
      if (loadSeq !== conversationLoadSeq || activeConversation !== requestedId) return;
      const current = list.find((conversation) => conversation.id === activeConversation);
      if (current) {
        const head = document.querySelector('.chat-thread-head strong');
        if (head) head.textContent = current.title;
      }
      renderList();
      App.refreshUnread();
    } catch (error) {
      if (loadSeq !== conversationLoadSeq || activeConversation !== requestedId) return;
      if (thread) thread.innerHTML = `<div class="chat-empty" role="alert">${App.esc(error.message)}<div class="chat-empty-actions"><button type="button" class="btn btn-secondary btn-sm" data-chat-retry="${requestedId}" aria-label="Retry loading conversation">Retry</button></div></div>`;
    }
  }

  function failedMessageHtml(id, body, attachment) {
    const safeBody = body
      ? `<div>${App.esc(body).replace(/\n/g, '<br>')}</div>`
      : '';
    const attachmentLine = attachment
      ? `<div class="chat-attachment-meta"><span>${App.esc(attachment.name || 'Attachment')}</span></div>`
      : '';
    return `<div class="chat-row is-mine is-failed" data-failed-id="${App.escAttr(id)}">
      <div>
        <div class="chat-bubble">${safeBody}${attachmentLine}</div>
        <div class="chat-meta">You · Failed to send
          <button type="button" class="btn btn-xs btn-secondary" data-chat-retry-send="${App.escAttr(id)}">Retry</button>
          <button type="button" class="btn btn-xs" data-chat-discard-failed="${App.escAttr(id)}">Discard</button>
        </div>
      </div>
    </div>`;
  }

  function appendFailedMessage(id, body, attachment) {
    const container = document.querySelector('[data-chat-messages]');
    if (!container) return;
    const empty = container.querySelector('[data-chat-empty]');
    if (empty) empty.remove();
    container.insertAdjacentHTML('beforeend', failedMessageHtml(id, body, attachment));
    scrollThread();
  }

  function removeFailedMessage(id) {
    const node = document.querySelector(`[data-failed-id="${id}"]`);
    if (node) node.remove();
    if (failedSendStore) failedSendStore.remove(id);
  }

  function renderFailedMessagesFor(conversationId) {
    if (!failedSendStore) return;
    const container = document.querySelector('[data-chat-messages]');
    if (!container) return;
    for (const failed of failedSendStore.forConversation(conversationId)) {
      if (container.querySelector(`[data-failed-id="${failed.id}"]`)) continue;
      appendFailedMessage(failed.id, failed.body, failed.attachment);
    }
  }

  function isCurrentConversation(conversationId) {
    return Number(activeConversation) === Number(conversationId);
  }

  async function sendComposerMessage(conversation, payload, failedId) {
    const form = document.querySelector('[data-chat-form]');
    if (!form) return;
    const button = form.querySelector('[type="submit"]');
    const label = button ? button.textContent : 'Send';
    if (button) {
      button.disabled = true;
      button.textContent = 'Sending…';
    }
    const pending = document.querySelector('[data-chat-pending]');
    const pendingText = pending ? pending.querySelector('[data-chat-pending-text]') : null;
    if (pending && payload.attachment) {
      pending.hidden = false;
      if (pendingText) pendingText.textContent = 'Uploading…';
    }
    try {
      const data = await App.api(`/api/chat/conversations/${conversation.id}/messages`, {
        method: 'POST',
        body: {
          body: payload.body,
          attachment: payload.attachment
            ? { name: payload.attachment.name, dataUrl: payload.attachment.dataUrl }
            : undefined
        }
      });
      if (failedId) removeFailedMessage(failedId);
      const isActiveNow = isCurrentConversation(conversation.id);
      if (isActiveNow) {
        const formBody = form.querySelector('[name="body"]');
        if (formBody) formBody.value = '';
        const fileInput = form.querySelector('[data-chat-file]');
        if (fileInput) fileInput.value = '';
        if (pending) {
          pending.hidden = true;
          const t = pending.querySelector('[data-chat-pending-text]');
          if (t) t.textContent = '';
          const p = pending.querySelector('[data-chat-pending-preview]');
          if (p) p.innerHTML = '';
          const r = pending.querySelector('[data-chat-pending-remove]');
          if (r) r.hidden = true;
        }
        pendingAttachment = null;
        appendMessages([data.message]);
        await loadConversations();
        renderList();
      }
    } catch (error) {
      const isActiveNow = isCurrentConversation(conversation.id);
      if (isActiveNow) App.toast(error.message, 'error');
      if (!failedId) {
        const id = failedSendStore.add(conversation.id, {
          body: payload.body,
          attachment: payload.attachment ? { ...payload.attachment } : null
        });
        if (isActiveNow) {
          const formBody = form.querySelector('[name="body"]');
          if (formBody) formBody.value = '';
          const fileInput = form.querySelector('[data-chat-file]');
          if (fileInput) fileInput.value = '';
          if (pending) {
            pending.hidden = true;
            const t = pending.querySelector('[data-chat-pending-text]');
            if (t) t.textContent = '';
            const p = pending.querySelector('[data-chat-pending-preview]');
            if (p) p.innerHTML = '';
            const r = pending.querySelector('[data-chat-pending-remove]');
            if (r) r.hidden = true;
          }
          pendingAttachment = null;
          appendFailedMessage(id, payload.body, payload.attachment);
        }
      } else if (isActiveNow) {
        const retryButton = document.querySelector(`[data-chat-retry-send="${failedId}"]`);
        if (retryButton) {
          retryButton.disabled = false;
          retryButton.textContent = 'Retry';
        }
      }
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = label;
      }
    }
  }

  function bindComposer(conversation) {
    const form = document.querySelector('[data-chat-form]');
    if (!form) return;
    const fileInput = form.querySelector('[data-chat-file]');
    const pending = document.querySelector('[data-chat-pending]');
    const pendingPreview = pending ? pending.querySelector('[data-chat-pending-preview]') : null;
    const pendingText = pending ? pending.querySelector('[data-chat-pending-text]') : null;
    const pendingRemove = pending ? pending.querySelector('[data-chat-pending-remove]') : null;

    function clearPendingAttachment() {
      pendingAttachment = null;
      if (fileInput) fileInput.value = '';
      if (pendingPreview) pendingPreview.innerHTML = '';
      if (pendingText) pendingText.textContent = '';
      if (pendingRemove) pendingRemove.hidden = true;
      if (pending) pending.hidden = true;
    }

    function formatBytes(bytes) {
      if (!Number.isFinite(bytes)) return '';
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }

    function renderPendingPreview(file, attachment) {
      if (!pendingPreview) return;
      pendingPreview.innerHTML = '';
      const kind = attachmentKind(file);
      if (kind === 'image') {
        const img = document.createElement('img');
        img.src = attachment.dataUrl;
        img.alt = attachment.name;
        img.className = 'chat-pending-thumb';
        pendingPreview.appendChild(img);
      } else if (kind === 'video') {
        const video = document.createElement('video');
        video.src = attachment.dataUrl;
        video.controls = true;
        video.preload = 'metadata';
        video.className = 'chat-pending-media';
        pendingPreview.appendChild(video);
      } else if (kind === 'audio') {
        const audio = document.createElement('audio');
        audio.src = attachment.dataUrl;
        audio.controls = true;
        audio.preload = 'metadata';
        audio.className = 'chat-pending-media';
        pendingPreview.appendChild(audio);
      } else {
        const label = document.createElement('div');
        label.className = 'chat-pending-doc';
        label.textContent = `${attachment.name} · ${documentLabel(attachment.name)} · ${formatBytes(file.size)}`;
        pendingPreview.appendChild(label);
      }
    }

    if (pendingRemove) {
      pendingRemove.addEventListener('click', () => clearPendingAttachment());
    }

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      pending.hidden = false;
      if (pendingText) pendingText.textContent = `Reading ${file.name}…`;
      if (pendingRemove) pendingRemove.hidden = true;
      try {
        pendingAttachment = await readAttachment(file, (percent) => {
          if (pendingText) pendingText.textContent = `Reading ${file.name}: ${percent}%`;
        });
        if (pendingText) pendingText.textContent = `Ready to send: ${pendingAttachment.name}`;
        renderPendingPreview(file, pendingAttachment);
        if (pendingRemove) pendingRemove.hidden = false;
      } catch (error) {
        App.toast(error.message, 'error');
        clearPendingAttachment();
      }
    });

    const mic = form.querySelector('[data-chat-record]');
    const voicePanel = document.querySelector('[data-chat-voice]');
    if (mic && voicePanel) {
      mic.addEventListener('click', () => startVoice(conversation));
      voicePanel.querySelectorAll('[data-voice-stop]').forEach((button) =>
        button.addEventListener('click', () => stopVoice())
      );
      voicePanel.querySelectorAll('[data-voice-discard]').forEach((button) =>
        button.addEventListener('click', () => discardVoice())
      );
      const voiceSend = voicePanel.querySelector('[data-voice-send]');
      if (voiceSend) voiceSend.addEventListener('click', () => sendVoice(conversation));
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (failedSendCountFor(conversation.id)) {
        App.toast('Retry or discard the failed message first.', 'error');
        return;
      }
      const body = form.body.value.trim();
      if (!body && !pendingAttachment) return;
      const payload = {
        body,
        attachment: pendingAttachment ? { ...pendingAttachment } : null
      };
      await sendComposerMessage(conversation, payload);
    });
  }

  function upsertConversation(conversation) {
    if (!conversation || !conversation.id) return;
    const index = conversationsCache.findIndex((item) => item.id === conversation.id);
    if (index >= 0) conversationsCache[index] = conversation;
    else conversationsCache.unshift(conversation);
  }

  function updateThreadHead(conversation) {
    const head = document.querySelector('.chat-thread-head');
    if (!head || !conversation) return;
    activeConversationType = conversation.type === 'group' ? 'group' : 'direct';
    const holder = document.createElement('div');
    holder.innerHTML = threadHead(conversation);
    const next = holder.firstElementChild;
    if (next) head.replaceWith(next);
  }

  async function refreshOpenConversation() {
    if (!activeConversation) return;
    const shown = activeConversation;
    try {
      const data = await App.api(
        `/api/chat/conversations/${shown}/messages?after=${lastMessageId}`
      );
      if (activeConversation !== shown) return;
      if (data.messages && data.messages.length) {
        appendMessages(data.messages);
        acknowledgeReceived(shown, data.messages);
        await acknowledgeRead(shown, lastMessageId);
      }
      refreshReceipts(shown);
    } catch {
      /* keep the current thread on a transient error */
    }
  }

  let catchUpTimer = null;
  function scheduleCatchUp() {
    if (catchUpTimer) window.clearTimeout(catchUpTimer);
    catchUpTimer = window.setTimeout(async () => {
      catchUpTimer = null;
      const onMessagesPage = Boolean(document.querySelector('[data-chat-list]'));
      if (onMessagesPage) {
        try {
          await loadConversations();
          renderList();
        } catch {
          /* the poll or the next event retries */
        }
      }
      if (!document.hidden && activeConversation) await refreshOpenConversation();
      App.refreshUnread();
    }, 120);
  }

  function onRealtimeEvent(event) {
    const detail = (event && event.detail) || {};
    const type = detail.event;
    const data = detail.data || {};
    if (type === 'ready' || (type === 'connection' && data.state === 'connected')) {
      scheduleCatchUp();
      return;
    }
    if (type === 'chat:message') {
      const conversationId = Number(data.conversationId);
      App.applyUnreadCounts({
        chatUnread: data.chatUnread,
        notificationUnread: data.notificationUnread
      });
      if (data.conversation) {
        upsertConversation(data.conversation);
        renderList();
      }
      if (!conversationId || !data.message) return;
      if (activeConversation === conversationId) {
        // If the thread is still loading its first fetch, catch up after the
        // render instead of dropping the event.
        if (!document.querySelector('[data-chat-messages]')) {
          scheduleCatchUp();
          return;
        }
        appendMessages([data.message]);
        acknowledgeReceived(conversationId, [data.message]);
        if (!document.hidden) {
          acknowledgeRead(conversationId, lastMessageId).then(() => refreshReceipts(conversationId));
        }
      }
      return;
    }
    if (type === 'chat:receipt') {
      const conversationId = Number(data.conversationId);
      const messageId = Number(data.messageId);
      if (!Receipts || activeConversation !== conversationId || !messageId || !data.summary) return;
      let cache = receiptCache.get(conversationId);
      if (!cache) {
        cache = new Map();
        receiptCache.set(conversationId, cache);
      }
      const cached = {
        ...data.summary,
        __final: Receipts.statusFor(data.summary) === 'read'
      };
      cache.set(messageId, cached);
      applyReceiptSummary(messageId, cached);
      return;
    }
    if (type === 'chat:conversation') {
      App.applyUnreadCounts({
        chatUnread: data.chatUnread,
        notificationUnread: data.notificationUnread
      });
      if (!data.conversation) return;
      upsertConversation(data.conversation);
      renderList();
      if (activeConversation === Number(data.conversation.id)) {
        updateThreadHead(data.conversation);
      }
      return;
    }
    if (type === 'chat:members') {
      App.applyUnreadCounts({
        chatUnread: data.chatUnread,
        notificationUnread: data.notificationUnread
      });
      const conversationId = Number(data.conversationId);
      if (data.conversation) {
        upsertConversation(data.conversation);
        renderList();
        if (activeConversation === conversationId) updateThreadHead(data.conversation);
      }
      return;
    }
    if (type === 'chat:unread') {
      App.applyUnreadCounts({
        chatUnread: data.chatUnread,
        notificationUnread: data.notificationUnread
      });
      if (data.conversation) {
        upsertConversation(data.conversation);
        renderList();
      }
      return;
    }
    if (type === 'chat:conversation_removed') {
      const conversationId = Number(data.conversationId);
      if (!conversationId) return;
      conversationsCache = conversationsCache.filter((item) => item.id !== conversationId);
      renderList();
      if (activeConversation === conversationId) {
        activeConversation = null;
        renderThreadPlaceholder();
        App.refreshUnread();
        App.toast('You are no longer a member of this conversation.');
      }
    }
  }

  document.addEventListener('oc:realtime-event', onRealtimeEvent);

  function startPolling() {
    if (pollTimer) window.clearInterval(pollTimer);
    pollTimer = window.setInterval(async () => {
      if (document.hidden || !activeConversation) return;
      // With a live SSE stream the fallback poll stays quiet. If SSE is
      // unavailable, closed or disconnected, this poll runs every 6 seconds.
      if (window.OCRealtime && window.OCRealtime.isConnected()) return;
      const thread = document.querySelector('[data-chat-thread]');
      if (!thread) {
        window.clearInterval(pollTimer);
        pollTimer = null;
        return;
      }
      await refreshOpenConversation();
      try {
        await loadConversations();
        renderList();
      } catch {
        /* keep the existing list on a transient error */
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
    if (Number.isFinite(requested)) await openConversation(requested);

    startPolling();
  };

  document.addEventListener('click', async (event) => {
    const receipt = event.target.closest('[data-receipt-message]');
    if (receipt && activeConversation) {
      event.preventDefault();
      openReceiptsModal(activeConversation, Number(receipt.dataset.receiptMessage));
      return;
    }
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
    const back = event.target.closest('[data-chat-back]');
    if (back) {
      event.preventDefault();
      closeThread();
      return;
    }
    const retry = event.target.closest('[data-chat-retry]');
    if (retry && document.querySelector('[data-chat-thread]')) {
      event.preventDefault();
      if (retry.disabled) return;
      const retryId = Number(retry.dataset.chatRetry);
      if (!Number.isFinite(retryId)) return;
      retry.disabled = true;
      retry.textContent = 'Retrying…';
      openConversation(retryId);
      return;
    }

    const retrySend = event.target.closest('[data-chat-retry-send]');
    if (retrySend && document.querySelector('[data-chat-thread]')) {
      event.preventDefault();
      if (retrySend.disabled) return;
      const failedId = retrySend.dataset.chatRetrySend;
      if (retryingFailedSends.has(failedId)) return;
      const failed = failedSendStore ? failedSendStore.get(failedId) : null;
      if (!failed) return;
      retryingFailedSends.add(failedId);
      retrySend.disabled = true;
      retrySend.textContent = 'Retrying…';
      const conversation = { id: failed.conversationId };
      await sendComposerMessage(conversation, failed, failedId);
      retryingFailedSends.delete(failedId);
      if (failedSendStore && failedSendStore.get(failedId)) {
        const button = document.querySelector(`[data-chat-retry-send="${failedId}"]`);
        if (button) {
          button.disabled = false;
          button.textContent = 'Retry';
        }
      }
      return;
    }

    const discardFailed = event.target.closest('[data-chat-discard-failed]');
    if (discardFailed && document.querySelector('[data-chat-thread]')) {
      event.preventDefault();
      removeFailedMessage(discardFailed.dataset.chatDiscardFailed);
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
    discardVoice();
  });
})();
