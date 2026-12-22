'use strict';

(function () {
  async function api(url, options = {}) {
    const request = {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: { ...(options.headers || {}) }
    };

    if (options.body !== undefined) {
      request.headers['Content-Type'] = 'application/json';
      request.body =
        typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }

    let response;
    try {
      response = await fetch(url, request);
    } catch {
      const networkError = new Error(
        'We could not reach the server. Check your connection and try again.'
      );
      networkError.status = 0;
      throw networkError;
    }

    const text = await response.text();
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = {};
      }
    }

    if (!response.ok) {
      const error = new Error(data.error || 'Something went wrong. Please try again.');
      error.status = response.status;
      error.fields = data.fields || null;
      // Keep the parsed body so callers can read extra fields such as the
      // delivery endpoint's `expectedMessageId`.
      error.data = data;
      throw error;
    }

    return data;
  }

  function initials(name) {
    const parts = String(name || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return 'OC';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function firstName(name) {
    return String(name || '').trim().split(/\s+/)[0] || 'there';
  }

  function setupNavToggle() {
    const toggle = document.querySelector('[data-nav-toggle]');
    const nav = document.querySelector('[data-primary-nav]');
    if (!toggle || !nav) return;

    function closeNav() {
      nav.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
      document.body.classList.remove('nav-open');
    }

    toggle.addEventListener('click', () => {
      const isOpen = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(isOpen));
      document.body.classList.toggle('nav-open', isOpen);
    });

    nav.addEventListener('click', (event) => {
      if (event.target.closest('a, button')) closeNav();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeNav();
    });

    document.addEventListener('click', (event) => {
      if (
        nav.classList.contains('is-open') &&
        !nav.contains(event.target) &&
        !toggle.contains(event.target)
      ) {
        closeNav();
      }
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 900) closeNav();
    });
  }

  function setupPasswordToggles() {
    document.querySelectorAll('[data-password-toggle]').forEach((button) => {
      const input = document.getElementById(button.getAttribute('data-password-toggle'));
      if (!input) return;

      button.addEventListener('click', () => {
        const willShow = input.type === 'password';
        input.type = willShow ? 'text' : 'password';
        button.classList.toggle('is-visible', willShow);
        button.setAttribute('aria-pressed', String(willShow));
        button.setAttribute('aria-label', willShow ? 'Hide password' : 'Show password');
        input.focus({ preventScroll: true });
      });
    });
  }

  async function refreshAuthNav() {
    let user = null;
    try {
      const data = await api('/api/me');
      user = data.user;
    } catch (error) {
      if (error.status !== 401) {
        // A transient network issue should not make the navigation unusable.
        user = null;
      }
    }

    document.querySelectorAll('[data-guest]').forEach((element) => {
      element.hidden = Boolean(user);
    });
    document.querySelectorAll('[data-auth]').forEach((element) => {
      element.hidden = !user;
    });

    if (user) {
      document.querySelectorAll('[data-user-initials]').forEach((element) => {
        element.textContent = initials(user.name);
      });
      document.querySelectorAll('[data-user-first-name]').forEach((element) => {
        element.textContent = firstName(user.name);
      });
      document.querySelectorAll('[data-user-name]').forEach((element) => {
        element.textContent = user.name;
      });
      document.querySelectorAll('[data-user-role]').forEach((element) => {
        element.textContent = user.roleLabel || user.role || '';
      });
    }

    document.querySelectorAll('[data-admin]').forEach((element) => {
      element.hidden = !user || !user.isAdmin;
    });

    document.dispatchEvent(new CustomEvent('oc:auth', { detail: { user } }));
    return user;
  }

  function setSearchOpen(header, open) {
    header.classList.toggle('search-open', open);
    const toggle = header.querySelector('[data-search-toggle]');
    if (toggle) toggle.setAttribute('aria-expanded', String(open));
  }

  function setupMobileSearch() {
    document.querySelectorAll('[data-search-toggle]').forEach((toggle) => {
      const header = toggle.closest('.app-header');
      if (header) setSearchOpen(header, header.classList.contains('search-open'));
    });

    document.addEventListener('click', (event) => {
      const button = event.target.closest('[data-search-toggle]');
      if (!button) return;
      const header = button.closest('.app-header');
      if (!header) return;
      const willOpen = !header.classList.contains('search-open');
      setSearchOpen(header, willOpen);
      if (willOpen) {
        const input = header.querySelector('.app-search input');
        if (input) input.focus();
      }
    });

    document.addEventListener('click', (event) => {
      const openHeader = document.querySelector('.app-header.search-open');
      if (!openHeader) return;
      if (openHeader.contains(event.target)) return;
      setSearchOpen(openHeader, false);
    });
  }

  function setupLogout() {
    document.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-logout]');
      if (!button) return;

      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');

      try {
        await api('/api/logout', { method: 'POST', body: {} });
        window.location.assign('/');
      } catch (error) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        window.alert(error.message || 'Could not log out. Please try again.');
      }
    });
  }

  function setCurrentYear() {
    document.querySelectorAll('[data-current-year]').forEach((element) => {
      element.textContent = String(new Date().getFullYear());
    });
  }

  function setupDateLabel() {
    document.querySelectorAll('[data-today]').forEach((element) => {
      element.textContent = new Intl.DateTimeFormat(undefined, {
        weekday: 'long',
        month: 'long',
        day: 'numeric'
      }).format(new Date());
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const secure =
      location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1';
    if (!secure) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  function closeMenu(menu, restoreFocus) {
    if (!menu || !menu.open) return;
    menu.open = false;
    if (!restoreFocus) return;
    const summary = menu.querySelector(':scope > summary');
    if (summary) summary.focus({ preventScroll: true });
  }

  function setupMenus() {
    document.addEventListener('click', (event) => {
      document.querySelectorAll('.user-menu[open], .post-menu[open], .app-dock-more[open]').forEach((menu) => {
        if (!menu.contains(event.target)) menu.open = false;
      });
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const openMenus = Array.from(
        document.querySelectorAll('.user-menu[open], .post-menu[open], .app-dock-more[open]')
      );
      const focusedMenu = openMenus.find((menu) => menu.contains(document.activeElement));
      if (focusedMenu) {
        closeMenu(focusedMenu, true);
        return;
      }
      const openHeader = document.querySelector('.app-header.search-open');
      if (openHeader) {
        setSearchOpen(openHeader, false);
        const toggle = openHeader.querySelector('[data-search-toggle]');
        if (toggle) toggle.focus({ preventScroll: true });
        return;
      }
      if (openMenus.length) closeMenu(openMenus[0], false);
    });
  }

  function init() {
    registerServiceWorker();
    setupNavToggle();
    setupPasswordToggles();
    setupLogout();
    setupMobileSearch();
    setupMenus();
    setCurrentYear();
    setupDateLabel();
    refreshAuthNav();
  }

  window.OC = { api, initials, firstName, refreshAuthNav };

  if (document.readyState === 'complete') {
    init();
  } else {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  }
})();
