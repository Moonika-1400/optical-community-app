'use strict';

/* Optical Community — Demo Mode data layer.
 *
 * Loaded only by /demo.html. It replaces the network client with an in-memory
 * sample backend so the whole interface can be explored without a session and
 * without writing anything to the database. Every write here is simulated and
 * reports that clearly to the person using the demo.
 */

(function () {
  const ROLE_KEY = 'oc-demo-role';
  const ALLOWED = window.OCMock.roleOrder;

  function readRole() {
    let stored = null;
    try {
      stored = window.localStorage.getItem(ROLE_KEY);
    } catch {
      stored = null;
    }
    return ALLOWED.includes(stored) ? stored : 'optometrist';
  }

  let currentRole = readRole();
  let counter = 0;
  const nextId = (prefix) => `${prefix}-${Date.now().toString(36)}-${++counter}`;

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  // Deep copies so demo interactions never mutate the source dataset.
  const store = {
    posts: clone(window.OCMock.posts),
    comments: clone(window.OCMock.comments),
    people: clone(window.OCMock.people),
    jobs: clone(window.OCMock.jobs),
    applications: clone(window.OCMock.applications),
    applicants: clone(window.OCMock.applicants),
    courses: clone(window.OCMock.courses),
    liveClasses: clone(window.OCMock.liveClasses),
    conversations: clone(window.OCMock.conversations),
    notifications: clone(window.OCMock.notifications)
  };

  function me() {
    return window.OCMock.demoUser(currentRole);
  }

  function myAuthor() {
    const user = me();
    return {
      id: user.id,
      name: user.name,
      role: user.role,
      roleLabel: user.roleLabel,
      headline: user.headline,
      profilePicture: ''
    };
  }

  // ---------------------------------------------------------------------
  // Simulated-write notice
  // ---------------------------------------------------------------------

  function announce(action) {
    const message = `Demo only — ${action}. Nothing was saved to the database.`;
    if (window.OCApp && window.OCApp.toast) {
      window.OCApp.toast(message);
      return;
    }
    document.dispatchEvent(new CustomEvent('oc:demo-notice', { detail: { message } }));
  }

  // ---------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------

  function filteredJobs(query) {
    let jobs = store.jobs.slice();
    const search = (query.get('search') || '').trim().toLowerCase();
    const category = query.get('category') || '';
    const author = query.get('author') || '';
    if (search) {
      jobs = jobs.filter((job) =>
        `${job.title} ${job.companyName} ${job.location} ${job.category}`
          .toLowerCase()
          .includes(search)
      );
    }
    if (category) jobs = jobs.filter((job) => job.category === category);
    if (author) jobs = jobs.filter((job) => job.author && job.author.id === author);
    return jobs;
  }

  function filteredCourses(query) {
    let courses = store.courses.slice();
    const search = (query.get('search') || '').trim().toLowerCase();
    const category = query.get('category') || '';
    const tab = query.get('tab') || '';
    if (search) {
      courses = courses.filter((course) =>
        `${course.title} ${course.summary} ${course.category}`.toLowerCase().includes(search)
      );
    }
    if (category) courses = courses.filter((course) => course.category === category);
    if (tab === 'mine' || tab === 'enrolled') courses = courses.filter((course) => course.enrolled);
    return courses;
  }

  function conversationById(id) {
    return store.conversations.find((conversation) => conversation.id === id) || null;
  }

  function jobById(id) {
    return store.jobs.find((job) => job.id === id) || null;
  }

  function courseById(id) {
    return store.courses.find((course) => course.id === id) || null;
  }

  function recomputeProgress(course) {
    const lessons = course.lessons || [];
    const done = lessons.filter((lesson) => lesson.completed).length;
    course.completedLessons = done;
    course.lessonCount = lessons.length;
    course.progress = lessons.length ? Math.round((done / lessons.length) * 100) : 0;
  }

  // ---------------------------------------------------------------------
  // Routes
  // ---------------------------------------------------------------------

  const routes = [
    // Session
    ['GET', /^\/api\/me$/, () => ({ user: me() })],
    ['GET', /^\/api\/health$/, () => ({ ok: true, demo: true })],

    // Feed
    [
      'GET',
      /^\/api\/posts$/,
      (match, query) => {
        let posts = store.posts;
        const author = query.get('author');
        if (author) {
          const user = me();
          const ids = new Set([author]);
          // The demo account also owns the sample posts of the community
          // member it represents, so its profile is not an empty page.
          if (author === user.id) {
            const person = store.people.find((item) => item.name === user.name);
            if (person) ids.add(person.id);
          }
          posts = posts.filter((post) => ids.has(post.userId));
        }
        return { posts, nextBefore: null, demo: true };
      }
    ],
    [
      'POST',
      /^\/api\/posts$/,
      (match, query, body) => {
        const post = {
          id: nextId('demo-post'),
          userId: me().id,
          author: myAuthor(),
          content: String(body.content || ''),
          imagePath: typeof body.imagePath === 'string' ? body.imagePath : '',
          createdAt: new Date().toISOString(),
          likeCount: 0,
          commentCount: 0,
          shareCount: 0,
          likedByMe: false,
          canEdit: true,
          canDelete: true
        };
        store.posts.unshift(post);
        announce('your sample post was added to this browser session');
        return { post, demo: true };
      }
    ],
    [
      'GET',
      /^\/api\/posts\/([^/]+)$/,
      (match) => {
        const post = store.posts.find((item) => item.id === match[1]);
        return { post: post || null, demo: true };
      }
    ],
    [
      'PATCH',
      /^\/api\/posts\/([^/]+)$/,
      (match, query, body) => {
        const post = store.posts.find((item) => item.id === match[1]);
        if (post && typeof body.content === 'string') post.content = body.content;
        announce('your post edit was simulated');
        return { post, demo: true };
      }
    ],
    [
      'DELETE',
      /^\/api\/posts\/([^/]+)$/,
      (match) => {
        const index = store.posts.findIndex((item) => item.id === match[1]);
        if (index >= 0) store.posts.splice(index, 1);
        announce('the post deletion was simulated');
        return { ok: true, demo: true };
      }
    ],
    [
      'POST',
      /^\/api\/posts\/([^/]+)\/like$/,
      (match) => {
        const post = store.posts.find((item) => item.id === match[1]);
        if (!post) return { liked: false, likeCount: 0, demo: true };
        post.likedByMe = !post.likedByMe;
        post.likeCount += post.likedByMe ? 1 : -1;
        return { liked: post.likedByMe, likeCount: Math.max(0, post.likeCount), demo: true };
      }
    ],
    [
      'POST',
      /^\/api\/posts\/([^/]+)\/share$/,
      (match) => {
        const post = store.posts.find((item) => item.id === match[1]);
        if (post) post.shareCount += 1;
        announce('the share count was incremented for this session only');
        return { shareCount: post ? post.shareCount : 0, demo: true };
      }
    ],
    [
      'GET',
      /^\/api\/posts\/([^/]+)\/comments$/,
      (match) => ({ comments: store.comments[match[1]] || [], demo: true })
    ],
    [
      'POST',
      /^\/api\/posts\/([^/]+)\/comments$/,
      (match, query, body) => {
        const post = store.posts.find((item) => item.id === match[1]);
        const comment = {
          id: nextId('demo-comment'),
          postId: match[1],
          userId: me().id,
          author: myAuthor(),
          content: String(body.content || ''),
          createdAt: new Date().toISOString(),
          parentId: body.parentId || null,
          canDelete: true
        };
        if (!store.comments[match[1]]) store.comments[match[1]] = [];
        store.comments[match[1]].push(comment);
        if (post) post.commentCount = store.comments[match[1]].length;
        announce('your sample comment was added');
        return { comment, demo: true };
      }
    ],
    [
      'DELETE',
      /^\/api\/comments\/([^/]+)$/,
      (match) => {
        Object.keys(store.comments).forEach((postId) => {
          const list = store.comments[postId];
          const index = list.findIndex((comment) => comment.id === match[1]);
          if (index >= 0) list.splice(index, 1);
        });
        announce('the comment deletion was simulated');
        return { ok: true, demo: true };
      }
    ],

    // Network
    [
      'GET',
      /^\/api\/network$/,
      (match, query) => {
        const search = (query.get('search') || '').trim().toLowerCase();
        let people = store.people;
        if (search) {
          people = people.filter((person) =>
            `${person.name} ${person.roleLabel} ${person.headline} ${person.location}`
              .toLowerCase()
              .includes(search)
          );
        }
        return {
          people,
          counts: {
            connections: store.people.filter((person) => person.connectionStatus === 'connected')
              .length,
            incoming: store.people.filter((person) => person.connectionStatus === 'incoming').length,
            outgoing: store.people.filter((person) => person.connectionStatus === 'outgoing').length
          },
          demo: true
        };
      }
    ],
    [
      'POST',
      /^\/api\/connections\/([^/]+)\/request$/,
      (match) => {
        const person = store.people.find((item) => item.id === match[1]);
        if (person) person.connectionStatus = 'outgoing';
        announce('the connection request was simulated');
        return { status: 'pending', demo: true };
      }
    ],
    [
      'POST',
      /^\/api\/connections\/([^/]+)\/respond$/,
      (match, query, body) => {
        const person = store.people.find((item) => item.id === match[1]);
        const action = body.action || 'accept';
        if (person) person.connectionStatus = action === 'accept' ? 'connected' : 'none';
        announce('the invitation response was simulated');
        return { status: action === 'accept' ? 'connected' : 'declined', demo: true };
      }
    ],
    [
      'DELETE',
      /^\/api\/connections\/([^/]+)$/,
      (match) => {
        const person = store.people.find((item) => item.id === match[1]);
        if (person) person.connectionStatus = 'none';
        announce('the connection removal was simulated');
        return { ok: true, demo: true };
      }
    ],

    // Jobs and recruitment
    [
      'GET',
      /^\/api\/jobs$/,
      (match, query) => ({ jobs: filteredJobs(query), demo: true })
    ],
    [
      'GET',
      /^\/api\/jobs\/permission\/me$/,
      () => ({
        permission: { status: 'approved', canPost: true, note: 'Sample permission in Demo Mode.' },
        demo: true
      })
    ],
    [
      'GET',
      /^\/api\/jobs\/my$/,
      () => ({
        jobs: store.jobs.filter((job) => job.author && job.author.id === me().id),
        demo: true
      })
    ],
    [
      'GET',
      /^\/api\/jobs\/([^/]+)$/,
      (match) => {
        const job = jobById(match[1]);
        return { job, demo: true };
      }
    ],
    [
      'POST',
      /^\/api\/jobs$/,
      (match, query, body) => {
        const job = {
          id: nextId('demo-job'),
          title: body.title || 'Untitled sample role',
          companyName: body.companyName || me().organizationName || me().name,
          location: body.location || 'Not specified',
          employmentType: body.employmentType || 'Full-time',
          category: body.category || 'Optometry',
          salary: body.salary || '',
          deadline: body.deadline || '',
          createdAt: new Date().toISOString(),
          status: 'active',
          effectiveStatus: 'active',
          isVerified: true,
          author: myAuthor(),
          description: body.description || '',
          responsibilities: [],
          requirements: [],
          benefits: []
        };
        store.jobs.unshift(job);
        announce('the job posting was simulated');
        return { job, demo: true };
      }
    ],
    [
      'PATCH',
      /^\/api\/jobs\/([^/]+)$/,
      (match, query, body) => {
        const job = jobById(match[1]);
        if (job) Object.assign(job, body);
        announce('the job update was simulated');
        return { job, demo: true };
      }
    ],
    [
      'DELETE',
      /^\/api\/jobs\/([^/]+)$/,
      (match) => {
        const index = store.jobs.findIndex((job) => job.id === match[1]);
        if (index >= 0) store.jobs.splice(index, 1);
        announce('the job removal was simulated');
        return { ok: true, demo: true };
      }
    ],
    [
      'POST',
      /^\/api\/jobs\/([^/]+)\/apply$/,
      (match) => {
        const job = jobById(match[1]);
        const application = {
          id: nextId('demo-application'),
          jobId: match[1],
          jobTitle: job ? job.title : 'Sample role',
          companyName: job ? job.companyName : 'Sample company',
          status: 'submitted',
          appliedAt: new Date().toISOString()
        };
        store.applications.unshift(application);
        announce('the job application was simulated');
        return { application, demo: true };
      }
    ],
    [
      'GET',
      /^\/api\/jobs\/([^/]+)\/applications$/,
      (match) => ({
        applications: store.applicants.filter((applicant) => applicant.jobId === match[1]),
        demo: true
      })
    ],
    [
      'PATCH',
      /^\/api\/applications\/([^/]+)$/,
      (match, query, body) => {
        const applicant = store.applicants.find((item) => item.id === match[1]);
        if (applicant && body.status) applicant.status = body.status;
        announce('the applicant status change was simulated');
        return { ok: true, demo: true };
      }
    ],
    [
      'GET',
      /^\/api\/applications\/mine$/,
      () => ({ applications: store.applications, demo: true })
    ],

    // Learning
    [
      'GET',
      /^\/api\/courses$/,
      (match, query) => ({ courses: filteredCourses(query), demo: true })
    ],
    [
      'GET',
      /^\/api\/courses\/([^/]+)$/,
      (match) => ({ course: courseById(match[1]), demo: true })
    ],
    [
      'POST',
      /^\/api\/courses\/([^/]+)\/enroll$/,
      (match) => {
        const course = courseById(match[1]);
        if (course) course.enrolled = true;
        announce('the course enrolment was simulated');
        return { course, demo: true };
      }
    ],
    [
      'POST',
      /^\/api\/lessons\/([^/]+)\/complete$/,
      (match) => {
        let updated = null;
        store.courses.forEach((course) => {
          (course.lessons || []).forEach((lesson) => {
            if (lesson.id === match[1]) {
              lesson.completed = !lesson.completed;
              recomputeProgress(course);
              updated = course;
            }
          });
        });
        announce('your lesson progress was simulated');
        return { course: updated, demo: true };
      }
    ],
    [
      'GET',
      /^\/api\/live-classes$/,
      (match, query) => {
        const tab = query.get('tab');
        let classes = store.liveClasses;
        if (tab === 'upcoming') classes = classes.filter((item) => item.status === 'upcoming');
        if (tab === 'recorded' || tab === 'recordings') {
          classes = classes.filter((item) => item.status === 'recorded');
        }
        if (tab === 'live') classes = classes.filter((item) => item.status === 'live');
        return { liveClasses: classes, demo: true };
      }
    ],
    [
      'GET',
      /^\/api\/live-classes\/([^/]+)$/,
      (match) => {
        const liveClass = store.liveClasses.find((item) => item.id === match[1]) || null;
        return { liveClass, demo: true };
      }
    ],
    [
      'POST',
      /^\/api\/live-classes\/([^/]+)\/chat$/,
      (match, query, body) => {
        const liveClass = store.liveClasses.find((item) => item.id === match[1]);
        const message = {
          id: nextId('demo-live-chat'),
          author: myAuthor(),
          body: String(body.body || ''),
          createdAt: new Date().toISOString()
        };
        if (liveClass) liveClass.chat.push(message);
        announce('the classroom message was simulated');
        return { message, demo: true };
      }
    ],
    [
      'GET',
      /^\/api\/certificates$/,
      () => ({ certificates: Object.values(window.OCMock.certificates), demo: true })
    ],
    [
      'GET',
      /^\/api\/certificates\/([^/]+)$/,
      (match) => ({
        certificate: window.OCMock.certificates[decodeURIComponent(match[1])] || null,
        demo: true
      })
    ],
    [
      'GET',
      /^\/api\/subscription$/,
      () => ({
        subscription: {
          plan: 'Growth',
          status: 'demo',
          renewsAt: null,
          note: 'Demo Mode does not process payments.'
        },
        plans: window.OCMock.plans,
        demo: true
      })
    ],

    // Messages
    [
      'GET',
      /^\/api\/chat\/conversations$/,
      () => ({ conversations: store.conversations, demo: true })
    ],
    [
      'POST',
      /^\/api\/chat\/conversations$/,
      (match, query, body) => {
        const members = (Array.isArray(body.members) ? body.members : [])
          .map((id) => window.OCMock.personById(id))
          .filter(Boolean)
          .map((person) => ({ id: person.id, name: person.name, roleLabel: person.roleLabel }));
        const conversation = {
          id: nextId('demo-conv'),
          type: 'group',
          title: String(body.title || 'New sample group'),
          otherMember: null,
          members,
          lastMessage: 'Group created in this browser session only.',
          lastAt: new Date().toISOString(),
          unread: 0,
          messages: []
        };
        store.conversations.unshift(conversation);
        announce('your sample group chat was created');
        return { conversation, demo: true };
      }
    ],
    [
      'GET',
      /^\/api\/chat\/conversations\/([^/]+)\/messages$/,
      (match) => {
        const conversation = conversationById(match[1]);
        return { conversation, messages: conversation ? conversation.messages : [], demo: true };
      }
    ],
    [
      'POST',
      /^\/api\/chat\/conversations\/([^/]+)\/messages$/,
      (match, query, body) => {
        const conversation = conversationById(match[1]);
        const attachment =
          body.attachment && body.attachment.kind ? clone(body.attachment) : null;
        const message = {
          id: nextId('demo-chat'),
          mine: true,
          author: null,
          body: String(body.body || ''),
          attachment,
          createdAt: new Date().toISOString()
        };
        if (conversation) {
          conversation.messages.push(message);
          conversation.lastMessage = attachment
            ? `${attachment.kind === 'image' ? 'Photo' : attachment.name} (sample file)`
            : message.body;
          conversation.lastAt = message.createdAt;
        }
        announce(
          attachment
            ? 'the sample attachment was added to this browser session only'
            : 'your message was added to this browser session only'
        );
        return { message, demo: true };
      }
    ],
    [
      'POST',
      /^\/api\/chat\/conversations\/([^/]+)\/read$/,
      (match) => {
        const conversation = conversationById(match[1]);
        if (conversation) conversation.unread = 0;
        return { ok: true, demo: true };
      }
    ],
    [
      'GET',
      /^\/api\/chat\/unread-count$/,
      () => ({
        count: store.conversations.reduce((total, item) => total + (item.unread || 0), 0),
        demo: true
      })
    ],

    // Notifications
    [
      'GET',
      /^\/api\/notifications$/,
      () => ({ notifications: store.notifications, demo: true })
    ],
    [
      'GET',
      /^\/api\/notifications\/unread-count$/,
      () => ({ count: store.notifications.filter((item) => !item.isRead).length, demo: true })
    ],
    [
      'POST',
      /^\/api\/notifications\/read-all$/,
      () => {
        store.notifications.forEach((item) => {
          item.isRead = true;
        });
        announce('marking notifications read was simulated');
        return { ok: true, demo: true };
      }
    ],
    [
      'POST',
      /^\/api\/notifications\/([^/]+)\/read$/,
      (match) => {
        const item = store.notifications.find((entry) => entry.id === match[1]);
        if (item) item.isRead = true;
        return { ok: true, demo: true };
      }
    ],

    // Profiles
    [
      'GET',
      /^\/api\/users\/([^/]+)$/,
      (match) => {
        if (match[1] === me().id) return { user: me(), demo: true };
        const person = store.people.find((item) => item.id === match[1]);
        if (!person) return { user: null, demo: true };
        return {
          user: {
            id: person.id,
            name: person.name,
            role: person.role,
            roleLabel: person.roleLabel,
            headline: person.headline,
            location: person.location,
            bio: `${person.headline}. Sample demo profile for ${person.name}.`,
            skills: '',
            connectionStatus: person.connectionStatus,
            isOrganization: person.isOrganization
          },
          demo: true
        };
      }
    ],
    ['PATCH', /^\/api\/profile$/, () => {
      announce('the profile update was simulated');
      return { user: me(), demo: true };
    }]
  ];

  // ---------------------------------------------------------------------
  // Mock network client
  // ---------------------------------------------------------------------

  async function mockApi(url, options) {
    const opts = options || {};
    const method = String(opts.method || 'GET').toUpperCase();
    const parsed = new URL(String(url), window.location.origin);
    const path = parsed.pathname;
    const query = parsed.searchParams;
    const body = opts.body && typeof opts.body === 'object' ? opts.body : {};

    await new Promise((resolve) => window.setTimeout(resolve, 90));

    for (const [routeMethod, pattern, handler] of routes) {
      if (routeMethod !== method) continue;
      const match = path.match(pattern);
      if (match) return handler(match, query, body);
    }

    // Unknown endpoints return an empty shape rather than failing the page.
    return { demo: true, unsupported: path };
  }

  // ---------------------------------------------------------------------
  // Minimal window.OC replacement (this page never talks to the server)
  // ---------------------------------------------------------------------

  function initials(name) {
    const parts = String(name || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (!parts.length) return 'OC';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function firstName(name) {
    return String(name || '').trim().split(/\s+/)[0] || 'there';
  }

  function refreshAuthNav() {
    const user = me();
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
      element.textContent = user.roleLabel;
    });
    document.querySelectorAll('[data-admin]').forEach((element) => {
      element.hidden = true;
    });
    document.querySelectorAll('[data-auth]').forEach((element) => {
      element.hidden = false;
    });
    document.querySelectorAll('[data-guest]').forEach((element) => {
      element.hidden = true;
    });
    document.dispatchEvent(new CustomEvent('oc:auth', { detail: { user } }));
    return user;
  }

  window.OC = {
    api: mockApi,
    initials,
    firstName,
    refreshAuthNav,
    isDemo: true
  };

  // ---------------------------------------------------------------------
  // Demo bar: role switcher + exit
  // ---------------------------------------------------------------------

  function buildBar() {
    const bar = document.createElement('div');
    bar.className = 'demo-bar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Demo Mode controls');
    bar.innerHTML = `
      <strong>Demo mode</strong>
      <p>Sample content only. No account is signed in, nothing is saved, and no database records are created.</p>
      <div class="demo-bar-controls">
        <label for="demoRoleSelect">View as</label>
        <select id="demoRoleSelect" aria-label="Choose a role to preview">
          ${window.OCMock.roleList()
            .map(
              (role) =>
                `<option value="${role.key}"${role.key === currentRole ? ' selected' : ''}>${role.label}</option>`
            )
            .join('')}
        </select>
        <a class="demo-bar-exit" href="/login">Exit demo</a>
      </div>`;
    document.body.insertBefore(bar, document.body.firstChild);

    bar.querySelector('#demoRoleSelect').addEventListener('change', (event) => {
      const value = event.target.value;
      if (!ALLOWED.includes(value)) return;
      try {
        window.localStorage.setItem(ROLE_KEY, value);
      } catch {
        /* private browsing: the switch still works for this page load */
      }
      window.location.reload();
    });
  }

  document.addEventListener('DOMContentLoaded', buildBar, { once: true });

  // "Log out" in the account menu returns to the real login screen.
  document.addEventListener(
    'click',
    (event) => {
      const logout = event.target.closest('[data-logout]');
      if (!logout) return;
      event.preventDefault();
      event.stopPropagation();
      announce('logging out of Demo Mode');
      window.setTimeout(() => window.location.assign('/login'), 300);
    },
    true
  );

  window.OCDemo = {
    role: () => currentRole,
    hasChosenRole: () => {
      try {
        return ALLOWED.includes(window.localStorage.getItem(ROLE_KEY));
      } catch {
        return false;
      }
    },
    setRole: (role) => {
      if (!ALLOWED.includes(role)) return;
      try {
        window.localStorage.setItem(ROLE_KEY, role);
      } catch {
        /* ignore */
      }
      currentRole = role;
    },
    me,
    store,
    announce
  };
})();
