'use strict';

/* Optical Community — role experience layer.
 *
 * Turns the eight community roles into distinct workspaces: a role-specific
 * dashboard above the feed, role-matched shortcuts, and role profile fields.
 *
 * Runs in two contexts:
 *   1. The real signed-in app, where every figure comes from live API data.
 *   2. Demo Mode, where sample figures are shown with an explicit "Sample
 *      figure" note and a persistent demo banner.
 */

window.OCRole = (function () {
  const FALLBACK_ACCENT = '#0f766e';

  function sample() {
    return window.OCMock || null;
  }

  function config(roleKey) {
    const mock = sample();
    if (mock && mock.roles[roleKey]) return mock.roles[roleKey];
    return null;
  }

  function label(roleKey) {
    const found = config(roleKey);
    if (found) return found.label;
    if (window.OCApp && window.OCApp.roleLabel) return window.OCApp.roleLabel(roleKey);
    return 'Optical Professional';
  }

  function meta(roleKey) {
    const found = config(roleKey);
    const name = label(roleKey);
    return {
      key: roleKey,
      label: name,
      accent: (found && found.accent) || FALLBACK_ACCENT,
      tagline: (found && found.tagline) || 'Your professional workspace for the optical industry.',
      short: (found && found.short) || name,
      initials: name
        .split(/[\s/]+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((word) => word[0])
        .join('')
        .toUpperCase()
    };
  }

  function kpiStrip(items) {
    if (!items || !items.length) return '';
    return `<dl class="role-kpis">
      ${items
        .map(
          (item) => `<div class="role-kpi">
            <dt>${esc(item.label)}</dt>
            <dd>${esc(item.value)}</dd>
            ${item.hint ? `<small>${esc(item.hint)}</small>` : ''}
          </div>`
        )
        .join('')}
    </dl>`;
  }

  function esc(value) {
    if (window.OCApp && window.OCApp.esc) return window.OCApp.esc(value);
    return String(value === null || value === undefined ? '' : value).replace(
      /[&<>"']/g,
      (character) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]
    );
  }

  function escAttr(value) {
    return esc(value);
  }

  /* Demo Mode has no /create or /organization screen, so those role links
     point at the demo feed and profile instead of the signed-in app. */
  function target(href, demo) {
    if (!demo || !href) return href || '#/home';
    if (href.charAt(0) === '#') return href;
    if (href.indexOf('/create') === 0) return '#/home';
    if (href.indexOf('/organization') === 0) return '#/profile';
    return `#${href}`;
  }

  function dashboard(user, options) {
    const opts = options || {};
    const demo = Boolean(opts.demo);
    const found = config(user && user.role);
    if (!found) return '';

    let kpis;
    if (demo) {
      kpis = found.kpis;
    } else {
      const counts = opts.counts || (window.OCApp && window.OCApp.state.counts) || {};
      const appState = (window.OCApp && window.OCApp.state) || {};
      kpis = [
        { label: 'Connections', value: String(counts.connections || 0) },
        { label: 'Invitations', value: String(counts.incoming || 0) },
        { label: 'Open roles', value: String(Array.isArray(appState.jobs) ? appState.jobs.length : 0) },
        { label: 'Unread', value: String(appState.unread || 0) }
      ];
    }

    const panels = demo ? found.panels : [];

    return `<section class="role-workspace" data-role="${escAttr(found.key)}" aria-labelledby="roleWorkspaceTitle">
      <div class="role-workspace-head">
        <div>
          <span class="role-workspace-eyebrow">${esc(found.label)} workspace</span>
          <h2 id="roleWorkspaceTitle">Your ${esc(found.short.toLowerCase())} dashboard</h2>
          <p>${esc(found.tagline)}</p>
        </div>
        <span class="role-workspace-badge">${demo ? 'Sample data' : 'Live account'}</span>
      </div>
      ${kpiStrip(kpis)}
      <div class="role-workspace-body">
        <div class="role-block">
          <h3>Quick actions</h3>
          <ul class="role-actions">
            ${found.actions
              .map(
                (action) => `<li><a href="${escAttr(target(action.href, demo))}">
                  <strong>${esc(action.label)}</strong>
                  <span>${esc(action.hint)}</span>
                </a></li>`
              )
              .join('')}
          </ul>
        </div>
        <div class="role-block">
          <h3>Focus for this week</h3>
          <ul class="role-focus">
            ${found.focus.map((item) => `<li><span>${esc(item)}</span></li>`).join('')}
          </ul>
        </div>
      </div>
    </section>
    ${
      demo
        ? `<p class="demo-note">All figures and lists in this workspace are sample data for the ${esc(
            found.label
          )} role. Nothing here is read from or written to the database.</p>`
        : ''
    }
    ${
      panels.length
        ? `<div class="role-panels">
            ${panels
              .map(
                (panel) => `<section class="role-panel">
                  <h3>${esc(panel.title)}</h3>
                  <span class="role-panel-sub">${esc(panel.subtitle || '')}</span>
                  <ul>
                    ${panel.items
                      .map(
                        (item) => `<li><a href="${escAttr(target(item.href, demo))}">
                          <strong>${esc(item.title)}</strong>
                          ${item.tag ? `<span class="role-tag">${esc(item.tag)}</span>` : ''}
                          <small>${esc(item.meta || '')}</small>
                        </a></li>`
                      )
                      .join('')}
                  </ul>
                </section>`
              )
              .join('')}
          </div>`
        : ''
    }`;
  }

  /* Role-specific profile fields. Real accounts show the values they have
     stored; demo accounts show sample values. Nothing is invented for a
     signed-in member. */
  function profilePanel(user, options) {
    const opts = options || {};
    const found = config(user && user.role);
    if (!found) return '';

    const live = [
      { label: 'Headline', value: user.headline },
      { label: 'Location', value: user.location },
      { label: 'Skills', value: user.skills },
      { label: 'Education', value: user.education },
      { label: 'Experience', value: user.experience },
      { label: 'Website', value: user.website }
    ].filter((field) => field.value);

    const fields = opts.demo ? found.fields : live;
    const signedIn = window.OCApp && window.OCApp.state && window.OCApp.state.user;
    const isSelf = !signedIn || !user || user.id === signedIn.id;
    if (!fields.length && !isSelf) return '';
    if (!fields.length) {
      return `<section class="role-profile-panel">
        <h2>${esc(found.label)} profile details</h2>
        <p class="demo-note">Add the details that matter for a ${esc(
          found.label.toLowerCase()
        )} — headline, skills, education and experience. They appear on your public profile.</p>
        <a class="btn btn-secondary btn-sm" href="/settings">Edit profile</a>
      </section>`;
    }

    return `<section class="role-profile-panel">
      <h2>${esc(found.label)} profile</h2>
      <span class="demo-note">${
        opts.demo ? 'Sample fields for this role.' : 'Shown on your public profile.'
      }</span>
      <dl class="role-fields">
        ${fields
          .map(
            (field) => `<div><dt>${esc(field.label)}</dt><dd>${esc(field.value)}</dd></div>`
          )
          .join('')}
      </dl>
    </section>`;
  }

  function roles() {
    const mock = sample();
    if (!mock) return [];
    return mock.roleList().map((role) => ({
      key: role.key,
      label: role.label,
      short: role.short,
      accent: role.accent,
      tagline: role.tagline
    }));
  }

  return { meta, dashboard, profilePanel, roles, label, config };
})();
