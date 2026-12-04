'use strict';

(function () {
  const loading = document.getElementById('dashLoading');
  const content = document.getElementById('dashContent');
  const errorBox = document.getElementById('dashError');
  const errorMessage = errorBox?.querySelector('[data-dash-error-message]');

  const roleBios = {
    student:
      'You are part of the next generation of optical professionals. Use your account to stay close to the people, guidance and perspective that help you grow.',
    professional:
      'Your experience matters. Stay connected to your profession, exchange practical insight and keep building the career you want in optics.',
    trainer:
      'You help shape the future of optical care. Your account connects you with students and professionals who can learn from your experience.',
    employer:
      'You are connected to the people who make optical practices thrive. Use your account to stay close to the community shaping the profession.'
  };

  function formatDate(value) {
    if (!value) return 'Recently';
    const normalized = String(value).includes('T')
      ? String(value)
      : `${String(value).replace(' ', 'T')}Z`;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat(undefined, {
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    }).format(date);
  }

  function setText(selector, text) {
    document.querySelectorAll(`[data-dash-${selector}]`).forEach((element) => {
      element.textContent = text;
    });
  }

  function populate(user) {
    const firstName = window.OC.firstName(user.name);
    const roleLabel = user.roleLabel || user.role || 'Community member';

    setText('first-name', firstName);
    setText('name', user.name);
    setText('initials', window.OC.initials(user.name));
    setText('role', roleLabel);
    setText('role-detail', roleLabel);
    setText('email', user.email || '—');
    setText('phone', user.phone || 'Not provided');
    setText('joined', formatDate(user.createdAt));

    const bio = document.querySelector('[data-dash-bio]');
    if (bio) bio.textContent = roleBios[user.role] || roleBios.professional;

    // Keep the page heading and accessible profile name in sync.
    document.title = `${firstName} — Optical Community`;
    const navInitials = document.querySelectorAll('[data-user-initials]');
    navInitials.forEach((element) => {
      element.textContent = window.OC.initials(user.name);
    });
    document.querySelectorAll('[data-user-first-name]').forEach((element) => {
      element.textContent = firstName;
    });
    document.querySelectorAll('[data-auth]').forEach((element) => {
      element.hidden = false;
    });
    document.querySelectorAll('[data-guest]').forEach((element) => {
      element.hidden = true;
    });
  }

  async function loadDashboard() {
    try {
      const data = await window.OC.api('/api/me');
      populate(data.user);
      if (loading) loading.hidden = true;
      if (content) content.hidden = false;
    } catch (error) {
      if (loading) loading.hidden = true;
      if (error.status === 401) {
        window.location.replace('/login?next=%2Fdashboard');
        return;
      }
      if (errorMessage) {
        errorMessage.textContent =
          error.message || 'Please check your connection and try again.';
      }
      if (errorBox) errorBox.hidden = false;
    }
  }

  loadDashboard();
})();
