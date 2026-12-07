'use strict';

/* Optical Community — standalone Admin Panel (demo build).
 *
 * Every figure, member, organization, job, payment and report in this file is
 * sample data. The panel runs entirely in the browser: the sign in is
 * simulated, changes are stored in localStorage, and nothing is sent to the
 * server or written to a database.
 */

(function () {
  const STORAGE_KEY = 'oc-admin-demo-v1';
  const SESSION_KEY = 'oc-admin-demo-session';

  // -------------------------------------------------------------------------
  // Sample data
  // -------------------------------------------------------------------------

  function seed() {
    const daysAgo = (days) => {
      const date = new Date();
      date.setDate(date.getDate() - days);
      return date.toISOString().slice(0, 10);
    };

    return {
      users: [
        { id: 'u1', name: 'Aisha Rahman', email: 'aisha.rahman@example.test', role: 'Optical Student', joined: daysAgo(12), status: 'active', verified: true },
        { id: 'u2', name: 'Dr. Daniel Mwangi', email: 'daniel.mwangi@example.test', role: 'Optometrist', joined: daysAgo(86), status: 'active', verified: true },
        { id: 'u3', name: 'Grace Adeyemi', email: 'grace.adeyemi@example.test', role: 'Optician', joined: daysAgo(140), status: 'active', verified: true },
        { id: 'u4', name: 'Peter Okoye', email: 'peter.okoye@example.test', role: 'Optical Technician', joined: daysAgo(64), status: 'active', verified: false },
        { id: 'u5', name: 'Nia Patel', email: 'nia.patel@example.test', role: 'Optical Shop Owner', joined: daysAgo(210), status: 'active', verified: true },
        { id: 'u6', name: 'VisionCare Instruments', email: 'team@visioncare.example.test', role: 'Optical Company', joined: daysAgo(320), status: 'active', verified: true },
        { id: 'u7', name: 'Dr. Sofia Almeida', email: 'sofia.almeida@example.test', role: 'Trainer / Educator', joined: daysAgo(180), status: 'active', verified: true },
        { id: 'u8', name: 'Marcus Bell', email: 'marcus.bell@example.test', role: 'Recruiter', joined: daysAgo(96), status: 'active', verified: false },
        { id: 'u9', name: 'Lerato Dube', email: 'lerato.dube@example.test', role: 'Optician', joined: daysAgo(44), status: 'active', verified: false },
        { id: 'u10', name: 'Ahmed Al-Sayed', email: 'ahmed.alsayed@example.test', role: 'Optometrist', joined: daysAgo(9), status: 'pending', verified: false },
        { id: 'u11', name: 'Chinelo Obi', email: 'chinelo.obi@example.test', role: 'Optical Student', joined: daysAgo(3), status: 'pending', verified: false },
        { id: 'u12', name: 'Spammy Optics Deals', email: 'deals@example-spam.test', role: 'Optical Company', joined: daysAgo(2), status: 'blocked', verified: false },
        { id: 'u13', name: 'Ravi Menon', email: 'ravi.menon@example.test', role: 'Optical Shop Owner', joined: daysAgo(58), status: 'active', verified: true },
        { id: 'u14', name: 'Fatima Bello', email: 'fatima.bello@example.test', role: 'Trainer / Educator', joined: daysAgo(27), status: 'active', verified: false }
      ],
      organizations: [
        { id: 'o1', name: 'ClearView Optics', type: 'Optical shop', members: 8, jobs: 2, status: 'approved', verified: true },
        { id: 'o2', name: 'VisionCare Instruments', type: 'Equipment supplier', members: 24, jobs: 2, status: 'approved', verified: true },
        { id: 'o3', name: 'Optical Learning Institute', type: 'Training provider', members: 12, jobs: 1, status: 'approved', verified: true },
        { id: 'o4', name: 'Northern Optics Group', type: 'Optical retail group', members: 31, jobs: 2, status: 'approved', verified: false },
        { id: 'o5', name: 'Lens & Frame Studio', type: 'Independent practice', members: 5, jobs: 1, status: 'pending', verified: false },
        { id: 'o6', name: 'Discount Lens Warehouse', type: 'Unverified retailer', members: 2, jobs: 0, status: 'suspended', verified: false }
      ],
      jobs: [
        { id: 'j1', title: 'Optometrist — Paediatric Clinic', company: 'ClearView Optics', category: 'Optometry', status: 'active', posted: daysAgo(2), applicants: 14 },
        { id: 'j2', title: 'Dispensing Optician', company: 'Lens & Frame Studio', category: 'Opticianry', status: 'pending', posted: daysAgo(1), applicants: 4 },
        { id: 'j3', title: 'Optical Laboratory Technician', company: 'VisionCare Instruments', category: 'Lab & Manufacturing', status: 'active', posted: daysAgo(6), applicants: 22 },
        { id: 'j4', title: 'Optometry Internship (12 months)', company: 'ClearView Optics', category: 'Clinical Support', status: 'active', posted: daysAgo(1), applicants: 9 },
        { id: 'j5', title: 'Clinical Trainer — Contact Lenses', company: 'Optical Learning Institute', category: 'Education & Training', status: 'active', posted: daysAgo(8), applicants: 6 },
        { id: 'j6', title: 'Optical Retail Manager', company: 'Northern Optics Group', category: 'Management', status: 'pending', posted: daysAgo(3), applicants: 11 },
        { id: 'j7', title: 'Locum Optometrist — Weekend Clinics', company: 'Northern Optics Group', category: 'Optometry', status: 'closed', posted: daysAgo(24), applicants: 18 },
        { id: 'j8', title: 'Optical Sales Representative', company: 'VisionCare Instruments', category: 'Optical Sales', status: 'active', posted: daysAgo(13), applicants: 8 }
      ],
      liveClasses: [
        { id: 'lc1', title: 'Toric Lens Rotation — Live Case Clinic', trainer: 'Dr. Sofia Almeida', starts: daysAgo(-1), seats: 30, joined: 22, status: 'scheduled' },
        { id: 'lc2', title: 'Retinoscopy Speed Drills', trainer: 'Dr. Daniel Mwangi', starts: daysAgo(-4), seats: 40, joined: 31, status: 'scheduled' },
        { id: 'lc3', title: 'Lab Troubleshooting: Coating Defects', trainer: 'Peter Okoye', starts: daysAgo(6), seats: 25, joined: 25, status: 'completed' },
        { id: 'lc4', title: 'Practice Management Q&A', trainer: 'Nia Patel', starts: daysAgo(-9), seats: 50, joined: 12, status: 'scheduled' }
      ],
      courses: [
        { id: 'c1', title: 'Clinical Refraction Foundations', instructor: 'Dr. Daniel Mwangi', lessons: 6, learners: 428, status: 'published' },
        { id: 'c2', title: 'Contact Lens Fitting Essentials', instructor: 'Dr. Sofia Almeida', lessons: 4, learners: 312, status: 'published' },
        { id: 'c3', title: 'Progressive Lens Dispensing', instructor: 'Grace Adeyemi', lessons: 5, learners: 189, status: 'published' },
        { id: 'c4', title: 'Optical Lab Quality Control', instructor: 'Peter Okoye', lessons: 4, learners: 156, status: 'published' },
        { id: 'c5', title: 'Myopia Management in Practice', instructor: 'Amara Okafor', lessons: 5, learners: 241, status: 'draft' },
        { id: 'c6', title: 'Practice Management for Small Optical Shops', instructor: 'Nia Patel', lessons: 4, learners: 98, status: 'draft' }
      ],
      payments: [
        { id: 'p1', reference: 'OC-1041', member: 'Grace Adeyemi', amount: 1500, method: 'Card', date: daysAgo(1), status: 'paid' },
        { id: 'p2', reference: 'OC-1040', member: 'Nia Patel', amount: 7500, method: 'Bank transfer', date: daysAgo(2), status: 'paid' },
        { id: 'p3', reference: 'OC-1039', member: 'Peter Okoye', amount: 2200, method: 'Card', date: daysAgo(4), status: 'refunded' },
        { id: 'p4', reference: 'OC-1038', member: 'VisionCare Instruments', amount: 7500, method: 'Bank transfer', date: daysAgo(5), status: 'paid' },
        { id: 'p5', reference: 'OC-1037', member: 'Aisha Rahman', amount: 0, method: 'Free plan', date: daysAgo(6), status: 'paid' },
        { id: 'p6', reference: 'OC-1036', member: 'Marcus Bell', amount: 1900, method: 'Card', date: daysAgo(7), status: 'failed' },
        { id: 'p7', reference: 'OC-1035', member: 'Dr. Sofia Almeida', amount: 3200, method: 'Card', date: daysAgo(9), status: 'paid' },
        { id: 'p8', reference: 'OC-1034', member: 'Ravi Menon', amount: 1900, method: 'Card', date: daysAgo(11), status: 'paid' },
        { id: 'p9', reference: 'OC-1033', member: 'Lerato Dube', amount: 1800, method: 'Mobile money', date: daysAgo(12), status: 'paid' },
        { id: 'p10', reference: 'OC-1032', member: 'Chinelo Obi', amount: 1500, method: 'Card', date: daysAgo(14), status: 'pending' }
      ],
      subscriptions: [
        { id: 's1', member: 'Nia Patel', plan: 'Business', amount: 7500, status: 'active', renews: daysAgo(-18) },
        { id: 's2', member: 'VisionCare Instruments', plan: 'Business', amount: 7500, status: 'active', renews: daysAgo(-12) },
        { id: 's3', member: 'Grace Adeyemi', plan: 'Growth', amount: 1900, status: 'active', renews: daysAgo(-24) },
        { id: 's4', member: 'Marcus Bell', plan: 'Growth', amount: 1900, status: 'past due', renews: daysAgo(3) },
        { id: 's5', member: 'Dr. Daniel Mwangi', plan: 'Growth', amount: 1900, status: 'cancelled', renews: daysAgo(9) },
        { id: 's6', member: 'Aisha Rahman', plan: 'Free', amount: 0, status: 'active', renews: null }
      ],
      moderation: [
        { id: 'm1', author: 'Spammy Optics Deals', excerpt: 'Cheap imported lenses, 90% off, DM for payment details…', reason: 'Spam / scam', reports: 6, date: daysAgo(1) },
        { id: 'm2', author: 'Ahmed Al-Sayed', excerpt: 'Patient case with a full name and clinic record number included…', reason: 'Privacy risk', reports: 3, date: daysAgo(2) },
        { id: 'm3', author: 'Marcus Bell', excerpt: 'Unverified salary claims in a recruitment post…', reason: 'Misleading job post', reports: 2, date: daysAgo(3) },
        { id: 'm4', author: 'Fatima Bello', excerpt: 'Course promotion with unverified accreditation claims…', reason: 'Unverified claims', reports: 1, date: daysAgo(4) },
        { id: 'm5', author: 'Peter Okoye', excerpt: 'Off-topic equipment sale in a clinical discussion…', reason: 'Off topic', reports: 1, date: daysAgo(6) }
      ],
      reports: [
        { id: 'r1', target: 'Post by Spammy Optics Deals', reason: 'Spam', reporter: 'Grace Adeyemi', date: daysAgo(1), status: 'open' },
        { id: 'r2', target: 'Job: Optical Retail Manager', reason: 'Misleading salary', reporter: 'Lerato Dube', date: daysAgo(2), status: 'open' },
        { id: 'r3', target: 'Profile: Ahmed Al-Sayed', reason: 'Impersonation', reporter: 'Dr. Daniel Mwangi', date: daysAgo(3), status: 'open' },
        { id: 'r4', target: 'Comment by Peter Okoye', reason: 'Unprofessional language', reporter: 'Nia Patel', date: daysAgo(5), status: 'resolved' },
        { id: 'r5', target: 'Course: Myopia Management in Practice', reason: 'Unverified claims', reporter: 'Marcus Bell', date: daysAgo(7), status: 'dismissed' }
      ],
      activity: [
        { id: 'a1', actor: 'Admin', action: 'Approved organization', target: 'Lens & Frame Studio', date: daysAgo(0) },
        { id: 'a2', actor: 'Admin', action: 'Blocked member', target: 'Spammy Optics Deals', date: daysAgo(1) },
        { id: 'a3', actor: 'System', action: 'Job awaiting approval', target: 'Optical Retail Manager', date: daysAgo(2) },
        { id: 'a4', actor: 'Admin', action: 'Refunded payment', target: 'OC-1039', date: daysAgo(4) },
        { id: 'a5', actor: 'Admin', action: 'Published course', target: 'Optical Lab Quality Control', date: daysAgo(5) },
        { id: 'a6', actor: 'System', action: 'New report received', target: 'Profile: Ahmed Al-Sayed', date: daysAgo(3) },
        { id: 'a7', actor: 'Admin', action: 'Verified member', target: 'Dr. Sofia Almeida', date: daysAgo(8) },
        { id: 'a8', actor: 'Admin', action: 'Cancelled live class', target: 'Practice Management Q&A', date: daysAgo(10) }
      ],
      settings: {
        siteName: 'Optical Community',
        supportEmail: 'support@opticalcommunity.test',
        registrationOpen: true,
        jobApproval: true,
        courseApproval: false,
        maintenanceBanner: false,
        weeklyDigest: true,
        twoFactor: false
      },
      signups: [
        { month: 'Jan', value: 128 }, { month: 'Feb', value: 164 }, { month: 'Mar', value: 142 },
        { month: 'Apr', value: 208 }, { month: 'May', value: 246 }, { month: 'Jun', value: 231 },
        { month: 'Jul', value: 274 }, { month: 'Aug', value: 298 }, { month: 'Sep', value: 262 },
        { month: 'Oct', value: 321 }, { month: 'Nov', value: 348 }, { month: 'Dec', value: 205 }
      ],
      revenue: [
        { month: 'Jul', value: 24800 }, { month: 'Aug', value: 27600 }, { month: 'Sep', value: 25900 },
        { month: 'Oct', value: 31200 }, { month: 'Nov', value: 34600 }, { month: 'Dec', value: 18300 }
      ]
    };
  }

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------

  let data = load();
  let section = 'dashboard';
  let filters = {
    users: { search: '', role: '', status: '' },
    organizations: { search: '', status: '' },
    jobs: { search: '', status: '' },
    live: { search: '', status: '' },
    courses: { search: '', status: '' },
    payments: { search: '', status: '' },
    subscriptions: { search: '', plan: '', status: '' },
    moderation: { search: '', reason: '' },
    reports: { search: '', status: '' }
  };

  function load() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.users)) return parsed;
      }
    } catch {
      /* corrupted or unavailable storage: fall back to the seed */
    }
    return seed();
  }

  function save() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      toast('Changes could not be stored in this browser.');
    }
  }

  function today() {
    return new Date().toISOString().slice(0, 10);
  }

  function log(actor, action, target) {
    data.activity.unshift({
      id: `a-${Date.now()}`,
      actor,
      action,
      target,
      date: today()
    });
    if (data.activity.length > 60) data.activity.length = 60;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(
      /[&<>"']/g,
      (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]
    );
  }

  function initials(name) {
    return String(name || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0])
      .join('')
      .toUpperCase();
  }

  function money(amount) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0
    }).format(amount);
  }

  function niceDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
  }

  function badge(text, tone) {
    const map = { green: 'badge-green', amber: 'badge-amber', red: 'badge-red', blue: 'badge-blue', grey: 'badge-grey' };
    return `<span class="badge ${map[tone] || 'badge-grey'}">${esc(text)}</span>`;
  }

  function statusTone(status) {
    const normalised = String(status || '').toLowerCase();
    if (['active', 'approved', 'published', 'paid', 'completed', 'verified'].includes(normalised)) return 'green';
    if (['pending', 'scheduled', 'draft', 'past due', 'open'].includes(normalised)) return 'amber';
    if (['blocked', 'suspended', 'failed', 'cancelled', 'rejected'].includes(normalised)) return 'red';
    if (['closed', 'refunded', 'resolved', 'dismissed'].includes(normalised)) return 'grey';
    return 'blue';
  }

  function toast(message) {
    const stack = document.getElementById('adminToasts');
    const node = document.createElement('div');
    node.className = 'admin-toast';
    node.setAttribute('role', 'status');
    node.textContent = message;
    stack.appendChild(node);
    window.setTimeout(() => node.remove(), 4200);
  }

  function emptyState(title, text) {
    return `<div class="empty-state">
      <div class="empty-icon" aria-hidden="true">◇</div>
      <h3>${esc(title)}</h3>
      <p>${esc(text || '')}</p>
    </div>`;
  }

  // -------------------------------------------------------------------------
  // Charts (SVG with presentation attributes)
  // -------------------------------------------------------------------------

  function barChart(rows) {
    const width = 640;
    const height = 220;
    const pad = { top: 16, right: 8, bottom: 26, left: 8 };
    const max = Math.max(...rows.map((row) => row.value), 1);
    const slot = (width - pad.left - pad.right) / rows.length;
    const barWidth = Math.min(34, slot * 0.55);
    const plotHeight = height - pad.top - pad.bottom;

    const bars = rows
      .map((row, index) => {
        const barHeight = Math.max(2, (row.value / max) * plotHeight);
        const x = pad.left + slot * index + (slot - barWidth) / 2;
        const y = pad.top + plotHeight - barHeight;
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(
          1
        )}" rx="5" fill="#0f766e" opacity="${index === rows.length - 1 ? '0.55' : '1'}"></rect>
        <text x="${(x + barWidth / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle">${esc(row.month)}</text>`;
      })
      .join('');

    return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Monthly member sign-ups">
      <line x1="0" y1="${pad.top + plotHeight}" x2="${width}" y2="${pad.top + plotHeight}" stroke="#e2e8f0"></line>
      ${bars}
    </svg>`;
  }

  function areaChart(rows) {
    const width = 640;
    const height = 200;
    const pad = { top: 14, right: 10, bottom: 26, left: 10 };
    const max = Math.max(...rows.map((row) => row.value), 1);
    const min = Math.min(...rows.map((row) => row.value), 0);
    const plotHeight = height - pad.top - pad.bottom;
    const step = (width - pad.left - pad.right) / Math.max(1, rows.length - 1);
    const points = rows.map((row, index) => {
      const x = pad.left + step * index;
      const ratio = (row.value - min) / Math.max(1, max - min);
      const y = pad.top + plotHeight - ratio * plotHeight;
      return { x, y, row };
    });
    const line = points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
    const area = `${pad.left},${pad.top + plotHeight} ${line} ${width - pad.right},${pad.top + plotHeight}`;
    const dots = points
      .map((point) => `<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="3.5" fill="#0d9488"></circle>`)
      .join('');
    const labels = points
      .map((point) => `<text x="${point.x.toFixed(1)}" y="${height - 8}" text-anchor="middle">${esc(point.row.month)}</text>`)
      .join('');

    return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Monthly revenue">
      <polygon points="${area}" fill="#ccfbf1"></polygon>
      <polyline points="${line}" fill="none" stroke="#0f766e" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"></polyline>
      ${dots}
      ${labels}
    </svg>`;
  }

  // -------------------------------------------------------------------------
  // Modal
  // -------------------------------------------------------------------------

  function confirmModal({ title, message, confirmLabel, onConfirm, danger }) {
    const root = document.getElementById('adminModal');
    root.hidden = false;
    root.innerHTML = `<div class="admin-modal" role="dialog" aria-modal="true" aria-labelledby="adminModalTitle">
      <h3 id="adminModalTitle">${esc(title)}</h3>
      <p>${esc(message)}</p>
      <div class="admin-modal-actions">
        <button type="button" class="btn btn-secondary" data-modal-cancel>Cancel</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-modal-confirm>${esc(
          confirmLabel || 'Confirm'
        )}</button>
      </div>
    </div>`;
    root.querySelector('[data-modal-cancel]').addEventListener('click', closeModal);
    root.querySelector('[data-modal-confirm]').addEventListener('click', () => {
      closeModal();
      onConfirm();
    });
    root.querySelector('[data-modal-confirm]').focus();
  }

  function planModal(subscription) {
    const root = document.getElementById('adminModal');
    root.hidden = false;
    root.innerHTML = `<div class="admin-modal" role="dialog" aria-modal="true" aria-labelledby="planModalTitle">
      <h3 id="planModalTitle">Change plan</h3>
      <p>Choose a sample plan for ${esc(subscription.member)}. No billing changes are made.</p>
      <div class="row-actions row-actions-start">
        ${['Free', 'Growth', 'Business']
          .map(
            (plan) =>
              `<button type="button" class="btn ${
                plan === subscription.plan ? 'btn-primary' : 'btn-secondary'
              }" data-plan-choose="${plan}">${plan}</button>`
          )
          .join('')}
      </div>
      <div class="admin-modal-actions">
        <button type="button" class="btn btn-ghost" data-modal-cancel>Cancel</button>
      </div>
    </div>`;
    root.querySelector('[data-modal-cancel]').addEventListener('click', closeModal);
    root.querySelectorAll('[data-plan-choose]').forEach((button) => {
      button.addEventListener('click', () => {
        const plan = button.dataset.planChoose;
        const amounts = { Free: 0, Growth: 1900, Business: 7500 };
        subscription.plan = plan;
        subscription.amount = amounts[plan];
        log('Admin', 'Changed subscription plan', `${subscription.member} → ${plan}`);
        save();
        closeModal();
        render();
        toast(`Plan updated to ${plan}.`);
      });
    });
  }

  function closeModal() {
    const root = document.getElementById('adminModal');
    root.hidden = true;
    root.innerHTML = '';
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeModal();
      setNav(false);
    }
  });

  document.addEventListener('click', (event) => {
    const root = document.getElementById('adminModal');
    if (event.target === root) closeModal();
  });

  // -------------------------------------------------------------------------
  // Shared pieces
  // -------------------------------------------------------------------------

  function pageHead(title, subtitle, actions) {
    return `<div class="page-head">
      <div><h2>${esc(title)}</h2><p>${esc(subtitle)}</p></div>
      ${actions ? `<div class="page-head-actions">${actions}</div>` : ''}
    </div>`;
  }

  function table(headers, rows) {
    return `<div class="table-wrap"><table class="data">
      <thead><tr>${headers.map((header) => `<th scope="col">${esc(header)}</th>`).join('')}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  function memberCell(name, email) {
    return `<div class="cell-main">
      <span class="cell-avatar" aria-hidden="true">${esc(initials(name))}</span>
      <span><strong>${esc(name)}</strong><span class="cell-sub">${esc(email || '')}</span></span>
    </div>`;
  }

  // -------------------------------------------------------------------------
  // Sections
  // -------------------------------------------------------------------------

  const SECTIONS = {};

  SECTIONS.dashboard = function dashboard() {
    const activeMembers = data.users.filter((user) => user.status === 'active').length;
    const pendingMembers = data.users.filter((user) => user.status === 'pending').length;
    const openJobs = data.jobs.filter((job) => job.status === 'active').length;
    const learners = data.courses.reduce((total, course) => total + course.learners, 0);
    const mrr = data.subscriptions
      .filter((subscription) => subscription.status === 'active')
      .reduce((total, subscription) => total + subscription.amount, 0);
    const pendingApprovals =
      data.jobs.filter((job) => job.status === 'pending').length +
      data.organizations.filter((org) => org.status === 'pending').length +
      data.users.filter((user) => user.status === 'pending').length;

    return `${pageHead('Community overview', 'Sample metrics for the last 12 months of this demo dataset.')}
      <div class="kpi-grid">
        <article class="kpi-card"><h3>Active members</h3><span class="kpi-value">${activeMembers}</span>
          <span class="kpi-delta is-up">+12 this month</span></article>
        <article class="kpi-card"><h3>Open roles</h3><span class="kpi-value">${openJobs}</span>
          <span class="kpi-delta is-up">+3 this week</span></article>
        <article class="kpi-card"><h3>Course learners</h3><span class="kpi-value">${learners.toLocaleString()}</span>
          <span class="kpi-delta is-up">+184 this month</span></article>
        <article class="kpi-card"><h3>Monthly recurring</h3><span class="kpi-value">${money(mrr)}</span>
          <span class="kpi-delta is-flat">Sample subscription revenue</span></article>
      </div>

      <div class="panel-grid">
        <section class="panel">
          <div class="panel-head">
            <div><h3>Member sign-ups</h3><small>Sample counts by month</small></div>
            <div class="panel-head-actions">${badge('Demo data', 'amber')}</div>
          </div>
          ${barChart(data.signups)}
        </section>
        <section class="panel">
          <div class="panel-head">
            <div><h3>Recurring revenue</h3><small>Last six months, USD</small></div>
            <div class="panel-head-actions">${badge('Demo data', 'amber')}</div>
          </div>
          ${areaChart(data.revenue)}
          <div class="chart-legend"><span><i class="legend-swatch"></i>Subscription revenue</span></div>
        </section>
      </div>

      <div class="panel-grid">
        <section class="panel">
          <div class="panel-head">
            <div><h3>Needs attention</h3><small>${pendingApprovals} items awaiting a decision</small></div>
            <div class="panel-head-actions"><button type="button" class="btn btn-secondary btn-sm" data-goto="moderation">Moderation</button></div>
          </div>
          <ul class="timeline">
            <li><span class="timeline-icon" aria-hidden="true">J</span><div class="timeline-copy"><strong>${
              data.jobs.filter((job) => job.status === 'pending').length
            } job postings</strong> waiting for approval<small>Open the Jobs section to review them</small></div></li>
            <li><span class="timeline-icon" aria-hidden="true">O</span><div class="timeline-copy"><strong>${
              data.organizations.filter((org) => org.status === 'pending').length
            } organizations</strong> awaiting verification<small>Verify details before approving</small></div></li>
            <li><span class="timeline-icon" aria-hidden="true">M</span><div class="timeline-copy"><strong>${
              data.moderation.length
            } flagged posts</strong> in the moderation queue<small>Review for spam, privacy and accuracy</small></div></li>
            <li><span class="timeline-icon" aria-hidden="true">U</span><div class="timeline-copy"><strong>${pendingMembers} new members</strong> pending activation<small>Approve or ask for more detail</small></div></li>
          </ul>
        </section>
        <section class="panel">
          <div class="panel-head">
            <div><h3>Recent activity</h3><small>Audit trail (sample)</small></div>
            <div class="panel-head-actions"><button type="button" class="btn btn-ghost btn-sm" data-goto="activity">View all</button></div>
          </div>
          ${activityList(data.activity.slice(0, 6))}
        </section>
      </div>`;
  };

  function activityList(items) {
    if (!items.length) return emptyState('No activity yet', 'Administrative actions appear here.');
    return `<ul class="timeline">
      ${items
        .map(
          (item) => `<li>
            <span class="timeline-icon" aria-hidden="true">${esc(initials(item.actor))}</span>
            <div class="timeline-copy"><strong>${esc(item.action)}</strong> — ${esc(item.target)}
              <small>${esc(item.actor)} · ${esc(niceDate(item.date))}</small></div>
          </li>`
        )
        .join('')}
    </ul>`;
  }

  SECTIONS.users = function users() {
    const state = filters.users;
    const roles = [...new Set(data.users.map((user) => user.role))];
    let list = data.users.slice();
    if (state.search) {
      const term = state.search.toLowerCase();
      list = list.filter((user) => `${user.name} ${user.email}`.toLowerCase().includes(term));
    }
    if (state.role) list = list.filter((user) => user.role === state.role);
    if (state.status) list = list.filter((user) => user.status === state.status);

    const rows = list
      .map(
        (user) => `<tr>
          <td>${memberCell(user.name, user.email)}</td>
          <td>${esc(user.role)}</td>
          <td>${esc(niceDate(user.joined))}</td>
          <td>${badge(user.status, statusTone(user.status))} ${user.verified ? badge('verified', 'blue') : ''}</td>
          <td><div class="row-actions">
            ${
              user.verified
                ? `<button type="button" class="btn btn-ghost btn-sm" data-user-unverify="${user.id}">Unverify</button>`
                : `<button type="button" class="btn btn-secondary btn-sm" data-user-verify="${user.id}">Verify</button>`
            }
            ${
              user.status === 'blocked'
                ? `<button type="button" class="btn btn-secondary btn-sm" data-user-unblock="${user.id}">Unblock</button>`
                : `<button type="button" class="btn btn-danger btn-sm" data-user-block="${user.id}">Block</button>`
            }
            ${
              user.status === 'pending'
                ? `<button type="button" class="btn btn-primary btn-sm" data-user-approve="${user.id}">Approve</button>`
                : ''
            }
            <button type="button" class="btn btn-ghost btn-sm" data-user-reset="${user.id}">Reset password</button>
          </div></td>
        </tr>`
      )
      .join('');

    return `${pageHead(
      'Members',
      `${list.length} of ${data.users.length} sample accounts`,
      `<button type="button" class="btn btn-secondary btn-sm" data-export="users">Export sample CSV</button>`
    )}
      <form class="toolbar" data-filter="users">
        <input type="search" name="search" value="${esc(state.search)}" placeholder="Search name or email" aria-label="Search members">
        <select name="role" aria-label="Filter by role">
          <option value="">All roles</option>
          ${roles.map((role) => `<option value="${esc(role)}"${role === state.role ? ' selected' : ''}>${esc(role)}</option>`).join('')}
        </select>
        <select name="status" aria-label="Filter by status">
          <option value="">All statuses</option>
          ${['active', 'pending', 'blocked'].map((status) => `<option value="${status}"${status === state.status ? ' selected' : ''}>${status}</option>`).join('')}
        </select>
      </form>
      ${list.length ? table(['Member', 'Role', 'Joined', 'Status', 'Actions'], rows) : emptyState('No members match', 'Try a different search or filter.')}`;
  };

  SECTIONS.organizations = function organizations() {
    const state = filters.organizations;
    let list = data.organizations.slice();
    if (state.search) {
      const term = state.search.toLowerCase();
      list = list.filter((org) => `${org.name} ${org.type}`.toLowerCase().includes(term));
    }
    if (state.status) list = list.filter((org) => org.status === state.status);

    const rows = list
      .map(
        (org) => `<tr>
          <td>${memberCell(org.name, `${org.type} · ${org.members} members`)}</td>
          <td>${org.jobs} ${org.jobs === 1 ? 'role' : 'roles'}</td>
          <td>${badge(org.status, statusTone(org.status))} ${org.verified ? badge('verified', 'blue') : ''}</td>
          <td><div class="row-actions">
            ${
              org.status === 'pending'
                ? `<button type="button" class="btn btn-primary btn-sm" data-org-approve="${org.id}">Approve</button>`
                : ''
            }
            ${
              org.verified
                ? `<button type="button" class="btn btn-ghost btn-sm" data-org-unverify="${org.id}">Unverify</button>`
                : `<button type="button" class="btn btn-secondary btn-sm" data-org-verify="${org.id}">Verify</button>`
            }
            ${
              org.status === 'suspended'
                ? `<button type="button" class="btn btn-secondary btn-sm" data-org-restore="${org.id}">Restore</button>`
                : `<button type="button" class="btn btn-danger btn-sm" data-org-suspend="${org.id}">Suspend</button>`
            }
          </div></td>
        </tr>`
      )
      .join('');

    return `${pageHead('Organizations', `${list.length} of ${data.organizations.length} sample organizations`)}
      <form class="toolbar" data-filter="organizations">
        <input type="search" name="search" value="${esc(state.search)}" placeholder="Search name or type" aria-label="Search organizations">
        <select name="status" aria-label="Filter by status">
          <option value="">All statuses</option>
          ${['approved', 'pending', 'suspended'].map((status) => `<option value="${status}"${status === state.status ? ' selected' : ''}>${status}</option>`).join('')}
        </select>
      </form>
      ${list.length ? table(['Organization', 'Active roles', 'Status', 'Actions'], rows) : emptyState('No organizations match', 'Try a different search or status.')}`;
  };

  SECTIONS.jobs = function jobs() {
    const state = filters.jobs;
    let list = data.jobs.slice();
    if (state.search) {
      const term = state.search.toLowerCase();
      list = list.filter((job) => `${job.title} ${job.company}`.toLowerCase().includes(term));
    }
    if (state.status) list = list.filter((job) => job.status === state.status);

    const rows = list
      .map(
        (job) => `<tr>
          <td><strong>${esc(job.title)}</strong><span class="cell-sub">${esc(job.company)}</span></td>
          <td>${esc(job.category)}</td>
          <td>${esc(niceDate(job.posted))}</td>
          <td>${job.applicants}</td>
          <td>${badge(job.status, statusTone(job.status))}</td>
          <td><div class="row-actions">
            ${
              job.status === 'pending'
                ? `<button type="button" class="btn btn-primary btn-sm" data-job-approve="${job.id}">Approve</button>
                   <button type="button" class="btn btn-ghost btn-sm" data-job-reject="${job.id}">Reject</button>`
                : ''
            }
            ${
              job.status === 'active'
                ? `<button type="button" class="btn btn-secondary btn-sm" data-job-close="${job.id}">Close</button>`
                : ''
            }
            ${
              job.status === 'closed'
                ? `<button type="button" class="btn btn-secondary btn-sm" data-job-reopen="${job.id}">Reopen</button>`
                : ''
            }
            <button type="button" class="btn btn-danger btn-sm" data-job-delete="${job.id}">Remove</button>
          </div></td>
        </tr>`
      )
      .join('');

    return `${pageHead('Jobs', `${data.jobs.filter((job) => job.status === 'pending').length} awaiting approval`)}
      <form class="toolbar" data-filter="jobs">
        <input type="search" name="search" value="${esc(state.search)}" placeholder="Search role or company" aria-label="Search jobs">
        <select name="status" aria-label="Filter by status">
          <option value="">All statuses</option>
          ${['active', 'pending', 'closed'].map((status) => `<option value="${status}"${status === state.status ? ' selected' : ''}>${status}</option>`).join('')}
        </select>
      </form>
      ${list.length ? table(['Role', 'Category', 'Posted', 'Applicants', 'Status', 'Actions'], rows) : emptyState('No roles match', 'Try a different search or status.')}`;
  };

  SECTIONS.live = function live() {
    const state = filters.live;
    let list = data.liveClasses.slice();
    if (state.search) {
      const term = state.search.toLowerCase();
      list = list.filter((item) => `${item.title} ${item.trainer}`.toLowerCase().includes(term));
    }
    if (state.status) list = list.filter((item) => item.status === state.status);

    const rows = list
      .map(
        (item) => `<tr>
          <td><strong>${esc(item.title)}</strong><span class="cell-sub">${esc(item.trainer)}</span></td>
          <td>${esc(niceDate(item.starts))}</td>
          <td>${item.joined} / ${item.seats}</td>
          <td>${badge(item.status, statusTone(item.status))}</td>
          <td><div class="row-actions">
            ${
              item.status === 'scheduled'
                ? `<button type="button" class="btn btn-secondary btn-sm" data-live-start="${item.id}">Mark live</button>
                   <button type="button" class="btn btn-danger btn-sm" data-live-cancel="${item.id}">Cancel</button>`
                : item.status === 'live'
                  ? `<button type="button" class="btn btn-primary btn-sm" data-live-complete="${item.id}">Mark completed</button>`
                  : badge('recording available', 'grey')
            }
          </div></td>
        </tr>`
      )
      .join('');

    return `${pageHead('Live classes', 'Schedule, attendance and status (sample data)')}
      <form class="toolbar" data-filter="live">
        <input type="search" name="search" value="${esc(state.search)}" placeholder="Search class or trainer" aria-label="Search live classes">
        <select name="status" aria-label="Filter by status">
          <option value="">All statuses</option>
          ${['scheduled', 'live', 'completed', 'cancelled'].map((status) => `<option value="${status}"${status === state.status ? ' selected' : ''}>${status}</option>`).join('')}
        </select>
      </form>
      ${list.length ? table(['Class', 'Scheduled', 'Seats', 'Status', 'Actions'], rows) : emptyState('No classes match', 'Try a different search or status.')}`;
  };

  SECTIONS.courses = function courses() {
    const state = filters.courses;
    let list = data.courses.slice();
    if (state.search) {
      const term = state.search.toLowerCase();
      list = list.filter((course) => `${course.title} ${course.instructor}`.toLowerCase().includes(term));
    }
    if (state.status) list = list.filter((course) => course.status === state.status);

    const rows = list
      .map(
        (course) => `<tr>
          <td><strong>${esc(course.title)}</strong><span class="cell-sub">${esc(course.instructor)}</span></td>
          <td>${course.lessons}</td>
          <td>${course.learners.toLocaleString()}</td>
          <td>${badge(course.status, statusTone(course.status))}</td>
          <td><div class="row-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-course-toggle="${course.id}">
              ${course.status === 'published' ? 'Unpublish' : 'Publish'}
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-course-archive="${course.id}">Archive</button>
          </div></td>
        </tr>`
      )
      .join('');

    return `${pageHead('Courses', 'Catalogue review and publishing (sample data)')}
      <form class="toolbar" data-filter="courses">
        <input type="search" name="search" value="${esc(state.search)}" placeholder="Search course or instructor" aria-label="Search courses">
        <select name="status" aria-label="Filter by status">
          <option value="">All statuses</option>
          ${['published', 'draft'].map((status) => `<option value="${status}"${status === state.status ? ' selected' : ''}>${status}</option>`).join('')}
        </select>
      </form>
      ${list.length ? table(['Course', 'Lessons', 'Learners', 'Status', 'Actions'], rows) : emptyState('No courses match', 'Try a different search or status.')}`;
  };

  SECTIONS.payments = function payments() {
    const state = filters.payments;
    let list = data.payments.slice();
    if (state.search) {
      const term = state.search.toLowerCase();
      list = list.filter((payment) => `${payment.reference} ${payment.member}`.toLowerCase().includes(term));
    }
    if (state.status) list = list.filter((payment) => payment.status === state.status);

    const collected = data.payments
      .filter((payment) => payment.status === 'paid')
      .reduce((total, payment) => total + payment.amount, 0);
    const refunded = data.payments
      .filter((payment) => payment.status === 'refunded')
      .reduce((total, payment) => total + payment.amount, 0);

    const rows = list
      .map(
        (payment) => `<tr>
          <td><strong>${esc(payment.reference)}</strong><span class="cell-sub">${esc(payment.method)}</span></td>
          <td>${esc(payment.member)}</td>
          <td>${money(payment.amount)}</td>
          <td>${esc(niceDate(payment.date))}</td>
          <td>${badge(payment.status, statusTone(payment.status))}</td>
          <td><div class="row-actions">
            ${
              payment.status === 'paid' && payment.amount > 0
                ? `<button type="button" class="btn btn-secondary btn-sm" data-payment-refund="${payment.id}">Refund</button>`
                : ''
            }
            ${
              payment.status === 'failed' || payment.status === 'pending'
                ? `<button type="button" class="btn btn-secondary btn-sm" data-payment-retry="${payment.id}">Mark paid</button>`
                : ''
            }
          </div></td>
        </tr>`
      )
      .join('');

    return `${pageHead('Payments', 'Sample transactions. No payment provider is connected.')}
      <div class="kpi-grid">
        <article class="kpi-card"><h3>Collected</h3><span class="kpi-value">${money(collected)}</span><span class="kpi-delta is-flat">Sample total</span></article>
        <article class="kpi-card"><h3>Refunded</h3><span class="kpi-value">${money(refunded)}</span><span class="kpi-delta is-flat">Sample total</span></article>
        <article class="kpi-card"><h3>Transactions</h3><span class="kpi-value">${data.payments.length}</span><span class="kpi-delta is-flat">Sample rows</span></article>
      </div>
      <form class="toolbar" data-filter="payments">
        <input type="search" name="search" value="${esc(state.search)}" placeholder="Search reference or member" aria-label="Search payments">
        <select name="status" aria-label="Filter by status">
          <option value="">All statuses</option>
          ${['paid', 'pending', 'failed', 'refunded'].map((status) => `<option value="${status}"${status === state.status ? ' selected' : ''}>${status}</option>`).join('')}
        </select>
      </form>
      ${list.length ? table(['Reference', 'Member', 'Amount', 'Date', 'Status', 'Actions'], rows) : emptyState('No payments match', 'Try a different search or status.')}`;
  };

  SECTIONS.subscriptions = function subscriptions() {
    const state = filters.subscriptions;
    let list = data.subscriptions.slice();
    if (state.search) {
      const term = state.search.toLowerCase();
      list = list.filter((subscription) => subscription.member.toLowerCase().includes(term));
    }
    if (state.plan) list = list.filter((subscription) => subscription.plan === state.plan);
    if (state.status) list = list.filter((subscription) => subscription.status === state.status);

    const mrr = data.subscriptions
      .filter((subscription) => subscription.status === 'active')
      .reduce((total, subscription) => total + subscription.amount, 0);
    const rows = list
      .map(
        (subscription) => `<tr>
          <td>${memberCell(subscription.member, '')}</td>
          <td>${badge(subscription.plan, subscription.plan === 'Business' ? 'blue' : subscription.plan === 'Growth' ? 'green' : 'grey')}</td>
          <td>${money(subscription.amount)}</td>
          <td>${subscription.renews ? esc(niceDate(subscription.renews)) : '—'}</td>
          <td>${badge(subscription.status, statusTone(subscription.status))}</td>
          <td><div class="row-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-sub-plan="${subscription.id}">Change plan</button>
            ${
              subscription.status === 'cancelled'
                ? ''
                : `<button type="button" class="btn btn-danger btn-sm" data-sub-cancel="${subscription.id}">Cancel</button>`
            }
          </div></td>
        </tr>`
      )
      .join('');

    return `${pageHead('Subscriptions', `${money(mrr)} sample monthly recurring revenue`)}
      <form class="toolbar" data-filter="subscriptions">
        <input type="search" name="search" value="${esc(state.search)}" placeholder="Search member" aria-label="Search subscriptions">
        <select name="plan" aria-label="Filter by plan">
          <option value="">All plans</option>
          ${['Free', 'Growth', 'Business'].map((plan) => `<option value="${plan}"${plan === state.plan ? ' selected' : ''}>${plan}</option>`).join('')}
        </select>
        <select name="status" aria-label="Filter by status">
          <option value="">All statuses</option>
          ${['active', 'past due', 'cancelled'].map((status) => `<option value="${status}"${status === state.status ? ' selected' : ''}>${status}</option>`).join('')}
        </select>
      </form>
      ${list.length ? table(['Member', 'Plan', 'Monthly', 'Renews', 'Status', 'Actions'], rows) : emptyState('No subscriptions match', 'Try a different search or filter.')}`;
  };

  SECTIONS.moderation = function moderation() {
    const state = filters.moderation;
    const reasons = [...new Set(data.moderation.map((item) => item.reason))];
    let list = data.moderation.slice();
    if (state.search) {
      const term = state.search.toLowerCase();
      list = list.filter((item) => `${item.author} ${item.excerpt} ${item.reason}`.toLowerCase().includes(term));
    }
    if (state.reason) list = list.filter((item) => item.reason === state.reason);

    const rows = list
      .map(
        (item) => `<tr>
          <td><strong>${esc(item.author)}</strong><span class="cell-sub">${esc(item.excerpt)}</span></td>
          <td>${esc(item.reason)}</td>
          <td>${item.reports}</td>
          <td>${esc(niceDate(item.date))}</td>
          <td><div class="row-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-mod-approve="${item.id}">Keep</button>
            <button type="button" class="btn btn-danger btn-sm" data-mod-remove="${item.id}">Remove</button>
          </div></td>
        </tr>`
      )
      .join('');

    return `${pageHead('Moderation queue', `${list.length} of ${data.moderation.length} flagged posts awaiting review`)}
      <form class="toolbar" data-filter="moderation">
        <input type="search" name="search" value="${esc(state.search)}" placeholder="Search author, content or reason" aria-label="Search moderation queue">
        <select name="reason" aria-label="Filter by reason">
          <option value="">All reasons</option>
          ${reasons.map((reason) => `<option value="${esc(reason)}"${reason === state.reason ? ' selected' : ''}>${esc(reason)}</option>`).join('')}
        </select>
      </form>
      ${list.length ? table(['Flagged content', 'Reason', 'Reports', 'Flagged', 'Decision'], rows) : emptyState('No flagged posts match', 'Try a different search or reason.')}`;
  };

  SECTIONS.reports = function reports() {
    const state = filters.reports;
    let list = data.reports.slice();
    if (state.search) {
      const term = state.search.toLowerCase();
      list = list.filter((report) => `${report.target} ${report.reason} ${report.reporter}`.toLowerCase().includes(term));
    }
    if (state.status) list = list.filter((report) => report.status === state.status);

    const rows = list
      .map(
        (report) => `<tr>
          <td><strong>${esc(report.target)}</strong><span class="cell-sub">Reported by ${esc(report.reporter)}</span></td>
          <td>${esc(report.reason)}</td>
          <td>${esc(niceDate(report.date))}</td>
          <td>${badge(report.status, statusTone(report.status))}</td>
          <td><div class="row-actions">
            ${
              report.status === 'open'
                ? `<button type="button" class="btn btn-secondary btn-sm" data-report-resolve="${report.id}">Resolve</button>
                   <button type="button" class="btn btn-ghost btn-sm" data-report-dismiss="${report.id}">Dismiss</button>`
                : badge('handled', 'grey')
            }
          </div></td>
        </tr>`
      )
      .join('');

    return `${pageHead('Reports', `${data.reports.filter((report) => report.status === 'open').length} open reports`)}
      <form class="toolbar" data-filter="reports">
        <input type="search" name="search" value="${esc(state.search)}" placeholder="Search item, reason or reporter" aria-label="Search reports">
        <select name="status" aria-label="Filter by status">
          <option value="">All statuses</option>
          ${['open', 'resolved', 'dismissed'].map((status) => `<option value="${status}"${status === state.status ? ' selected' : ''}>${status}</option>`).join('')}
        </select>
      </form>
      ${list.length ? table(['Reported item', 'Reason', 'Received', 'Status', 'Actions'], rows) : emptyState('No reports match', 'Try a different search or status.')}`;
  };

  SECTIONS.activity = function activity() {
    return `${pageHead('Activity log', 'Every administrator action in this demo is recorded locally.')}
      <section class="panel">
        <div class="panel-head">
          <div><h3>Audit trail</h3><small>${data.activity.length} entries · newest first</small></div>
          <div class="panel-head-actions"><button type="button" class="btn btn-ghost btn-sm" data-clear-activity>Clear demo log</button></div>
        </div>
        ${activityList(data.activity)}
      </section>`;
  };

  SECTIONS.settings = function settings() {
    const s = data.settings;
    function row(key, title, text) {
      return `<div class="switch-row">
        <div><strong>${esc(title)}</strong><small>${esc(text)}</small></div>
        <label class="switch">
          <input type="checkbox" data-setting-toggle="${key}"${s[key] ? ' checked' : ''} aria-label="${esc(title)}">
          <span aria-hidden="true"></span>
        </label>
      </div>`;
    }

    return `${pageHead('Settings', 'Demo preferences saved in this browser only.')}
      <section class="panel">
        <div class="panel-head"><div><h3>Community</h3><small>Public identity and contact details</small></div></div>
        <form data-settings-form>
          <label class="field"><span>Community name</span>
            <input type="text" name="siteName" value="${esc(s.siteName)}" maxlength="80">
          </label>
          <label class="field"><span>Support email</span>
            <input type="email" name="supportEmail" value="${esc(s.supportEmail)}" maxlength="120">
          </label>
          <div class="settings-grid">
            ${row('registrationOpen', 'Open registration', 'Allow new members to create an account.')}
            ${row('jobApproval', 'Require job approval', 'New job postings wait for an administrator before going live.')}
            ${row('courseApproval', 'Require course approval', 'Draft courses must be approved before publishing.')}
            ${row('maintenanceBanner', 'Maintenance banner', 'Show a maintenance notice across the community.')}
            ${row('weeklyDigest', 'Weekly digest email', 'Send a weekly summary to organization owners.')}
            ${row('twoFactor', 'Require 2FA for admins', 'Ask administrators for a second factor at sign in.')}
          </div>
          <p class="settings-notice">This panel is a standalone demo. These switches are stored in your browser's localStorage and do not change the real application, its database or its configuration.</p>
          <div class="row-actions section-gap">
            <button type="button" class="btn btn-ghost" data-settings-reset>Reset sample data</button>
            <button type="submit" class="btn btn-primary">Save demo settings</button>
          </div>
        </form>
      </section>`;
  };

  // -------------------------------------------------------------------------
  // Section metadata
  // -------------------------------------------------------------------------

  const META = {
    dashboard: ['Dashboard', 'Community overview'],
    users: ['Members', 'Accounts, verification and access'],
    organizations: ['Organizations', 'Company and practice profiles'],
    jobs: ['Jobs', 'Posting approval and lifecycle'],
    live: ['Live classes', 'Schedule and attendance'],
    courses: ['Courses', 'Catalogue and publishing'],
    payments: ['Payments', 'Transactions and refunds'],
    subscriptions: ['Subscriptions', 'Plans and recurring revenue'],
    moderation: ['Moderation', 'Flagged content review'],
    reports: ['Reports', 'Member reports and outcomes'],
    activity: ['Activity log', 'Administrator audit trail'],
    settings: ['Settings', 'Demo preferences']
  };

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  function updateCounts() {
    const counts = {
      users: data.users.length,
      organizations: data.organizations.length,
      jobs: data.jobs.filter((job) => job.status === 'pending').length,
      moderation: data.moderation.length
    };
    Object.entries(counts).forEach(([key, value]) => {
      const node = document.querySelector(`[data-count="${key}"]`);
      if (!node) return;
      node.textContent = String(value);
      node.hidden = value === 0;
    });
  }

  function setNav(open) {
    const shell = document.getElementById('adminShell');
    const menu = document.querySelector('[data-admin-menu]');
    shell.classList.toggle('nav-open', open);
    if (menu) menu.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('nav-locked', open);
  }

  function render() {
    const main = document.getElementById('adminMain');
    const meta = META[section] || META.dashboard;
    document.getElementById('adminSectionTitle').textContent = meta[0];
    document.getElementById('adminSectionSub').textContent = meta[1];
    document.querySelectorAll('.admin-nav-item').forEach((item) => {
      const active = item.dataset.section === section;
      item.classList.toggle('is-active', active);
      if (active) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    main.innerHTML = (SECTIONS[section] || SECTIONS.dashboard)();
    updateCounts();
    bindSection();
    if (window.innerWidth <= 960) setNav(false);
  }

  function go(next) {
    if (!SECTIONS[next]) return;
    section = next;
    if (window.location.hash !== `#${next}`) window.location.hash = next;
    render();
    document.getElementById('adminMain').scrollIntoView({ block: 'start' });
  }

  // -------------------------------------------------------------------------
  // Section events
  // -------------------------------------------------------------------------

  function findUser(id) {
    return data.users.find((user) => user.id === id);
  }

  function bindSection() {
    const main = document.getElementById('adminMain');

    main.querySelectorAll('[data-goto]').forEach((button) => {
      button.addEventListener('click', () => go(button.dataset.goto));
    });

    // Filters
    main.querySelectorAll('form[data-filter]').forEach((form) => {
      const key = form.dataset.filter;
      const apply = () => {
        const values = {};
        form.querySelectorAll('input, select').forEach((field) => {
          if (!field.name) return;
          values[field.name] = field.tagName === 'SELECT' ? field.value : field.value.trim();
        });
        filters[key] = Object.assign({ search: '', role: '', status: '', plan: '', reason: '' }, values);
        render();
        const next = document.querySelector(`form[data-filter="${key}"] [name="search"]`);
        if (next) {
          next.focus();
          const length = next.value.length;
          next.setSelectionRange(length, length);
        }
      };
      form.addEventListener('submit', (event) => event.preventDefault());
      form.querySelectorAll('input, select').forEach((field) => {
        field.addEventListener(field.tagName === 'SELECT' ? 'change' : 'input', apply);
      });
    });

    // Users
    main.querySelectorAll('[data-user-verify]').forEach((button) =>
      button.addEventListener('click', () => {
        const user = findUser(button.dataset.userVerify);
        if (!user) return;
        user.verified = true;
        log('Admin', 'Verified member', user.name);
        save();
        render();
        toast(`${user.name} marked as verified.`);
      })
    );
    main.querySelectorAll('[data-user-unverify]').forEach((button) =>
      button.addEventListener('click', () => {
        const user = findUser(button.dataset.userUnverify);
        if (!user) return;
        user.verified = false;
        log('Admin', 'Removed verification', user.name);
        save();
        render();
        toast(`Verification removed for ${user.name}.`);
      })
    );
    main.querySelectorAll('[data-user-approve]').forEach((button) =>
      button.addEventListener('click', () => {
        const user = findUser(button.dataset.userApprove);
        if (!user) return;
        user.status = 'active';
        log('Admin', 'Approved member', user.name);
        save();
        render();
        toast(`${user.name} activated.`);
      })
    );
    main.querySelectorAll('[data-user-block]').forEach((button) =>
      button.addEventListener('click', () => {
        const user = findUser(button.dataset.userBlock);
        if (!user) return;
        confirmModal({
          title: 'Block this member?',
          message: `${user.name} will lose access in this demo dataset. You can unblock them at any time.`,
          confirmLabel: 'Block member',
          danger: true,
          onConfirm: () => {
            user.status = 'blocked';
            log('Admin', 'Blocked member', user.name);
            save();
            render();
            toast(`${user.name} blocked.`);
          }
        });
      })
    );
    main.querySelectorAll('[data-user-unblock]').forEach((button) =>
      button.addEventListener('click', () => {
        const user = findUser(button.dataset.userUnblock);
        if (!user) return;
        user.status = 'active';
        log('Admin', 'Unblocked member', user.name);
        save();
        render();
        toast(`${user.name} unblocked.`);
      })
    );
    main.querySelectorAll('[data-user-reset]').forEach((button) =>
      button.addEventListener('click', () => {
        const user = findUser(button.dataset.userReset);
        if (!user) return;
        confirmModal({
          title: 'Send a password reset?',
          message: `A reset link would be sent to ${user.email}. This demo records the action but sends no email.`,
          confirmLabel: 'Record reset',
          onConfirm: () => {
            log('Admin', 'Requested password reset', user.name);
            save();
            render();
            toast('Reset recorded in the demo activity log.');
          }
        });
      })
    );

    // Organizations
    main.querySelectorAll('[data-org-approve]').forEach((button) =>
      button.addEventListener('click', () => {
        const org = data.organizations.find((item) => item.id === button.dataset.orgApprove);
        if (!org) return;
        org.status = 'approved';
        log('Admin', 'Approved organization', org.name);
        save();
        render();
        toast(`${org.name} approved.`);
      })
    );
    main.querySelectorAll('[data-org-verify]').forEach((button) =>
      button.addEventListener('click', () => {
        const org = data.organizations.find((item) => item.id === button.dataset.orgVerify);
        if (!org) return;
        org.verified = true;
        log('Admin', 'Verified organization', org.name);
        save();
        render();
        toast(`${org.name} verified.`);
      })
    );
    main.querySelectorAll('[data-org-unverify]').forEach((button) =>
      button.addEventListener('click', () => {
        const org = data.organizations.find((item) => item.id === button.dataset.orgUnverify);
        if (!org) return;
        org.verified = false;
        log('Admin', 'Removed organization verification', org.name);
        save();
        render();
        toast(`Verification removed for ${org.name}.`);
      })
    );
    main.querySelectorAll('[data-org-suspend]').forEach((button) =>
      button.addEventListener('click', () => {
        const org = data.organizations.find((item) => item.id === button.dataset.orgSuspend);
        if (!org) return;
        confirmModal({
          title: 'Suspend this organization?',
          message: `${org.name} will be hidden from the demo directory until restored.`,
          confirmLabel: 'Suspend',
          danger: true,
          onConfirm: () => {
            org.status = 'suspended';
            log('Admin', 'Suspended organization', org.name);
            save();
            render();
            toast(`${org.name} suspended.`);
          }
        });
      })
    );
    main.querySelectorAll('[data-org-restore]').forEach((button) =>
      button.addEventListener('click', () => {
        const org = data.organizations.find((item) => item.id === button.dataset.orgRestore);
        if (!org) return;
        org.status = 'approved';
        log('Admin', 'Restored organization', org.name);
        save();
        render();
        toast(`${org.name} restored.`);
      })
    );

    // Jobs
    main.querySelectorAll('[data-job-approve]').forEach((button) =>
      button.addEventListener('click', () => {
        const job = data.jobs.find((item) => item.id === button.dataset.jobApprove);
        if (!job) return;
        job.status = 'active';
        log('Admin', 'Approved job posting', job.title);
        save();
        render();
        toast('Job posting approved.');
      })
    );
    main.querySelectorAll('[data-job-reject]').forEach((button) =>
      button.addEventListener('click', () => {
        const job = data.jobs.find((item) => item.id === button.dataset.jobReject);
        if (!job) return;
        confirmModal({
          title: 'Reject this posting?',
          message: `${job.title} will not be published. The employer would be notified in the real application.`,
          confirmLabel: 'Reject posting',
          danger: true,
          onConfirm: () => {
            data.jobs = data.jobs.filter((item) => item.id !== job.id);
            log('Admin', 'Rejected job posting', job.title);
            save();
            render();
            toast('Job posting rejected.');
          }
        });
      })
    );
    main.querySelectorAll('[data-job-close]').forEach((button) =>
      button.addEventListener('click', () => {
        const job = data.jobs.find((item) => item.id === button.dataset.jobClose);
        if (!job) return;
        job.status = 'closed';
        log('Admin', 'Closed job posting', job.title);
        save();
        render();
        toast('Job posting closed.');
      })
    );
    main.querySelectorAll('[data-job-reopen]').forEach((button) =>
      button.addEventListener('click', () => {
        const job = data.jobs.find((item) => item.id === button.dataset.jobReopen);
        if (!job) return;
        job.status = 'active';
        log('Admin', 'Reopened job posting', job.title);
        save();
        render();
        toast('Job posting reopened.');
      })
    );
    main.querySelectorAll('[data-job-delete]').forEach((button) =>
      button.addEventListener('click', () => {
        const job = data.jobs.find((item) => item.id === button.dataset.jobDelete);
        if (!job) return;
        confirmModal({
          title: 'Remove this posting?',
          message: `${job.title} will be deleted from the demo dataset.`,
          confirmLabel: 'Remove',
          danger: true,
          onConfirm: () => {
            data.jobs = data.jobs.filter((item) => item.id !== job.id);
            log('Admin', 'Removed job posting', job.title);
            save();
            render();
            toast('Job posting removed.');
          }
        });
      })
    );

    // Live classes
    main.querySelectorAll('[data-live-start]').forEach((button) =>
      button.addEventListener('click', () => {
        const item = data.liveClasses.find((entry) => entry.id === button.dataset.liveStart);
        if (!item) return;
        item.status = 'live';
        log('Admin', 'Started live class', item.title);
        save();
        render();
        toast('Class marked as live.');
      })
    );
    main.querySelectorAll('[data-live-complete]').forEach((button) =>
      button.addEventListener('click', () => {
        const item = data.liveClasses.find((entry) => entry.id === button.dataset.liveComplete);
        if (!item) return;
        item.status = 'completed';
        log('Admin', 'Completed live class', item.title);
        save();
        render();
        toast('Class marked as completed.');
      })
    );
    main.querySelectorAll('[data-live-cancel]').forEach((button) =>
      button.addEventListener('click', () => {
        const item = data.liveClasses.find((entry) => entry.id === button.dataset.liveCancel);
        if (!item) return;
        confirmModal({
          title: 'Cancel this class?',
          message: `${item.title} would be cancelled and attendees notified in the real application.`,
          confirmLabel: 'Cancel class',
          danger: true,
          onConfirm: () => {
            item.status = 'cancelled';
            log('Admin', 'Cancelled live class', item.title);
            save();
            render();
            toast('Live class cancelled.');
          }
        });
      })
    );

    // Courses
    main.querySelectorAll('[data-course-toggle]').forEach((button) =>
      button.addEventListener('click', () => {
        const course = data.courses.find((item) => item.id === button.dataset.courseToggle);
        if (!course) return;
        course.status = course.status === 'published' ? 'draft' : 'published';
        log('Admin', course.status === 'published' ? 'Published course' : 'Unpublished course', course.title);
        save();
        render();
        toast(course.status === 'published' ? 'Course published.' : 'Course moved back to draft.');
      })
    );
    main.querySelectorAll('[data-course-archive]').forEach((button) =>
      button.addEventListener('click', () => {
        const course = data.courses.find((item) => item.id === button.dataset.courseArchive);
        if (!course) return;
        confirmModal({
          title: 'Archive this course?',
          message: `${course.title} will be archived in the demo catalogue.`,
          confirmLabel: 'Archive',
          danger: true,
          onConfirm: () => {
            data.courses = data.courses.filter((item) => item.id !== course.id);
            log('Admin', 'Archived course', course.title);
            save();
            render();
            toast('Course archived.');
          }
        });
      })
    );

    // Payments
    main.querySelectorAll('[data-payment-refund]').forEach((button) =>
      button.addEventListener('click', () => {
        const payment = data.payments.find((item) => item.id === button.dataset.paymentRefund);
        if (!payment) return;
        confirmModal({
          title: 'Refund this payment?',
          message: `${money(payment.amount)} would be refunded to ${payment.member}. No money moves in this demo.`,
          confirmLabel: 'Refund',
          danger: true,
          onConfirm: () => {
            payment.status = 'refunded';
            log('Admin', 'Refunded payment', payment.reference);
            save();
            render();
            toast('Refund recorded.');
          }
        });
      })
    );
    main.querySelectorAll('[data-payment-retry]').forEach((button) =>
      button.addEventListener('click', () => {
        const payment = data.payments.find((item) => item.id === button.dataset.paymentRetry);
        if (!payment) return;
        payment.status = 'paid';
        log('Admin', 'Marked payment as paid', payment.reference);
        save();
        render();
        toast('Payment marked as paid.');
      })
    );

    // Subscriptions
    main.querySelectorAll('[data-sub-plan]').forEach((button) =>
      button.addEventListener('click', () => {
        const subscription = data.subscriptions.find((item) => item.id === button.dataset.subPlan);
        if (!subscription) return;
        planModal(subscription);
      })
    );
    main.querySelectorAll('[data-sub-cancel]').forEach((button) =>
      button.addEventListener('click', () => {
        const subscription = data.subscriptions.find((item) => item.id === button.dataset.subCancel);
        if (!subscription) return;
        confirmModal({
          title: 'Cancel this subscription?',
          message: `${subscription.member} will move to the Free plan at the end of the demo period.`,
          confirmLabel: 'Cancel plan',
          danger: true,
          onConfirm: () => {
            subscription.status = 'cancelled';
            log('Admin', 'Cancelled subscription', subscription.member);
            save();
            render();
            toast('Subscription cancelled.');
          }
        });
      })
    );

    // Moderation
    main.querySelectorAll('[data-mod-approve]').forEach((button) =>
      button.addEventListener('click', () => {
        const item = data.moderation.find((entry) => entry.id === button.dataset.modApprove);
        if (!item) return;
        data.moderation = data.moderation.filter((entry) => entry.id !== item.id);
        log('Admin', 'Kept flagged post', `${item.author} · ${item.reason}`);
        save();
        render();
        toast('Post kept and removed from the queue.');
      })
    );
    main.querySelectorAll('[data-mod-remove]').forEach((button) =>
      button.addEventListener('click', () => {
        const item = data.moderation.find((entry) => entry.id === button.dataset.modRemove);
        if (!item) return;
        confirmModal({
          title: 'Remove this post?',
          message: `${item.author}'s post would be removed for "${item.reason}". The author would be notified in the real application.`,
          confirmLabel: 'Remove post',
          danger: true,
          onConfirm: () => {
            data.moderation = data.moderation.filter((entry) => entry.id !== item.id);
            log('Admin', 'Removed flagged post', `${item.author} · ${item.reason}`);
            save();
            render();
            toast('Post removed from the demo queue.');
          }
        });
      })
    );

    // Reports
    main.querySelectorAll('[data-report-resolve]').forEach((button) =>
      button.addEventListener('click', () => {
        const report = data.reports.find((item) => item.id === button.dataset.reportResolve);
        if (!report) return;
        report.status = 'resolved';
        log('Admin', 'Resolved report', report.target);
        save();
        render();
        toast('Report resolved.');
      })
    );
    main.querySelectorAll('[data-report-dismiss]').forEach((button) =>
      button.addEventListener('click', () => {
        const report = data.reports.find((item) => item.id === button.dataset.reportDismiss);
        if (!report) return;
        report.status = 'dismissed';
        log('Admin', 'Dismissed report', report.target);
        save();
        render();
        toast('Report dismissed.');
      })
    );

    // Activity
    const clear = main.querySelector('[data-clear-activity]');
    if (clear) {
      clear.addEventListener('click', () =>
        confirmModal({
          title: 'Clear the demo log?',
          message: 'This removes every entry from the sample audit trail in this browser.',
          confirmLabel: 'Clear log',
          danger: true,
          onConfirm: () => {
            data.activity = [];
            save();
            render();
            toast('Demo activity log cleared.');
          }
        })
      );
    }

    // Settings
    const form = main.querySelector('[data-settings-form]');
    if (form) {
      form.querySelectorAll('[data-setting-toggle]').forEach((toggle) => {
        toggle.addEventListener('change', () => {
          data.settings[toggle.dataset.settingToggle] = toggle.checked;
          save();
        });
      });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        data.settings.siteName = form.siteName.value.trim() || 'Optical Community';
        data.settings.supportEmail = form.supportEmail.value.trim();
        log('Admin', 'Updated demo settings', data.settings.siteName);
        save();
        render();
        toast('Demo settings saved in this browser.');
      });
      const reset = form.querySelector('[data-settings-reset]');
      reset.addEventListener('click', () =>
        confirmModal({
          title: 'Reset all sample data?',
          message: 'Every change you made in this panel will be discarded and the original sample dataset restored.',
          confirmLabel: 'Reset data',
          danger: true,
          onConfirm: () => {
            data = seed();
            save();
            render();
            toast('Sample data restored.');
          }
        })
      );
    }

    const exportButton = main.querySelector('[data-export]');
    if (exportButton) {
      exportButton.addEventListener('click', () => {
        const rows = [['Name', 'Email', 'Role', 'Status', 'Verified']];
        data.users.forEach((user) => rows.push([user.name, user.email, user.role, user.status, String(user.verified)]));
        const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'optical-community-demo-members.csv';
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        toast('Sample CSV downloaded.');
      });
    }
  }

  // -------------------------------------------------------------------------
  // Shell behaviour
  // -------------------------------------------------------------------------

  function showApp() {
    document.getElementById('loginView').hidden = true;
    document.getElementById('adminShell').hidden = false;
    const hash = window.location.hash.replace('#', '');
    section = SECTIONS[hash] ? hash : 'dashboard';
    render();
    window.scrollTo(0, 0);
  }

  function showLogin() {
    document.getElementById('adminShell').hidden = true;
    document.getElementById('loginView').hidden = false;
    document.getElementById('loginForm').reset();
    document.getElementById('loginError').hidden = true;
    setNav(false);
  }

  function init() {
    const loginForm = document.getElementById('loginForm');
    const error = document.getElementById('loginError');

    loginForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const email = loginForm.email.value.trim();
      const password = loginForm.password.value;
      if (!email || !password) {
        error.hidden = false;
        error.textContent = 'Enter the demo email and password to continue.';
        return;
      }
      error.hidden = true;
      try {
        window.localStorage.setItem(SESSION_KEY, '1');
      } catch {
        /* the session still works for this page load */
      }
      showApp();
    });

    document.querySelectorAll('.admin-nav-item').forEach((item) => {
      item.addEventListener('click', () => go(item.dataset.section));
    });

    const menuButton = document.querySelector('[data-admin-menu]');
    menuButton.addEventListener('click', () => {
      setNav(!document.getElementById('adminShell').classList.contains('nav-open'));
    });

    const scrim = document.querySelector('[data-admin-scrim]');
    if (scrim) scrim.addEventListener('click', () => setNav(false));

    window.addEventListener('resize', () => {
      if (window.innerWidth > 960) setNav(false);
    });

    const wideViewport = window.matchMedia('(min-width: 961px)');
    if (wideViewport.addEventListener) {
      wideViewport.addEventListener('change', (event) => {
        if (event.matches) setNav(false);
      });
    }

    document.querySelectorAll('[data-admin-logout]').forEach((button) => {
      button.addEventListener('click', () => {
        try {
          window.localStorage.removeItem(SESSION_KEY);
        } catch {
          /* ignore */
        }
        window.location.hash = '';
        showLogin();
      });
    });

    window.addEventListener('hashchange', () => {
      const next = window.location.hash.replace('#', '');
      if (SECTIONS[next] && next !== section) {
        section = next;
        render();
      }
    });

    let signedIn = false;
    try {
      signedIn = window.localStorage.getItem(SESSION_KEY) === '1';
    } catch {
      signedIn = false;
    }

    if (signedIn) showApp();
    else showLogin();
  }

  if (document.readyState === 'complete') init();
  else document.addEventListener('DOMContentLoaded', init, { once: true });
})();
