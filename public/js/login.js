'use strict';

(function () {
  const form = document.getElementById('loginForm');
  if (!form) return;

  const alertBox = document.getElementById('formAlert');
  const alertText = alertBox?.querySelector('[data-alert-text]');
  const successAlert = document.getElementById('successAlert');
  const submitButton = document.getElementById('loginSubmit');
  const submitLabel = submitButton?.querySelector('[data-submit-label]');
  const spinner = submitButton?.querySelector('[data-spinner]');
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const params = new URLSearchParams(window.location.search);
  let submitting = false;

  function safeNextPath() {
    const next = params.get('next');
    if (!next) return '/dashboard';
    try {
      const target = new URL(next, window.location.origin);
      if (target.origin !== window.location.origin) return '/dashboard';
      if (target.pathname.startsWith('/login') || target.pathname.startsWith('/register')) {
        return '/dashboard';
      }
      return `${target.pathname}${target.search}${target.hash}`;
    } catch {
      return '/dashboard';
    }
  }

  if (params.get('registered') === '1' && successAlert) {
    successAlert.hidden = false;
  }

  function showAlert(message) {
    if (!alertBox || !alertText) return;
    if (successAlert) successAlert.hidden = true;
    alertText.textContent = message;
    alertBox.hidden = false;
  }

  function clearAlert() {
    if (alertBox) alertBox.hidden = true;
  }

  function setFieldError(name, message) {
    const field = form.querySelector(`[data-field="${name}"]`);
    const error = form.querySelector(`[data-error-for="${name}"]`);
    if (field) field.classList.add('has-error');
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
  }

  function clearFieldError(name) {
    const field = form.querySelector(`[data-field="${name}"]`);
    const error = form.querySelector(`[data-error-for="${name}"]`);
    if (field) field.classList.remove('has-error');
    if (error) {
      error.textContent = '';
      error.hidden = true;
    }
  }

  function clearAllErrors() {
    clearFieldError('identifier');
    clearFieldError('password');
    clearAlert();
  }

  function focusFirstError(errors) {
    const first = ['identifier', 'password'].find((name) => errors[name]);
    if (!first) return;
    form.querySelector(`[data-field="${first}"] input`)?.focus();
  }

  function setLoading(isLoading) {
    submitting = isLoading;
    if (!submitButton) return;
    submitButton.disabled = isLoading;
    submitButton.setAttribute('aria-busy', String(isLoading));
    if (spinner) spinner.hidden = !isLoading;
    if (submitLabel) submitLabel.textContent = isLoading ? 'Logging in…' : 'Log in';
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;

    clearAllErrors();

    const formData = new FormData(form);
    const identifier = String(formData.get('identifier') || '').trim();
    const password = String(formData.get('password') || '');
    const remember = formData.get('remember') === 'on';
    const isEmail = identifier.includes('@');
    const phoneDigits = identifier.replace(/\D/g, '');
    const errors = {};

    if (!identifier) {
      errors.identifier = 'Enter your email or mobile number.';
    } else if (isEmail && !emailPattern.test(identifier)) {
      errors.identifier = 'Enter a valid email address.';
    } else if (!isEmail && phoneDigits.length < 6) {
      errors.identifier = 'Enter a valid mobile number.';
    }
    if (!password) errors.password = 'Enter your password.';

    if (Object.keys(errors).length > 0) {
      Object.entries(errors).forEach(([name, message]) => setFieldError(name, message));
      showAlert('Enter your email or mobile number and password to continue.');
      focusFirstError(errors);
      return;
    }

    setLoading(true);

    try {
      const data = await window.OC.api('/api/login', {
        method: 'POST',
        body: { identifier, password, remember }
      });
      const nextPath = params.get('next') ? safeNextPath() : (data?.user?.isAdmin ? '/admin' : '/dashboard');
      window.location.replace(nextPath);
    } catch (error) {
      if (error.fields) {
        Object.entries(error.fields).forEach(([name, message]) => {
          if (name === 'email' || name === 'identifier') setFieldError('identifier', message);
          else if (name === 'password') setFieldError(name, message);
        });
      }
      showAlert(error.message || 'We could not log you in. Please try again.');
      setLoading(false);
      form.querySelector('[name="password"]')?.focus();
    }
  });

  form.addEventListener('input', (event) => {
    if (event.target.name === 'identifier' || event.target.name === 'password') {
      clearFieldError(event.target.name);
    }
    clearAlert();
  });

  document.addEventListener('oc:auth', (event) => {
    if (event.detail?.user && !submitting) {
      window.location.replace(safeNextPath());
    }
  });
})();
