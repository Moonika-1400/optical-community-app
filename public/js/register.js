'use strict';

(function () {
  const form = document.getElementById('registerForm');
  if (!form) return;

  const alertBox = document.getElementById('formAlert');
  const alertText = alertBox?.querySelector('[data-alert-text]');
  const submitButton = document.getElementById('registerSubmit');
  const submitLabel = submitButton?.querySelector('[data-submit-label]');
  const spinner = submitButton?.querySelector('[data-spinner]');
  const fieldOrder = ['name', 'email', 'phone', 'role', 'password', 'confirmPassword'];
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const phonePattern = /^[+()\d\s.-]{7,20}$/;
  let submitting = false;

  function showAlert(message) {
    if (!alertBox || !alertText) return;
    alertText.textContent = message;
    alertBox.hidden = false;
    alertBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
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
    fieldOrder.forEach(clearFieldError);
    clearAlert();
  }

  function getValues() {
    const data = Object.fromEntries(new FormData(form).entries());
    return {
      name: typeof data.name === 'string' ? data.name.trim() : '',
      email: typeof data.email === 'string' ? data.email.trim() : '',
      phone: typeof data.phone === 'string' ? data.phone.trim() : '',
      role: typeof data.role === 'string' ? data.role : '',
      password: typeof data.password === 'string' ? data.password : '',
      confirmPassword:
        typeof data.confirmPassword === 'string' ? data.confirmPassword : ''
    };
  }

  function validate(values) {
    const errors = {};

    if (values.name.length < 2 || values.name.length > 100) {
      errors.name = 'Enter your full name (2 to 100 characters).';
    }
    if (values.email.length > 254 || !emailPattern.test(values.email)) {
      errors.email = 'Enter a valid email address.';
    }
    if (
      values.phone &&
      (!phonePattern.test(values.phone) ||
        values.phone.replace(/\D/g, '').length < 6)
    ) {
      errors.phone = 'Enter a valid phone number or leave this blank.';
    }
    if (
      ![
        'student',
        'optometrist',
        'optician',
        'optical_technician',
        'shop_owner',
        'company',
        'trainer',
        'recruiter'
      ].includes(values.role)
    ) {
      errors.role = 'Choose the role that best describes you.';
    }
    if (values.password.length < 8) {
      errors.password = 'Password must be at least 8 characters.';
    } else if (new TextEncoder().encode(values.password).length > 72) {
      errors.password = 'Password is too long. Use 72 characters or fewer.';
    }
    if (values.confirmPassword !== values.password) {
      errors.confirmPassword = 'Passwords do not match.';
    }

    return errors;
  }

  function focusFirstError(errors) {
    const first = fieldOrder.find((name) => errors[name]);
    if (!first) return;
    const field = form.querySelector(`[data-field="${first}"]`);
    const control = field?.querySelector('input');
    control?.focus({ preventScroll: false });
  }

  function setLoading(isLoading) {
    submitting = isLoading;
    if (!submitButton) return;
    submitButton.disabled = isLoading;
    submitButton.setAttribute('aria-busy', String(isLoading));
    if (spinner) spinner.hidden = !isLoading;
    if (submitLabel) {
      submitLabel.textContent = isLoading ? 'Creating your account…' : 'Create my account';
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;

    clearAllErrors();
    const values = getValues();
    const errors = validate(values);

    if (Object.keys(errors).length > 0) {
      Object.entries(errors).forEach(([name, message]) => setFieldError(name, message));
      showAlert('Please correct the highlighted fields and try again.');
      focusFirstError(errors);
      return;
    }

    setLoading(true);

    try {
      await window.OC.api('/api/register', {
        method: 'POST',
        body: {
          name: values.name,
          email: values.email,
          phone: values.phone,
          role: values.role,
          password: values.password,
          confirmPassword: values.confirmPassword
        }
      });
      window.location.assign('/login?registered=1');
    } catch (error) {
      const fieldErrors = error.fields || {};
      Object.entries(fieldErrors).forEach(([name, message]) => {
        if (fieldOrder.includes(name)) setFieldError(name, message);
      });
      showAlert(error.message || 'We could not create your account. Please try again.');
      focusFirstError(fieldErrors);
      setLoading(false);
    }
  });

  form.addEventListener('input', (event) => {
    const name = event.target.name;
    if (fieldOrder.includes(name)) clearFieldError(name);
    clearAlert();
  });

  form.addEventListener('change', (event) => {
    const name = event.target.name;
    if (fieldOrder.includes(name)) clearFieldError(name);
    clearAlert();
  });
})();
