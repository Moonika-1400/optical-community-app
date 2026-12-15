'use strict';

/*
 * EyeConnect registration wizard.
 *
 * Steps: 1 account, 2 profession, 3 qualification, 4 current work, 5 profile.
 * Options come from /api/registration/options, so professions and
 * qualifications are configurable data rather than hard-coded lists.
 */
(function () {
  const form = document.getElementById('registerForm');
  if (!form) return;

  const alertBox = document.getElementById('formAlert');
  const alertText = alertBox?.querySelector('[data-alert-text]');
  const submitButton = document.getElementById('registerSubmit');
  const submitLabel = submitButton?.querySelector('[data-submit-label]');
  const spinner = submitButton?.querySelector('[data-spinner]');
  const steps = Array.from(form.querySelectorAll('[data-step]'));
  const progressItems = Array.from(document.querySelectorAll('[data-progress]'));
  const professionBox = document.getElementById('professionOptions');
  const qualificationBox = document.getElementById('qualificationOptions');
  const qualificationHint = document.getElementById('qualificationHint');
  const workplaceSelect = document.getElementById('workplaceType');
  const experienceSelect = document.getElementById('experienceLevel');
  const stateList = document.getElementById('stateList');
  const photoInput = document.getElementById('profilePicture');
  const photoPreview = document.querySelector('[data-photo-preview]');
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const phonePattern = /^[+()\d\s.-]{7,20}$/;

  const fieldSteps = {
    email: 1, phone: 1, password: 1, confirmPassword: 1,
    profession: 2, professionOther: 2,
    qualifications: 3, qualificationOther: 3,
    workplaceType: 4, workplaceOther: 4, organizationName: 4,
    workState: 4, workDistrict: 4, workCity: 4,
    studyCollege: 4, studyState: 4, studyDistrict: 4, studyCity: 4,
    name: 5, profilePicture: 5, experienceLevel: 5,
    state: 5, district: 5, city: 5, about: 5
  };

  let options = null;
  let current = 1;
  let submitting = false;
  let photoData = '';

  // ---------------------------------------------------------------- helpers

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
    const input = form.querySelector(`[name="${name}"]`);
    const field = input?.closest('.ec-field') || form.querySelector(`[data-field="${name}"]`);
    const error = form.querySelector(`[data-error-for="${name}"]`);
    if (field) field.classList.add('has-error');
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
  }

  function clearFieldError(name) {
    const input = form.querySelector(`[name="${name}"]`);
    const field = input?.closest('.ec-field') || form.querySelector(`[data-field="${name}"]`);
    const error = form.querySelector(`[data-error-for="${name}"]`);
    if (field) field.classList.remove('has-error');
    if (error) {
      error.textContent = '';
      error.hidden = true;
    }
  }

  function clearAllErrors() {
    Object.keys(fieldSteps).forEach(clearFieldError);
    clearAlert();
  }

  function showErrors(errors) {
    Object.entries(errors).forEach(([name, message]) => setFieldError(name, message));
    if (Object.keys(errors).length) {
      showAlert('Please correct the highlighted fields and try again.');
      const first = Object.keys(errors)[0];
      const step = fieldSteps[first];
      if (step && step !== current) goTo(step);
      form.querySelector(`[name="${first}"]`)?.focus({ preventScroll: false });
    }
  }

  function goTo(step) {
    current = step;
    steps.forEach((section) => {
      section.hidden = Number(section.dataset.step) !== step;
    });
    progressItems.forEach((item) => {
      const value = Number(item.dataset.progress);
      item.classList.toggle('is-done', value < step);
      item.classList.toggle('is-current', value === step);
      item.setAttribute('aria-current', value === step ? 'step' : 'false');
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function valueOf(name) {
    const fields = form.querySelectorAll(`[name="${name}"]`);
    if (fields.length > 1) {
      const checked = form.querySelector(`[name="${name}"]:checked`);
      return checked && typeof checked.value === 'string' ? checked.value.trim() : '';
    }
    const field = fields[0];
    return field && typeof field.value === 'string' ? field.value.trim() : '';
  }

  function checkedValues(name) {
    return Array.from(form.querySelectorAll(`[name="${name}"]:checked`)).map((input) => input.value);
  }

  function selectedProfession() {
    const id = valueOf('profession');
    return options?.professions.find((item) => item.id === id) || null;
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ---------------------------------------------------------------- rendering

  function renderProfessions() {
    professionBox.innerHTML = options.professions
      .map(
        (item) => `<label class="ec-option">
          <input type="radio" name="profession" value="${escapeHtml(item.id)}">
          <span class="ec-option-body"><strong>${escapeHtml(item.label)}</strong></span>
        </label>`
      )
      .join('');
  }

  function renderQualifications() {
    const profession = selectedProfession();
    qualificationBox.innerHTML = '';
    document.querySelector('[data-when-qualification-other]').hidden = true;

    if (!profession || profession.manual) {
      qualificationHint.textContent = profession
        ? 'No qualification list for this profession. Continue to the next step.'
        : 'Choose a profession first.';
      return;
    }

    const multi = Boolean(profession.multi);
    qualificationHint.textContent = multi
      ? 'Choose one or more business types.'
      : 'Choose the qualification that matches your profession.';

    const type = multi ? 'checkbox' : 'radio';
    qualificationBox.innerHTML = profession.qualifications
      .map(
        (label) => `<label class="ec-option ec-option-compact">
          <input type="${type}" name="qualification" value="${escapeHtml(label)}">
          <span class="ec-option-body"><strong>${escapeHtml(label)}</strong></span>
        </label>`
      )
      .join('');
  }

  function renderWorkplaceAndExperience() {
    workplaceSelect.innerHTML =
      '<option value="">Select a workplace type</option>' +
      options.workplaceTypes
        .map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.label)}</option>`)
        .join('');

    experienceSelect.innerHTML =
      '<option value="">Select experience</option>' +
      options.experienceLevels
        .map((label) => `<option value="${escapeHtml(label)}">${escapeHtml(label)}</option>`)
        .join('');

    stateList.innerHTML = options.states
      .map((state) => `<option value="${escapeHtml(state)}"></option>`)
      .join('');
  }

  function updateConditionalFields() {
    const profession = selectedProfession();
    document.querySelector('[data-when-profession-other]').hidden = !(profession && profession.manual);

    const workplace = valueOf('workplaceType');
    document.querySelectorAll('[data-when]').forEach((field) => {
      field.hidden = field.dataset.when !== workplace;
    });

    const orgOptional = ['not_working', 'student', 'self_employed', 'other'].includes(workplace);
    const orgOptionalLabel = document.querySelector('[data-org-optional]');
    if (orgOptionalLabel) orgOptionalLabel.hidden = !orgOptional;
  }

  // ---------------------------------------------------------------- validation

  function validateStep(step) {
    const errors = {};

    if (step === 1) {
      const email = valueOf('email');
      const phone = valueOf('phone');
      const password = form.querySelector('[name="password"]').value;
      const confirm = form.querySelector('[name="confirmPassword"]').value;

      if (!email && !phone) {
        errors.email = 'Enter an email address or a mobile number.';
      } else if (email && !emailPattern.test(email)) {
        errors.email = 'Enter a valid email address.';
      }
      if (phone && (!phonePattern.test(phone) || phone.replace(/\D/g, '').length < 6)) {
        errors.phone = 'Enter a valid mobile number.';
      }
      if (password.length < 8) {
        errors.password = 'Use at least 8 characters.';
      } else if (new TextEncoder().encode(password).length > 72) {
        errors.password = 'Use 72 characters or fewer.';
      }
      if (confirm !== password) errors.confirmPassword = 'Passwords do not match.';
    }

    if (step === 2) {
      const profession = selectedProfession();
      if (!profession) errors.profession = 'Choose your profession.';
      else if (profession.manual && !valueOf('professionOther')) {
        errors.professionOther = 'Please specify your profession.';
      }
    }

    if (step === 3) {
      const profession = selectedProfession();
      if (profession && !profession.manual && profession.qualifications.length) {
        const selected = checkedValues('qualification');
        if (selected.length === 0) errors.qualifications = 'Choose your qualification.';
        else if (selected.length > 1 && !profession.multi) {
          errors.qualifications = 'Choose only one option.';
        }
        if (selected.includes('Other') && !valueOf('qualificationOther')) {
          errors.qualificationOther = 'Please specify your qualification.';
        }
      }
    }

    if (step === 4) {
      const workplace = valueOf('workplaceType');
      if (!workplace) errors.workplaceType = 'Choose where you currently work.';
      if (workplace === 'other' && !valueOf('workplaceOther')) {
        errors.workplaceOther = 'Please specify your workplace type.';
      }
      const needsOrg = workplace && !['not_working', 'student', 'self_employed', 'other'].includes(workplace);
      if (needsOrg && !valueOf('organizationName')) {
        errors.organizationName = 'Enter the organization name.';
      }
      if (workplace && workplace !== 'not_working') {
        if (!valueOf('workState')) errors.workState = 'Enter the state.';
        if (!valueOf('workCity')) errors.workCity = 'Enter the city or town.';
      }
      if (workplace === 'student') {
        if (!valueOf('studyCollege')) errors.studyCollege = 'Enter your college name.';
        if (!valueOf('studyState')) errors.studyState = 'Enter the state.';
        if (!valueOf('studyCity')) errors.studyCity = 'Enter the city or town.';
      }
    }

    if (step === 5) {
      const name = valueOf('name');
      if (name.length < 2 || name.length > 100) errors.name = 'Enter your full name (2 to 100 characters).';
      if (valueOf('about').length > 1000) errors.about = 'Keep this under 1000 characters.';
      if (photoData && photoData.length > 6_000_000) {
        errors.profilePicture = 'Choose a smaller image (up to 4 MB).';
      }
    }

    return errors;
  }

  function next(step) {
    clearAllErrors();
    const errors = validateStep(step);
    if (Object.keys(errors).length) {
      showErrors(errors);
      return;
    }
    if (step < 5) goTo(step + 1);
  }

  // ---------------------------------------------------------------- payload

  function buildPayload() {
    const profession = selectedProfession();
    return {
      role: profession ? profession.role : 'professional',
      email: valueOf('email'),
      phone: valueOf('phone'),
      password: form.querySelector('[name="password"]').value,
      confirmPassword: form.querySelector('[name="confirmPassword"]').value,
      profession: valueOf('profession'),
      professionOther: valueOf('professionOther'),
      qualifications: checkedValues('qualification'),
      qualificationOther: valueOf('qualificationOther'),
      workplaceType: valueOf('workplaceType'),
      workplaceOther: valueOf('workplaceOther'),
      organizationName: valueOf('organizationName'),
      workState: valueOf('workState'),
      workDistrict: valueOf('workDistrict'),
      workCity: valueOf('workCity'),
      studyCollege: valueOf('studyCollege'),
      studyState: valueOf('studyState'),
      studyDistrict: valueOf('studyDistrict'),
      studyCity: valueOf('studyCity'),
      name: valueOf('name'),
      experienceLevel: valueOf('experienceLevel'),
      state: valueOf('state'),
      district: valueOf('district'),
      city: valueOf('city'),
      about: valueOf('about'),
      profilePicture: photoData || undefined
    };
  }

  function setLoading(isLoading) {
    submitting = isLoading;
    if (!submitButton) return;
    submitButton.disabled = isLoading;
    submitButton.setAttribute('aria-busy', String(isLoading));
    if (spinner) spinner.hidden = !isLoading;
    if (submitLabel) submitLabel.textContent = isLoading ? 'Creating your account…' : 'Create my account';
  }

  // ---------------------------------------------------------------- events

  form.addEventListener('click', (event) => {
    const nextButton = event.target.closest('[data-next]');
    if (nextButton) {
      next(Number(nextButton.closest('[data-step]').dataset.step));
      return;
    }
    const backButton = event.target.closest('[data-back]');
    if (backButton) {
      clearAllErrors();
      goTo(Math.max(1, Number(backButton.closest('[data-step]').dataset.step) - 1));
    }
  });

  form.addEventListener('change', (event) => {
    if (event.target.name === 'profession') {
      renderQualifications();
    }
    if (event.target.name === 'workplaceType' || event.target.name === 'profession') {
      updateConditionalFields();
    }
    if (event.target.name === 'qualification') {
      const otherWrap = document.querySelector('[data-when-qualification-other]');
      if (otherWrap) otherWrap.hidden = !checkedValues('qualification').includes('Other');
    }
    if (event.target.name && fieldSteps[event.target.name]) {
      clearFieldError(event.target.name);
    }
    clearAlert();
  });

  form.addEventListener('input', (event) => {
    if (event.target.name && fieldSteps[event.target.name]) {
      clearFieldError(event.target.name);
    }
    clearAlert();
  });

  form.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.tagName !== 'TEXTAREA') {
      event.preventDefault();
      next(current);
    }
  });

  photoInput?.addEventListener('change', () => {
    const file = photoInput.files && photoInput.files[0];
    photoData = '';
    if (!file) {
      if (photoPreview) photoPreview.style.backgroundImage = '';
      return;
    }
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setFieldError('profilePicture', 'Choose a JPEG, PNG or WebP image.');
      photoInput.value = '';
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setFieldError('profilePicture', 'Choose an image up to 4 MB.');
      photoInput.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      photoData = String(reader.result || '');
      clearFieldError('profilePicture');
      if (photoPreview) photoPreview.style.backgroundImage = `url("${photoData}")`;
    };
    reader.onerror = () => setFieldError('profilePicture', 'Could not read this image. Try another file.');
    reader.readAsDataURL(file);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;

    clearAllErrors();
    for (const step of [1, 2, 3, 4, 5]) {
      const errors = validateStep(step);
      if (Object.keys(errors).length) {
        showErrors(errors);
        return;
      }
    }

    setLoading(true);
    try {
      const data = await window.OC.api('/api/register', { method: 'POST', body: buildPayload() });
      // The server starts the session, so the profile is complete and the
      // member goes to the community feed directly.
      window.location.assign(data?.redirect || '/home');
    } catch (error) {
      const errors = error.fields || {};
      Object.entries(errors).forEach(([name, message]) => {
        if (fieldSteps[name]) setFieldError(name, message);
      });
      showAlert(error.message || 'We could not create your account. Please try again.');
      const first = Object.keys(errors).find((name) => fieldSteps[name]);
      if (first && fieldSteps[first] !== current) goTo(fieldSteps[first]);
      setLoading(false);
    }
  });

  // ---------------------------------------------------------------- start

  (async function init() {
    try {
      options = await window.OC.api('/api/registration/options');
    } catch {
      showAlert('Could not load the registration options. Check your connection and reload the page.');
      return;
    }
    renderProfessions();
    renderQualifications();
    renderWorkplaceAndExperience();
    updateConditionalFields();
    goTo(1);
  })();
})();
