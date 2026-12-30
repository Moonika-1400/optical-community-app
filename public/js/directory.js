'use strict';

/* EyeConnect professionals directory. Data comes from GET /api/directory,
 * which only returns professional profile fields, never contact details. */
(function () {
  const filters = document.getElementById('directoryFilters');
  const results = document.getElementById('directoryResults');
  const count = document.getElementById('directoryCount');
  const professionSelect = document.getElementById('dirProfession');
  const qualificationSelect = document.getElementById('dirQualification');
  const workplaceSelect = document.getElementById('dirWorkplace');
  const stateList = document.getElementById('dirStates');
  if (!filters || !results) return;

  const PAGE_SIZE = 60;
  let options = null;
  let timer = null;
  let requestId = 0;
  let offset = 0;
  let total = 0;
  let loadingMore = false;
  let allResults = [];
  let loadMoreButton = document.createElement('button');
  loadMoreButton.type = 'button';
  loadMoreButton.className = 'btn btn-secondary';
  loadMoreButton.textContent = 'Load more';
  loadMoreButton.style.display = 'none';
  if (results) results.insertAdjacentElement('afterend', loadMoreButton);
  loadMoreButton.addEventListener('click', loadMore);

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'OC';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function fillSelects() {
    professionSelect.innerHTML =
      '<option value="">All professions</option>' +
      options.professions
        .map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.label)}</option>`)
        .join('');

    workplaceSelect.innerHTML =
      '<option value="">All workplaces</option>' +
      options.workplaceTypes
        .map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.label)}</option>`)
        .join('');

    stateList.innerHTML = options.states
      .map((state) => `<option value="${escapeHtml(state)}"></option>`)
      .join('');
  }

  function fillQualifications() {
    const profession = options.professions.find((item) => item.id === professionSelect.value);
    qualificationSelect.innerHTML = '<option value="">All qualifications</option>';
    if (!profession) return;
    profession.qualifications
      .forEach((label) => {
        const option = document.createElement('option');
        option.value = label;
        option.textContent = label;
        qualificationSelect.appendChild(option);
      });
  }

  function card(item) {
    const qualification = item.qualifications[0] || '';
    const place = [...new Set([item.city, item.district, item.state].filter(Boolean))].join(', ');
    return `<article class="ec-card" data-member="${item.id}">
      <div class="ec-card-top">
        ${item.profilePicture
          ? `<img class="ec-avatar" src="${escapeHtml(item.profilePicture)}" alt="">`
          : `<span class="ec-avatar" aria-hidden="true">${escapeHtml(initials(item.name))}</span>`}
        <div>
          <h3>${escapeHtml(item.name)}</h3>
          <p class="ec-role">${escapeHtml(item.professionLabel || 'Member')}</p>
        </div>
      </div>
      <p class="ec-meta">${escapeHtml(qualification)}</p>
      <p class="ec-meta">${escapeHtml(item.organizationName || item.workplaceLabel || 'Independent')}</p>
      <p class="ec-meta">${escapeHtml(place || 'Location not shared')}</p>
      <div class="ec-card-actions">
        <a class="btn btn-secondary" href="/profile/${item.id}">View profile</a>
        ${
          item.isSelf
            ? '<span class="ec-meta">This is you</span>'
            : item.relation === 'connected'
              ? '<span class="ec-meta">Connected</span>'
              : item.relation === 'pending_out'
                ? '<span class="ec-meta">Request sent</span>'
                : item.relation === 'pending_in'
                  ? `<a class="btn btn-primary" href="/profile/${item.id}">Respond to request</a>`
                  : `<button class="btn btn-primary" type="button" data-connect="${item.id}">Connect</button>`
        }
      </div>
    </article>`;
  }

  function queryParams(offsetValue) {
    const params = new URLSearchParams();
    new FormData(filters).forEach((value, key) => {
      const text = String(value || '').trim();
      if (text) params.set(key, text);
    });
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String(offsetValue));
    return params.toString();
  }

  function renderResults(items) {
    results.innerHTML = items.length
      ? items.map(card).join('')
      : '<div class="ec-empty">No professionals match these filters yet.</div>';
    count.textContent = `${items.length} of ${total} ${total === 1 ? 'professional' : 'professionals'} found`;
    if (loadMoreButton) {
      loadMoreButton.style.display = items.length < total ? '' : 'none';
      loadMoreButton.disabled = false;
      loadMoreButton.textContent = 'Load more';
    }
  }

  async function load(reset) {
    if (reset) {
      offset = 0;
      total = 0;
      allResults = [];
      loadingMore = false;
    }
    const id = ++requestId;
    try {
      const data = await window.OC.api(`/api/directory?${queryParams(offset)}`);
      if (id !== requestId) return 'stale';
      const page = data.results || [];
      const next = reset
        ? page
        : [...allResults, ...page.filter((item) => !allResults.some((existing) => existing.id === item.id))];
      allResults = next;
      offset = next.length;
      total = Number(data.total || next.length);
      renderResults(next);
      return 'ok';
    } catch (error) {
      if (id !== requestId) return 'stale';
      results.innerHTML = '<div class="ec-empty">Could not load the directory. Reload the page to try again.</div>';
      count.textContent = error.message || 'Directory unavailable';
      if (loadMoreButton) loadMoreButton.style.display = 'none';
      return 'error';
    }
  }

  async function loadMore() {
    if (loadingMore || offset >= total) return;
    loadingMore = true;
    if (loadMoreButton) {
      loadMoreButton.disabled = true;
      loadMoreButton.textContent = 'Loading...';
    }
    const outcome = await load(false);
    if (outcome === 'stale') return;
    loadingMore = false;
    if (loadMoreButton) {
      loadMoreButton.disabled = false;
      loadMoreButton.textContent = 'Load more';
    }
  }

  function scheduleLoad() {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => load(true), 250);
  }

  filters.addEventListener('input', scheduleLoad);
  filters.addEventListener('change', (event) => {
    if (event.target === professionSelect) {
      fillQualifications();
    }
    scheduleLoad();
  });
  filters.addEventListener('submit', (event) => {
    event.preventDefault();
    load(true);
  });

  results.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-connect]');
    if (!button || button.disabled) return;
    button.disabled = true;
    button.textContent = 'Sending…';
    try {
      await window.OC.api(`/api/connections/${button.dataset.connect}/request`, {
        method: 'POST',
        body: {}
      });
      button.textContent = 'Request sent';
    } catch (error) {
      button.disabled = false;
      button.textContent = 'Connect';
      window.alert(error.message || 'Could not send the request. Please try again.');
    }
  });

  (async function init() {
    try {
      options = await window.OC.api('/api/registration/options');
    } catch {
      count.textContent = 'Could not load filters. Reload the page to try again.';
      return;
    }
    fillSelects();
    fillQualifications();
    await load(true);
  })();
})();
