'use strict';

/* My Network — browse, search, filter and connect with members. */

(function () {
  const App = window.OCApp;
  if (!App) return;

  const SAMPLE_PEOPLE = [
    {
      initials: 'AO',
      name: 'Amara Okafor',
      role: 'Optometrist',
      headline: 'Paediatric optometry · Community screening lead',
      location: 'Nairobi, Kenya',
      note: 'Example profile'
    },
    {
      initials: 'JL',
      name: 'Jonas Lindqvist',
      role: 'Optical Technician',
      headline: 'Freeform lens surfacing and lab quality control',
      location: 'Stockholm, Sweden',
      note: 'Example profile'
    },
    {
      initials: 'PR',
      name: 'Priya Raman',
      role: 'Optical Shop Owner',
      headline: 'Independent optical retail · Two practices',
      location: 'Chennai, India',
      note: 'Example profile'
    }
  ];

  function sampleDirectory() {
    return `<section class="sample-directory" aria-label="Example member profiles">
      <div class="sample-label"><span>Sample</span> Example member profiles — illustrative only, not real accounts</div>
      <div class="people-grid">
        ${SAMPLE_PEOPLE.map(
          (person) => `<article class="person-card is-sample">
            <span class="app-avatar app-avatar-lg">${person.initials}</span>
            <strong>${App.esc(person.name)}</strong>
            <span class="person-role">${App.esc(person.role)}</span>
            <p>${App.esc(person.headline)}</p>
            <span class="person-location">${App.esc(person.location)}</span>
            <span class="sample-pill">${person.note}</span>
          </article>`
        ).join('')}
      </div>
      <p class="sample-note">Invite colleagues to Optical Community to start building your real professional network.</p>
    </section>`;
  }

  function roleFilterOptions(selected) {
    return `<option value="">All roles</option>${App.ROLE_OPTIONS.map(
      (role) =>
        `<option value="${role}"${selected === role ? ' selected' : ''}>${App.esc(
          App.ROLE_LABELS[role]
        )}</option>`
    ).join('')}`;
  }

  function personCard(person) {
    const status = person.connectionStatus;
    let action = `<button type="button" class="btn btn-primary btn-sm" data-network-connect="${person.id}">Connect</button>`;
    if (status === 'connected') {
      action = `<a class="btn btn-secondary btn-sm" href="/profile/${person.id}">View profile</a>
        <button type="button" class="btn btn-ghost btn-sm" data-network-remove="${person.id}">Remove</button>`;
    } else if (status === 'pending_out') {
      action = `<button type="button" class="btn btn-secondary btn-sm" disabled>Request sent</button>`;
    } else if (status === 'pending_in') {
      action = `<button type="button" class="btn btn-primary btn-sm" data-network-accept="${person.id}">Accept</button>
        <button type="button" class="btn btn-ghost btn-sm" data-network-decline="${person.id}">Decline</button>`;
    }
    const isOrg = person.isOrganization;
    return `<article class="person-card" data-person-id="${person.id}">
      <a class="person-card-link" href="${isOrg ? `/organization/${person.id}` : `/profile/${person.id}`}">
        ${App.avatar(person, 'app-avatar-lg')}
        <strong>${App.esc(person.name)}</strong>
        <span class="person-role">${App.esc(person.roleLabel || App.roleLabel(person.role))}</span>
        <p>${App.esc(person.headline || person.bio || 'Member of the Optical Community.')}</p>
        ${person.location ? `<span class="person-location">${App.esc(person.location)}</span>` : ''}
      </a>
      <div class="person-stats">
        <span><b>${person.connectionCount || 0}</b> connections</span>
        <span><b>${person.postCount || 0}</b> posts</span>
      </div>
      <div class="person-actions">${action}</div>
    </article>`;
  }

  App.pages.network = async function network({ query }) {
    App.loading('Loading your network…');
    const activeTab = ['discover', 'invitations', 'connections'].includes(query.get('tab'))
      ? query.get('tab')
      : 'discover';
    const search = query.get('search') || '';
    const role = query.get('role') || '';

    let data;
    try {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (role) params.set('role', role);
      data = await App.api(`/api/network?${params}`);
    } catch (error) {
      App.error(error.message, () => App.pages.network({ query }));
      return;
    }

    const allPeople = data.people || [];
    const counts = data.counts || { connections: 0, incoming: 0, outgoing: 0 };
    App.state.counts = counts;

    function peopleForTab() {
      if (activeTab === 'invitations') return allPeople.filter((p) => p.connectionStatus === 'pending_in');
      if (activeTab === 'connections') return allPeople.filter((p) => p.connectionStatus === 'connected');
      return allPeople.filter((p) => p.connectionStatus !== 'connected' && p.connectionStatus !== 'pending_out');
    }

    function renderList() {
      const list = peopleForTab();
      const grid = document.querySelector('[data-people-grid]');
      if (!list.length) {
        if (activeTab === 'discover' && !search && !role && allPeople.length === 0) {
          grid.outerHTML = `<div data-people-grid>${sampleDirectory()}</div>`;
          return;
        }
        grid.innerHTML = App.empty({
          icon: activeTab === 'invitations' ? '✉' : activeTab === 'connections' ? '🤝' : '🔎',
          title:
            activeTab === 'invitations'
              ? 'No pending invitations'
              : activeTab === 'connections'
                ? 'No connections yet'
                : 'No members match your search',
          text:
            activeTab === 'discover'
              ? 'Try a different role or search term, or clear the filters.'
              : 'Your future optical network starts with a connection request.'
        });
        return;
      }
      grid.innerHTML = list.map((person) => personCard(person)).join('');
    }

    App.render(`<div class="network-layout">
      <div class="page-head">
        <h1>My Network</h1>
        <p>Connect with optometrists, opticians, technicians, students, trainers, companies and recruiters.</p>
      </div>

      <section class="feed-card network-toolbar">
        <form class="network-search" method="get" action="/network" role="search">
          <input type="hidden" name="tab" value="${activeTab}">
          <label class="sr-only" for="networkSearch">Search members</label>
          <div class="search-input">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input id="networkSearch" type="search" name="search" value="${App.escAttr(search)}" placeholder="Search by name, skill, location or organization">
          </div>
          <label class="sr-only" for="networkRole">Filter by role</label>
          <select id="networkRole" name="role">${roleFilterOptions(role)}</select>
          <button type="submit" class="btn btn-primary">Search</button>
          ${search || role ? '<a class="btn btn-ghost" href="/network?tab=' + activeTab + '">Clear</a>' : ''}
        </form>

        <div class="network-tabs" role="tablist" aria-label="Network views">
          <a class="network-tab${activeTab === 'discover' ? ' is-active' : ''}" href="/network?tab=discover${search ? `&search=${encodeURIComponent(search)}` : ''}${role ? `&role=${role}` : ''}" role="tab">Discover</a>
          <a class="network-tab${activeTab === 'invitations' ? ' is-active' : ''}" href="/network?tab=invitations" role="tab">Invitations${counts.incoming ? `<b>${counts.incoming}</b>` : ''}</a>
          <a class="network-tab${activeTab === 'connections' ? ' is-active' : ''}" href="/network?tab=connections" role="tab">Connections<b>${counts.connections}</b></a>
        </div>
      </section>

      <div class="people-grid" data-people-grid></div>
    </div>`);
    document.title = 'My Network — Optical Community';
    renderList();

    async function act(button, request) {
      if (button.disabled) return false;
      button.disabled = true;
      try {
        await request();
        const refreshed = await App.api('/api/network');
        allPeople.length = 0;
        allPeople.push(...(refreshed.people || []));
        App.state.counts = refreshed.counts;
        const tabs = document.querySelectorAll('.network-tab');
        if (tabs[1]) {
          tabs[1].innerHTML = `Invitations${refreshed.counts.incoming ? `<b>${refreshed.counts.incoming}</b>` : ''}`;
        }
        if (tabs[2]) tabs[2].innerHTML = `Connections<b>${refreshed.counts.connections}</b>`;
        renderList();
        return true;
      } catch (error) {
        App.toast(error.message, 'error');
        button.disabled = false;
        return false;
      }
    }

    document.querySelector('[data-people-grid]').addEventListener('click', (event) => {
      const connect = event.target.closest('[data-network-connect]');
      if (connect) {
        act(connect, () =>
          App.api(`/api/connections/${connect.dataset.networkConnect}/request`, {
            method: 'POST',
            body: {}
          })
        ).then((ok) => {
          if (ok) App.toast('Connection request sent.');
        });
        return;
      }
      const accept = event.target.closest('[data-network-accept]');
      if (accept) {
        act(accept, () =>
          App.api(`/api/connections/${accept.dataset.networkAccept}/respond`, {
            method: 'POST',
            body: { action: 'accept' }
          })
        ).then((ok) => {
          if (ok) App.toast('You are now connected.');
        });
        return;
      }
      const decline = event.target.closest('[data-network-decline]');
      if (decline) {
        act(decline, () =>
          App.api(`/api/connections/${decline.dataset.networkDecline}/respond`, {
            method: 'POST',
            body: { action: 'decline' }
          })
        );
        return;
      }
      const remove = event.target.closest('[data-network-remove]');
      if (remove) {
        App.confirm('Remove this connection? You can send a new request later.', {
          title: 'Remove connection',
          confirmLabel: 'Remove'
        }).then((ok) => {
          if (!ok) return;
          act(remove, () =>
            App.api(`/api/connections/${remove.dataset.networkRemove}`, { method: 'DELETE' })
          );
        });
      }
    });
  };
})();
