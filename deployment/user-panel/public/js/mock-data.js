'use strict';

/* Optical Community — sample data for Demo Mode.
 *
 * IMPORTANT: everything in this file is invented sample content. It is never
 * written to the SQLite/PostgreSQL database and it is not used by real
 * accounts. Demo Mode reads from here so the interface can be explored
 * without creating records anywhere.
 */

window.OCMock = (function () {
  const now = Date.now();
  const hoursAgo = (hours) => new Date(now - hours * 3600 * 1000).toISOString();
  const daysAgo = (days) => new Date(now - days * 24 * 3600 * 1000).toISOString();
  const daysAhead = (days) => new Date(now + days * 24 * 3600 * 1000).toISOString();

  // Sample media used by the demo composer, chat and classrooms. The image is
  // a local demo asset; documents and videos are metadata placeholders only.
  const media = {
    photo: '/assets/demo/screening.jpg',
    photoAlt: 'Sample photo: optometry students at a community vision screening day',
    document: { kind: 'document', name: 'Paediatric screening checklist.pdf', size: '184 KB' },
    slides: { kind: 'document', name: 'Coating defect session slides.pdf', size: '2.1 MB' },
    video: { kind: 'video', name: 'Toric marking walkthrough.mp4', size: '24 MB', duration: '3:12' }
  };

  // -------------------------------------------------------------------------
  // People in the sample community
  // -------------------------------------------------------------------------

  const people = [
    {
      id: 'demo-u1',
      name: 'Amara Okafor',
      role: 'optometrist',
      roleLabel: 'Optometrist',
      headline: 'Paediatric optometry & myopia control · Nairobi',
      location: 'Nairobi, Kenya',
      connectionStatus: 'connected',
      isOrganization: false
    },
    {
      id: 'demo-u2',
      name: 'Grace Adeyemi',
      role: 'optician',
      roleLabel: 'Optician',
      headline: 'Dispensing optician · progressive lens specialist',
      location: 'Lagos, Nigeria',
      connectionStatus: 'connected',
      isOrganization: false
    },
    {
      id: 'demo-u3',
      name: 'Peter Okoye',
      role: 'optical_technician',
      roleLabel: 'Optical Technician',
      headline: 'Lab surfacing, edging and frame repair · Accra',
      location: 'Accra, Ghana',
      connectionStatus: 'none',
      isOrganization: false
    },
    {
      id: 'demo-u4',
      name: 'Nia Patel',
      role: 'shop_owner',
      roleLabel: 'Optical Shop Owner',
      headline: 'Owner, ClearView Optics · hiring optometrists',
      location: 'Mombasa, Kenya',
      connectionStatus: 'incoming',
      isOrganization: false
    },
    {
      id: 'demo-u5',
      name: 'Dr. Sofia Almeida',
      role: 'trainer',
      roleLabel: 'Trainer / Educator',
      headline: 'Clinical trainer · contact lens fitting faculty',
      location: 'Lisbon, Portugal',
      connectionStatus: 'connected',
      isOrganization: false
    },
    {
      id: 'demo-u6',
      name: 'Marcus Bell',
      role: 'recruiter',
      roleLabel: 'Recruiter',
      headline: 'Talent partner for optical retail groups',
      location: 'Manchester, United Kingdom',
      connectionStatus: 'outgoing',
      isOrganization: false
    },
    {
      id: 'demo-u7',
      name: 'Aisha Rahman',
      role: 'student',
      roleLabel: 'Optical Student',
      headline: 'Final-year optometry student · seeking internship',
      location: 'Nairobi, Kenya',
      connectionStatus: 'none',
      isOrganization: false
    },
    {
      id: 'demo-u8',
      name: 'VisionCare Instruments',
      role: 'company',
      roleLabel: 'Optical Company',
      headline: 'Diagnostic equipment and lens technology',
      location: 'Dubai, United Arab Emirates',
      connectionStatus: 'none',
      isOrganization: true
    },
    {
      id: 'demo-u9',
      name: 'Dr. Daniel Mwangi',
      role: 'optometrist',
      roleLabel: 'Optometrist',
      headline: 'Ocular disease clinic lead · CET provider',
      location: 'Kampala, Uganda',
      connectionStatus: 'connected',
      isOrganization: false
    },
    {
      id: 'demo-u10',
      name: 'Lerato Dube',
      role: 'optician',
      roleLabel: 'Optician',
      headline: 'Practice manager, low vision dispensing',
      location: 'Johannesburg, South Africa',
      connectionStatus: 'none',
      isOrganization: false
    }
  ];

  const personById = (id) => people.find((person) => person.id === id) || people[0];

  function authorOf(id) {
    const person = personById(id);
    return {
      id: person.id,
      name: person.name,
      role: person.role,
      roleLabel: person.roleLabel,
      headline: person.headline,
      profilePicture: ''
    };
  }

  // -------------------------------------------------------------------------
  // Feed
  // -------------------------------------------------------------------------

  const posts = [
    {
      id: 'demo-p1',
      userId: 'demo-u1',
      author: authorOf('demo-u1'),
      content:
        'Finished a paediatric refraction workshop with 18 community health workers this week. Screening children before age six changes outcomes for years. Happy to share the photo-screening checklist we used — comment if you would like a copy.',
      createdAt: hoursAgo(3),
      likeCount: 42,
      commentCount: 2,
      shareCount: 6,
      likedByMe: false,
      canEdit: false,
      canDelete: false,
      imagePath: '/assets/demo/screening.jpg'
    },
    {
      id: 'demo-p2',
      userId: 'demo-u3',
      author: authorOf('demo-u3'),
      content:
        'Lab tip: when a high-index lens keeps slipping in the edger chuck, check the blocking pad before you re-calibrate. Nine times out of ten the pad is worn, not the machine.',
      createdAt: hoursAgo(7),
      likeCount: 31,
      commentCount: 1,
      shareCount: 4,
      likedByMe: true,
      canEdit: false,
      canDelete: false
    },
    {
      id: 'demo-p3',
      userId: 'demo-u5',
      author: authorOf('demo-u5'),
      content:
        'Two seats left in Thursday’s live class on toric lens rotation. We will review five real fitting cases and the over-refraction routine that fixes most instability.',
      createdAt: hoursAgo(20),
      likeCount: 58,
      commentCount: 3,
      shareCount: 11,
      likedByMe: false,
      canEdit: false,
      canDelete: false
    },
    {
      id: 'demo-p4',
      userId: 'demo-u7',
      author: authorOf('demo-u7'),
      content:
        'Any advice for a final-year student preparing for the practical refraction exam? I have the theory down but the retinoscopy speed is still a struggle.',
      createdAt: daysAgo(1),
      likeCount: 17,
      commentCount: 2,
      shareCount: 1,
      likedByMe: false,
      canEdit: false,
      canDelete: false
    },
    {
      id: 'demo-p5',
      userId: 'demo-u4',
      author: authorOf('demo-u4'),
      content:
        'We are hiring an optometrist for our Mombasa branch. Four-day week, funded CET, and a paediatric-heavy diary. Listing is live in the jobs section.',
      createdAt: daysAgo(2),
      likeCount: 24,
      commentCount: 1,
      shareCount: 3,
      likedByMe: false,
      canEdit: false,
      canDelete: false,
      imagePath: '/assets/demo/screening.jpg'
    },
    {
      id: 'demo-p6',
      userId: 'demo-u8',
      author: authorOf('demo-u8'),
      content:
        'New in our demo catalogue: a portable autorefractor with a 7-inch touchscreen and dry-cell operation for outreach clinics. Sample listing only — no orders are processed here.',
      createdAt: daysAgo(3),
      likeCount: 12,
      commentCount: 0,
      shareCount: 2,
      likedByMe: false,
      canEdit: false,
      canDelete: false
    },
    {
      id: 'demo-p7',
      userId: 'demo-u9',
      author: authorOf('demo-u9'),
      content:
        'This month’s CET session covered diabetic retinopathy grading in a primary-care setting. Twenty-two optometrists joined, and the recording is now in the learning section for anyone who missed it.',
      createdAt: daysAgo(4),
      likeCount: 36,
      commentCount: 0,
      shareCount: 5,
      likedByMe: false,
      canEdit: false,
      canDelete: false
    },
    {
      id: 'demo-p8',
      userId: 'demo-u2',
      author: authorOf('demo-u2'),
      content:
        'Progressive lens tip: when a client reports swim at the edges, check the fitting height before changing the design. Two millimetres low explains most of the non-adaptations I see.',
      createdAt: daysAgo(5),
      likeCount: 27,
      commentCount: 0,
      shareCount: 3,
      likedByMe: false,
      canEdit: false,
      canDelete: false
    },
    {
      id: 'demo-p9',
      userId: 'demo-u6',
      author: authorOf('demo-u6'),
      content:
        'I am sourcing two locum optometrists for weekend clinics in Leeds and Sheffield. Flexible dates, travel covered, and a practice team that already has the handover documented.',
      createdAt: daysAgo(6),
      likeCount: 19,
      commentCount: 0,
      shareCount: 4,
      likedByMe: false,
      canEdit: false,
      canDelete: false
    }
  ];

  const comments = {
    'demo-p1': [
      {
        id: 'demo-c1',
        postId: 'demo-p1',
        userId: 'demo-u9',
        author: authorOf('demo-u9'),
        content: 'Yes please — the checklist would be useful for our outreach days.',
        createdAt: hoursAgo(2),
        parentId: null,
        canDelete: false
      },
      {
        id: 'demo-c2',
        postId: 'demo-p1',
        userId: 'demo-u7',
        author: authorOf('demo-u7'),
        content: 'Same here. Is it suitable for a school screening setting?',
        createdAt: hoursAgo(1),
        parentId: null,
        canDelete: false
      }
    ],
    'demo-p2': [
      {
        id: 'demo-c3',
        postId: 'demo-p2',
        userId: 'demo-u10',
        author: authorOf('demo-u10'),
        content: 'We lost a whole morning to this last month. Thank you.',
        createdAt: hoursAgo(4),
        parentId: null,
        canDelete: false
      }
    ],
    'demo-p3': [
      {
        id: 'demo-c4',
        postId: 'demo-p3',
        userId: 'demo-u2',
        author: authorOf('demo-u2'),
        content: 'Is the recording available afterwards for those of us in a later time zone?',
        createdAt: hoursAgo(15),
        parentId: null,
        canDelete: false
      }
    ],
    'demo-p4': [
      {
        id: 'demo-c5',
        postId: 'demo-p4',
        userId: 'demo-u1',
        author: authorOf('demo-u1'),
        content: 'Practise on a partner with a known prescription. Speed comes from repetition, not new technique.',
        createdAt: hoursAgo(18),
        parentId: null,
        canDelete: false
      }
    ],
    'demo-p5': [
      {
        id: 'demo-c6',
        postId: 'demo-p5',
        userId: 'demo-u6',
        author: authorOf('demo-u6'),
        content: 'Shared with two candidates on my shortlist.',
        createdAt: hoursAgo(30),
        parentId: null,
        canDelete: false
      }
    ]
  };

  // -------------------------------------------------------------------------
  // Jobs
  // -------------------------------------------------------------------------

  const jobs = [
    {
      id: 'demo-j1',
      title: 'Optometrist — Paediatric Clinic',
      companyName: 'ClearView Optics',
      location: 'Mombasa, Kenya',
      employmentType: 'Full-time',
      category: 'Optometry',
      salary: 'KES 180,000 – 240,000 / month',
      deadline: daysAhead(21),
      createdAt: daysAgo(2),
      status: 'active',
      effectiveStatus: 'active',
      isVerified: true,
      author: authorOf('demo-u4'),
      description:
        'Lead paediatric refraction and myopia management in a four-chair practice with a dedicated children’s room. Funded CET, four-day week and a relocation allowance.',
      responsibilities: [
        'Paediatric refraction, binocular vision assessment and myopia control',
        'Supervise one pre-registration optometrist',
        'Run quarterly school screening days with the community team'
      ],
      requirements: [
        'Registered optometrist with a current practising licence',
        'Two years of paediatric or binocular vision experience',
        'Comfortable with cycloplegic refraction'
      ],
      benefits: ['Funded CET', 'Four-day week', 'Relocation allowance', 'Private medical cover']
    },
    {
      id: 'demo-j2',
      title: 'Dispensing Optician',
      companyName: 'Lens & Frame Studio',
      location: 'Lagos, Nigeria',
      employmentType: 'Full-time',
      category: 'Opticianry',
      salary: 'NGN 320,000 / month',
      deadline: daysAhead(14),
      createdAt: daysAgo(4),
      status: 'active',
      effectiveStatus: 'active',
      isVerified: true,
      author: authorOf('demo-u2'),
      description:
        'Premium independent practice looking for a dispensing optician who enjoys styling, lens design and long-term client relationships.',
      responsibilities: ['Frame styling and lens recommendation', 'Progressive lens fitting and troubleshooting', 'Manage the dispensing diary'],
      requirements: ['Dispensing qualification', 'Three years of retail optical experience'],
      benefits: ['Performance bonus', 'Staff frames allowance']
    },
    {
      id: 'demo-j3',
      title: 'Optical Laboratory Technician',
      companyName: 'VisionCare Instruments',
      location: 'Accra, Ghana',
      employmentType: 'Full-time',
      category: 'Lab & Manufacturing',
      salary: 'GHS 9,500 / month',
      deadline: daysAhead(30),
      createdAt: daysAgo(6),
      status: 'active',
      effectiveStatus: 'active',
      isVerified: true,
      author: authorOf('demo-u8'),
      description:
        'Surfacing and edging role in a modern lab running freeform generators. Training provided on the new coating line.',
      responsibilities: ['Surfacing, edging and mounting lenses', 'Quality checks against ANSI tolerances', 'Daily machine maintenance log'],
      requirements: ['Lab experience or a formal optical technician qualification', 'Attention to tolerance details'],
      benefits: ['Overtime pay', 'Training on freeform equipment']
    },
    {
      id: 'demo-j4',
      title: 'Optometry Internship (12 months)',
      companyName: 'ClearView Optics',
      location: 'Nairobi, Kenya',
      employmentType: 'Internship',
      category: 'Clinical Support',
      salary: 'Stipend provided',
      deadline: daysAhead(10),
      createdAt: daysAgo(1),
      status: 'active',
      effectiveStatus: 'active',
      isVerified: true,
      author: authorOf('demo-u4'),
      description:
        'Structured internship for final-year students: rotating through refraction, contact lenses and dispensing with weekly supervision.',
      responsibilities: ['Assist in refraction clinics', 'Contact lens teach appointments', 'Weekly case presentation'],
      requirements: ['Final-year optometry student', 'University placement letter'],
      benefits: ['Monthly stipend', 'Supervised logbook sign-off']
    },
    {
      id: 'demo-j5',
      title: 'Clinical Trainer — Contact Lenses',
      companyName: 'Optical Learning Institute',
      location: 'Remote / Lisbon',
      employmentType: 'Part-time',
      category: 'Education & Training',
      salary: '€60 per teaching hour',
      deadline: daysAhead(18),
      createdAt: daysAgo(8),
      status: 'active',
      effectiveStatus: 'active',
      isVerified: true,
      author: authorOf('demo-u5'),
      description:
        'Deliver live contact lens fitting classes to small cohorts, plus two recorded modules per term.',
      responsibilities: ['Teach two live classes a month', 'Mark practical assessments', 'Update course material'],
      requirements: ['Contact lens fitting experience', 'Teaching or mentoring background'],
      benefits: ['Flexible schedule', 'Course revenue share']
    },
    {
      id: 'demo-j6',
      title: 'Optical Retail Manager',
      companyName: 'Northern Optics Group',
      location: 'Manchester, United Kingdom',
      employmentType: 'Full-time',
      category: 'Management',
      salary: '£38,000 – £44,000 / year',
      deadline: daysAhead(25),
      createdAt: daysAgo(9),
      status: 'active',
      effectiveStatus: 'active',
      isVerified: false,
      author: authorOf('demo-u6'),
      description:
        'Lead a six-person store team, own the commercial plan and keep clinical standards high.',
      responsibilities: ['Team leadership and rota planning', 'Commercial targets and stock', 'Clinical governance liaison'],
      requirements: ['Optical retail management experience', 'Right to work in the UK'],
      benefits: ['Annual bonus', 'Staff discount', 'Pension']
    },
    {
      id: 'demo-j7',
      title: 'Locum Optometrist — Weekend Clinics',
      companyName: 'Northern Optics Group',
      location: 'Leeds, United Kingdom',
      employmentType: 'Part-time',
      category: 'Optometry',
      salary: '£420 per day',
      deadline: daysAhead(7),
      createdAt: daysAgo(11),
      status: 'closed',
      effectiveStatus: 'closed',
      isVerified: true,
      author: authorOf('demo-u6'),
      description: 'Saturday clinics across two branches. GOC registration required.',
      responsibilities: ['Routine eye examinations', 'Contact lens aftercares'],
      requirements: ['GOC registered optometrist'],
      benefits: ['Paid travel']
    },
    {
      id: 'demo-j8',
      title: 'Optical Sales Representative',
      companyName: 'VisionCare Instruments',
      location: 'Dubai, United Arab Emirates',
      employmentType: 'Full-time',
      category: 'Optical Sales',
      salary: 'AED 12,000 / month + commission',
      deadline: daysAhead(28),
      createdAt: daysAgo(13),
      status: 'active',
      effectiveStatus: 'active',
      isVerified: true,
      author: authorOf('demo-u8'),
      description: 'Territory sales for diagnostic equipment across the Gulf region.',
      responsibilities: ['Manage a regional account list', 'Run equipment demonstrations'],
      requirements: ['B2B medical device sales experience', 'Fluent English; Arabic an advantage'],
      benefits: ['Commission', 'Company vehicle']
    }
  ];

  const applications = [
    {
      id: 'demo-a1',
      jobId: 'demo-j1',
      jobTitle: 'Optometrist — Paediatric Clinic',
      companyName: 'ClearView Optics',
      status: 'reviewing',
      appliedAt: daysAgo(2)
    },
    {
      id: 'demo-a2',
      jobId: 'demo-j4',
      jobTitle: 'Optometry Internship (12 months)',
      companyName: 'ClearView Optics',
      status: 'submitted',
      appliedAt: daysAgo(1)
    },
    {
      id: 'demo-a3',
      jobId: 'demo-j6',
      jobTitle: 'Optical Retail Manager',
      companyName: 'Northern Optics Group',
      status: 'shortlisted',
      appliedAt: daysAgo(6)
    }
  ];

  // Applicants for the employer-side recruitment view (sample only).
  const applicants = [
    {
      id: 'demo-ap1',
      jobId: 'demo-j1',
      name: 'Aisha Rahman',
      roleLabel: 'Optical Student',
      headline: 'Final-year optometry student · paediatric interest',
      status: 'new',
      appliedAt: daysAgo(1)
    },
    {
      id: 'demo-ap2',
      jobId: 'demo-j1',
      name: 'Dr. Daniel Mwangi',
      roleLabel: 'Optometrist',
      headline: 'Ocular disease clinic lead · 9 years experience',
      status: 'shortlisted',
      appliedAt: daysAgo(2)
    },
    {
      id: 'demo-ap3',
      jobId: 'demo-j4',
      name: 'Lerato Dube',
      roleLabel: 'Optician',
      headline: 'Practice manager, low vision dispensing',
      status: 'interview',
      appliedAt: daysAgo(3)
    },
    {
      id: 'demo-ap4',
      jobId: 'demo-j2',
      name: 'Peter Okoye',
      roleLabel: 'Optical Technician',
      headline: 'Lab surfacing, edging and frame repair',
      status: 'reviewing',
      appliedAt: daysAgo(4)
    }
  ];

  // -------------------------------------------------------------------------
  // Learning
  // -------------------------------------------------------------------------

  function lesson(id, title, duration, completed) {
    return { id, title, duration, completed, materialType: 'video' };
  }

  const courses = [
    {
      id: 'demo-co1',
      title: 'Clinical Refraction Foundations',
      summary:
        'A structured refresher on retinoscopy, subjective refraction and recording a defensible prescription.',
      category: 'Clinical Skills',
      level: 'Beginner',
      price: 0,
      instructor: authorOf('demo-u9'),
      lessonCount: 6,
      enrollmentCount: 428,
      enrolled: true,
      progress: 66,
      completedLessons: 4,
      isPublished: true,
      lessons: [
        lesson('demo-l1', 'Why refraction is a measurement, not a guess', 12, true),
        lesson('demo-l2', 'Retinoscopy technique and working distance', 18, true),
        lesson('demo-l3', 'Subjective refinement: sphere first', 16, true),
        lesson('demo-l4', 'Cylinder axis and power', 21, true),
        lesson('demo-l5', 'Binocular balance and duochrome', 15, false),
        lesson('demo-l6', 'Recording and communicating the result', 11, false)
      ]
    },
    {
      id: 'demo-co2',
      title: 'Contact Lens Fitting Essentials',
      summary:
        'Soft lens parameters, fit assessment, and the teach appointment that keeps patients comfortable.',
      category: 'Contact Lenses',
      level: 'Intermediate',
      price: 1500,
      instructor: authorOf('demo-u5'),
      lessonCount: 4,
      enrollmentCount: 312,
      enrolled: true,
      progress: 25,
      completedLessons: 1,
      isPublished: true,
      lessons: [
        lesson('demo-l7', 'Base curve, diameter and sag', 14, true),
        lesson('demo-l8', 'Assessment of fit and movement', 19, false),
        lesson('demo-l9', 'The teach appointment', 17, false),
        lesson('demo-l10', 'Troubleshooting discomfort', 13, false)
      ]
    },
    {
      id: 'demo-co3',
      title: 'Progressive Lens Dispensing',
      summary: 'Corridor selection, fitting heights and the conversation that prevents non-adaptation.',
      category: 'Opticianry',
      level: 'Advanced',
      price: 2200,
      instructor: authorOf('demo-u2'),
      lessonCount: 5,
      enrollmentCount: 189,
      enrolled: false,
      progress: 0,
      completedLessons: 0,
      isPublished: true,
      lessons: [
        lesson('demo-l11', 'Freeform design basics', 16, false),
        lesson('demo-l12', 'Measuring fitting height accurately', 14, false),
        lesson('demo-l13', 'Frame choice and vertex distance', 15, false),
        lesson('demo-l14', 'Managing expectations', 12, false),
        lesson('demo-l15', 'Non-adaptation checklist', 18, false)
      ]
    },
    {
      id: 'demo-co4',
      title: 'Optical Lab Quality Control',
      summary: 'Tolerance checks, coating inspection and the paperwork that protects the practice.',
      category: 'Optical Lab',
      level: 'Intermediate',
      price: 0,
      instructor: authorOf('demo-u3'),
      lessonCount: 4,
      enrollmentCount: 156,
      enrolled: false,
      progress: 0,
      completedLessons: 0,
      isPublished: true,
      lessons: [
        lesson('demo-l16', 'Reading a lens order', 10, false),
        lesson('demo-l17', 'Verifying power and prism', 17, false),
        lesson('demo-l18', 'Coating defects and how to spot them', 15, false),
        lesson('demo-l19', 'Recording a rejected job', 9, false)
      ]
    },
    {
      id: 'demo-co5',
      title: 'Myopia Management in Practice',
      summary: 'Evidence review, parent conversations and a workable clinic pathway for myopia control.',
      category: 'Optometry',
      level: 'Advanced',
      price: 3200,
      instructor: authorOf('demo-u1'),
      lessonCount: 5,
      enrollmentCount: 241,
      enrolled: false,
      progress: 0,
      completedLessons: 0,
      isPublished: true,
      lessons: [
        lesson('demo-l20', 'The evidence in ten minutes', 11, false),
        lesson('demo-l21', 'Selecting suitable children', 16, false),
        lesson('demo-l22', 'Optical and pharmacological options', 20, false),
        lesson('demo-l23', 'The parent conversation', 14, false),
        lesson('demo-l24', 'Review intervals and stopping rules', 12, false)
      ]
    },
    {
      id: 'demo-co6',
      title: 'Practice Management for Small Optical Shops',
      summary: 'Rota planning, stock control and the numbers a small practice should watch every week.',
      category: 'Practice Management',
      level: 'Beginner',
      price: 1800,
      instructor: authorOf('demo-u4'),
      lessonCount: 4,
      enrollmentCount: 98,
      enrolled: false,
      progress: 0,
      completedLessons: 0,
      isPublished: true,
      lessons: [
        lesson('demo-l25', 'Weekly numbers that matter', 13, false),
        lesson('demo-l26', 'Stock without overstocking', 15, false),
        lesson('demo-l27', 'Rota and diary design', 12, false),
        lesson('demo-l28', 'Hiring your first optometrist', 16, false)
      ]
    }
  ];

  const liveClasses = [
    {
      id: 'demo-lc1',
      title: 'Toric Lens Rotation — Live Case Clinic',
      trainer: authorOf('demo-u5'),
      startsAt: daysAhead(1),
      durationMinutes: 60,
      seats: 30,
      joined: 22,
      status: 'upcoming',
      description:
        'Five real fitting cases, the over-refraction routine that fixes rotation, and a live Q&A. Sample session — the classroom is a demo placeholder.',
      chat: [
        { id: 'demo-ch1', author: authorOf('demo-u5'), body: 'Welcome everyone — we start with case one in a moment.', createdAt: hoursAgo(26) },
        { id: 'demo-ch2', author: authorOf('demo-u2'), body: 'Can we cover toric marking for high cylinders?', createdAt: hoursAgo(25) }
      ]
    },
    {
      id: 'demo-lc2',
      title: 'Retinoscopy Speed Drills',
      trainer: authorOf('demo-u9'),
      startsAt: daysAhead(4),
      durationMinutes: 45,
      seats: 40,
      joined: 31,
      status: 'upcoming',
      description: 'Small-group drills to build retinoscopy speed before practical examinations.',
      chat: []
    },
    {
      id: 'demo-lc3',
      title: 'Lab Troubleshooting: Coating Defects',
      trainer: authorOf('demo-u3'),
      startsAt: daysAgo(6),
      durationMinutes: 50,
      seats: 25,
      joined: 25,
      status: 'recorded',
      description: 'Recording of the coating defect session, with a downloadable checklist.',
      recordedAt: daysAgo(6),
      recordingDuration: '52 min',
      chapters: [
        { at: '00:00', title: 'Opening and case review' },
        { at: '08:20', title: 'Diagnosing crazing vs. delamination' },
        { at: '21:05', title: 'Hard coat bath temperature' },
        { at: '38:40', title: 'Questions from the class' }
      ],
      materials: [
        { name: 'Coating defect checklist.pdf', size: '120 KB' },
        { name: 'Session slides.pdf', size: '2.1 MB' }
      ],
      chat: [
        { id: 'demo-ch3', author: authorOf('demo-u2'), body: 'Is the checklist in the materials tab the updated one?', createdAt: daysAgo(6) },
        { id: 'demo-ch4', author: authorOf('demo-u3'), body: 'Yes — revised after the session, with the new bath timings.', createdAt: daysAgo(6) }
      ]
    }
  ];

  // Training programmes are longer, structured tracks that sit alongside
  // individual courses.
  const programs = [
    {
      id: 'demo-pr1',
      title: 'Clinical Optics Pathway',
      partner: 'Optical Learning Institute',
      length: '6 months',
      format: 'Live classes + recorded modules',
      seats: '24 of 30 filled',
      status: 'Enrolled',
      summary:
        'A mentored pathway from refraction fundamentals to independent paediatric clinics, with monthly live case reviews.',
      courseId: 'demo-co1'
    },
    {
      id: 'demo-pr2',
      title: 'Retail Leadership Track',
      partner: 'Northern Optics Group',
      length: '10 weeks',
      format: 'Weekly workshops + assignments',
      seats: '12 of 20 filled',
      status: 'Open',
      summary:
        'Rota planning, dispensing KPIs and coaching a small optical team. Sample programme outline only.',
      courseId: 'demo-co5'
    }
  ];

  const certificates = {
    'DEMO-CERT-1001': {
      code: 'DEMO-CERT-1001',
      courseTitle: 'Clinical Refraction Foundations',
      recipient: 'Demo account',
      issuedAt: daysAgo(12),
      instructor: 'Dr. Daniel Mwangi',
      hours: '6 hours'
    },
    'DEMO-CERT-1002': {
      code: 'DEMO-CERT-1002',
      courseTitle: 'Contact Lens Fitting Essentials',
      recipient: 'Demo account',
      issuedAt: daysAgo(34),
      instructor: 'Dr. Sofia Almeida',
      hours: '4 hours'
    }
  };

  // -------------------------------------------------------------------------
  // Messages and notifications
  // -------------------------------------------------------------------------

  const conversations = [
    {
      id: 'demo-conv1',
      type: 'direct',
      title: 'Amara Okafor',
      otherMember: authorOf('demo-u1'),
      lastMessage: 'Sending the screening checklist over now.',
      lastAt: hoursAgo(2),
      unread: 2,
      messages: [
        { id: 'demo-m1', mine: false, author: authorOf('demo-u1'), body: 'Thanks for connecting! Are you still working on paediatric screening?', createdAt: hoursAgo(5) },
        { id: 'demo-m2', mine: true, author: null, body: 'Yes — building a protocol for school visits this term.', createdAt: hoursAgo(4) },
        {
          id: 'demo-m3',
          mine: false,
          author: authorOf('demo-u1'),
          body: 'Sending the screening checklist over now.',
          attachment: media.document,
          createdAt: hoursAgo(2)
        }
      ]
    },
    {
      id: 'demo-conv2',
      type: 'group',
      title: 'Mombasa Clinical Peer Group',
      otherMember: null,
      lastMessage: 'Nia: rota is up for next week.',
      lastAt: hoursAgo(9),
      unread: 0,
      members: [
        { id: 'demo-u4', name: 'Nia Patel', roleLabel: 'Optical Shop Owner' },
        { id: 'demo-u9', name: 'Dr. Daniel Mwangi', roleLabel: 'Optometrist' },
        { id: 'demo-u10', name: 'Lerato Dube', roleLabel: 'Optician' }
      ],
      messages: [
        { id: 'demo-m4', mine: false, author: authorOf('demo-u4'), body: 'Rota is up for next week — two paediatric slots each.', createdAt: hoursAgo(9) },
        {
          id: 'demo-m5',
          mine: false,
          author: authorOf('demo-u9'),
          body: 'Here is the room layout for Saturday.',
          attachment: { kind: 'image', name: 'Clinic room layout', url: media.photo, alt: media.photoAlt },
          createdAt: hoursAgo(8)
        },
        { id: 'demo-m7', mine: false, author: authorOf('demo-u10'), body: 'Works for me. I will take the Saturday clinic.', createdAt: hoursAgo(7) }
      ]
    },
    {
      id: 'demo-conv3',
      type: 'direct',
      title: 'Marcus Bell',
      otherMember: authorOf('demo-u6'),
      lastMessage: 'Happy to walk you through the shortlist process.',
      lastAt: daysAgo(1),
      unread: 0,
      messages: [
        { id: 'demo-m6', mine: false, author: authorOf('demo-u6'), body: 'Happy to walk you through the shortlist process.', createdAt: daysAgo(1) }
      ]
    }
  ];

  const notifications = [
    { id: 'demo-n1', type: 'like', title: 'Amara Okafor reacted to your post', body: 'Lab tip: when a high-index lens keeps slipping…', createdAt: hoursAgo(1), isRead: false, link: '/home' },
    { id: 'demo-n2', type: 'comment', title: 'Lerato Dube commented on your post', body: 'We lost a whole morning to this last month.', createdAt: hoursAgo(3), isRead: false, link: '/home' },
    { id: 'demo-n3', type: 'connection_request', title: 'Nia Patel sent you an invitation', body: 'Owner, ClearView Optics', createdAt: hoursAgo(8), isRead: false, link: '/network' },
    { id: 'demo-n4', type: 'job_access', title: 'Your job posting is live (sample)', body: 'Optometrist — Paediatric Clinic', createdAt: daysAgo(1), isRead: true, link: '/jobs' },
    { id: 'demo-n5', type: 'job_decision', title: 'Application moved to shortlist (sample)', body: 'Optical Retail Manager · Northern Optics Group', createdAt: daysAgo(2), isRead: true, link: '/applications' },
    { id: 'demo-n6', type: 'admin', title: 'Demo Mode is active', body: 'All content and actions on this page are simulated.', createdAt: daysAgo(2), isRead: true, link: '/home' }
  ];

  // -------------------------------------------------------------------------
  // Subscription plans (demo)
  // -------------------------------------------------------------------------

  const plans = [
    { id: 'free', name: 'Free', price: '0', period: 'forever', features: ['Community feed', 'One course at a time', 'Job applications'], current: true },
    { id: 'growth', name: 'Growth', price: '1,900', period: 'per month', features: ['Unlimited courses', 'Live classes', 'Recruiter visibility', 'Certificates'], current: false },
    { id: 'business', name: 'Business', price: '7,500', period: 'per month', features: ['5 team seats', 'Job posting credits', 'Team learning reports', 'Priority support'], current: false }
  ];

  // -------------------------------------------------------------------------
  // The eight roles
  //
  // Each role gets its own dashboard metrics, focus list, quick actions,
  // suggested reading and profile fields. Values are sample figures.
  // -------------------------------------------------------------------------

  const roles = {
    student: {
      key: 'student',
      label: 'Optical Student',
      short: 'Student',
      accent: '#2563eb',
      tagline: 'Learn the craft, build a portfolio, and get your first clinical placement.',
      user: {
        id: 'demo-me',
        name: 'Aisha Rahman',
        email: 'student@demo.opticalcommunity.test',
        role: 'student',
        roleLabel: 'Optical Student',
        headline: 'Final-year optometry student · seeking internship',
        location: 'Nairobi, Kenya',
        bio: 'Final-year optometry student building clinical hours. Interested in paediatric refraction and community screening.',
        skills: 'Retinoscopy, Slit lamp basics, Patient communication',
        education: 'BSc Optometry, University of Nairobi (final year)',
        organizationName: '',
        experience: 'Clinical observer, ClearView Optics (8 weeks)',
        website: ''
      },
      kpis: [
        { label: 'Courses in progress', value: '2', hint: 'Sample figure' },
        { label: 'Lessons completed', value: '5 of 10', hint: 'Sample figure' },
        { label: 'Saved internships', value: '3', hint: 'Sample figure' },
        { label: 'Mentor replies', value: '2 new', hint: 'Sample figure' }
      ],
      focus: [
        'Finish the Clinical Refraction Foundations module before placement',
        'Book one live class in the next seven days',
        'Add two clinical skills to your profile',
        'Apply to one internship this week'
      ],
      actions: [
        { label: 'Find an internship', href: '/jobs?category=Clinical+Support', hint: 'Internships and student placements' },
        { label: 'Continue learning', href: '/learning', hint: 'Pick up where you left off' },
        { label: 'Meet a mentor', href: '/network', hint: 'Connect with practising optometrists' },
        { label: 'Improve your profile', href: '/profile', hint: 'Students with skills get replies' }
      ],
      panels: [
        {
          title: 'Your learning path',
          subtitle: 'Sample courses chosen for a final-year student',
          items: [
            { title: 'Clinical Refraction Foundations', meta: '4 of 6 lessons · 66%', tag: 'In progress', href: '/learning/demo-co1' },
            { title: 'Contact Lens Fitting Essentials', meta: '1 of 4 lessons · 25%', tag: 'In progress', href: '/learning/demo-co2' },
            { title: 'Optical Lab Quality Control', meta: 'Free · 4 lessons', tag: 'Recommended', href: '/learning/demo-co4' }
          ]
        },
        {
          title: 'Internships for students',
          subtitle: 'Sample job listings',
          items: [
            { title: 'Optometry Internship (12 months)', meta: 'ClearView Optics · Nairobi', tag: 'Internship', href: '/jobs/demo-j4' },
            { title: 'Optical Laboratory Technician', meta: 'VisionCare Instruments · Accra', tag: 'Entry level', href: '/jobs/demo-j3' }
          ]
        }
      ],
      fields: [
        { label: 'University', value: 'University of Nairobi' },
        { label: 'Year of study', value: 'Final year' },
        { label: 'Clinical hours', value: '120 logged' },
        { label: 'Seeking', value: 'Internship · Kenya' }
      ]
    },

    optometrist: {
      key: 'optometrist',
      label: 'Optometrist',
      short: 'Optometrist',
      accent: '#0f766e',
      tagline: 'Clinical peer network, continuing education and referrals you can trust.',
      user: {
        id: 'demo-me',
        name: 'Dr. Daniel Mwangi',
        email: 'optometrist@demo.opticalcommunity.test',
        role: 'optometrist',
        roleLabel: 'Optometrist',
        headline: 'Ocular disease clinic lead · CET provider',
        location: 'Kampala, Uganda',
        bio: 'Optometrist with a special interest in ocular disease and diabetic retinopathy screening. Runs a monthly CET session for the region.',
        skills: 'Fundoscopy, Gonioscopy, Diabetic screening, Myopia control',
        education: 'OD, Makerere University',
        organizationName: 'Kampala Vision Clinic',
        experience: 'Clinic lead, Kampala Vision Clinic (2018 – present)',
        website: 'https://example.org/daniel'
      },
      kpis: [
        { label: 'CE credits', value: '24 / 40', hint: 'Sample figure' },
        { label: 'Courses completed', value: '4', hint: 'Sample figure' },
        { label: 'Cases shared', value: '12', hint: 'Sample figure' },
        { label: 'Referrals this month', value: '7', hint: 'Sample figure' }
      ],
      focus: [
        'Complete the myopia management advanced module',
        'Post one interesting case for peer review',
        'Answer two student questions this week',
        'Review your CET transcript before renewal'
      ],
      actions: [
        { label: 'Browse CET courses', href: '/learning', hint: 'Accredited continuing education' },
        { label: 'Share a case', href: '/create', hint: 'Ask peers for a second opinion' },
        { label: 'Find a referral partner', href: '/network', hint: 'Connect with specialists nearby' },
        { label: 'Explore clinical roles', href: '/jobs', hint: 'Locum and permanent positions' }
      ],
      panels: [
        {
          title: 'Continuing education',
          subtitle: 'Sample courses matched to clinical practice',
          items: [
            { title: 'Myopia Management in Practice', meta: 'Advanced · 5 lessons', tag: 'Recommended', href: '/learning/demo-co5' },
            { title: 'Clinical Refraction Foundations', meta: '4 of 6 lessons · 66%', tag: 'In progress', href: '/learning/demo-co1' },
            { title: 'Contact Lens Fitting Essentials', meta: 'Intermediate · live class available', tag: 'Live class', href: '/learning/demo-co2' }
          ]
        },
        {
          title: 'Peer activity in your network',
          subtitle: 'Sample posts and discussions',
          items: [
            { title: 'Toric lens rotation — live case clinic', meta: 'Dr. Sofia Almeida · Thursday', tag: 'Live', href: '/live/demo-lc1' },
            { title: 'Paediatric screening checklist', meta: 'Amara Okafor · 42 reactions', tag: 'Discussion', href: '/home' }
          ]
        }
      ],
      fields: [
        { label: 'Registration', value: 'Licensed optometrist · Uganda' },
        { label: 'Special interests', value: 'Ocular disease, myopia control' },
        { label: 'Clinic', value: 'Kampala Vision Clinic' },
        { label: 'CET year', value: '2026 · 24 credits' }
      ]
    },

    optician: {
      key: 'optician',
      label: 'Optician',
      short: 'Optician',
      accent: '#7c3aed',
      tagline: 'Dispensing craft, lens technology and the clients who come back.',
      user: {
        id: 'demo-me',
        name: 'Grace Adeyemi',
        email: 'optician@demo.opticalcommunity.test',
        role: 'optician',
        roleLabel: 'Optician',
        headline: 'Dispensing optician · progressive lens specialist',
        location: 'Lagos, Nigeria',
        bio: 'Dispensing optician focused on progressive lens design and difficult fittings. Ten years in independent practice.',
        skills: 'Progressive lenses, Frame styling, Lensometry, Keratometry',
        education: 'Diploma in Ophthalmic Dispensing',
        organizationName: 'Lens & Frame Studio',
        experience: 'Senior dispensing optician, Lens & Frame Studio (2016 – present)',
        website: ''
      },
      kpis: [
        { label: 'Fittings this month', value: '128', hint: 'Sample figure' },
        { label: 'Certifications', value: '3', hint: 'Sample figure' },
        { label: 'CE credits', value: '12 / 30', hint: 'Sample figure' },
        { label: 'Client rating', value: '4.9 / 5', hint: 'Sample figure' }
      ],
      focus: [
        'Finish the progressive lens dispensing module',
        'Add lens technology certifications to your profile',
        'Share one tricky fitting in the feed',
        'Check new frames suppliers in the community'
      ],
      actions: [
        { label: 'Dispensing courses', href: '/learning', hint: 'Progressive lenses and lens design' },
        { label: 'Post a fitting tip', href: '/create', hint: 'Help other dispensers' },
        { label: 'Find optical shops hiring', href: '/jobs', hint: 'Dispensing and retail roles' },
        { label: 'Update your skills', href: '/profile', hint: 'Certifications build trust' }
      ],
      panels: [
        {
          title: 'Dispensing skills',
          subtitle: 'Sample courses for dispensing opticians',
          items: [
            { title: 'Progressive Lens Dispensing', meta: 'Advanced · 5 lessons', tag: 'Recommended', href: '/learning/demo-co3' },
            { title: 'Contact Lens Fitting Essentials', meta: '25% complete', tag: 'In progress', href: '/learning/demo-co2' },
            { title: 'Optical Lab Quality Control', meta: 'Free · tolerance checks', tag: 'Free', href: '/learning/demo-co4' }
          ]
        },
        {
          title: 'Shops hiring near you',
          subtitle: 'Sample job listings',
          items: [
            { title: 'Dispensing Optician', meta: 'Lens & Frame Studio · Lagos', tag: 'Full-time', href: '/jobs/demo-j2' },
            { title: 'Optical Retail Manager', meta: 'Northern Optics Group · Manchester', tag: 'Management', href: '/jobs/demo-j6' }
          ]
        }
      ],
      fields: [
        { label: 'Registration', value: 'Licensed dispensing optician' },
        { label: 'Specialisms', value: 'Progressive lenses, difficult fittings' },
        { label: 'Practice', value: 'Lens & Frame Studio, Lagos' },
        { label: 'Experience', value: '10 years dispensing' }
      ]
    },

    optical_technician: {
      key: 'optical_technician',
      label: 'Optical Technician',
      short: 'Technician',
      accent: '#b45309',
      tagline: 'Lab precision, equipment know-how and workshop peers.',
      user: {
        id: 'demo-me',
        name: 'Peter Okoye',
        email: 'technician@demo.opticalcommunity.test',
        role: 'optical_technician',
        roleLabel: 'Optical Technician',
        headline: 'Lab surfacing, edging and frame repair',
        location: 'Accra, Ghana',
        bio: 'Optical lab technician running freeform surfacing and edging. Keeps the workshop calibration log and trains new lab assistants.',
        skills: 'Freeform surfacing, Edging, Lensometry, Machine maintenance',
        education: 'Certificate in Optical Laboratory Technology',
        organizationName: 'VisionCare Instruments',
        experience: 'Lab technician, VisionCare Instruments (2019 – present)',
        website: ''
      },
      kpis: [
        { label: 'Lab tickets closed', value: '46', hint: 'Sample figure' },
        { label: 'Courses in progress', value: '1', hint: 'Sample figure' },
        { label: 'Equipment guides', value: '9 saved', hint: 'Sample figure' },
        { label: 'Certifications', value: '2', hint: 'Sample figure' }
      ],
      focus: [
        'Complete the lab quality control course',
        'Document the coating line calibration steps',
        'Answer one workshop question in the feed',
        'Keep your equipment skills list current'
      ],
      actions: [
        { label: 'Lab courses', href: '/learning', hint: 'Quality control and surfacing' },
        { label: 'Share a workshop fix', href: '/create', hint: 'Practical tips get read' },
        { label: 'Lab jobs', href: '/jobs?category=Lab+%26+Manufacturing', hint: 'Workshop and manufacturing roles' },
        { label: 'Update equipment skills', href: '/profile', hint: 'List the machines you run' }
      ],
      panels: [
        {
          title: 'Technical training',
          subtitle: 'Sample lab courses',
          items: [
            { title: 'Optical Lab Quality Control', meta: 'Free · 4 lessons', tag: 'Recommended', href: '/learning/demo-co4' },
            { title: 'Clinical Refraction Foundations', meta: 'Background theory', tag: 'Optional', href: '/learning/demo-co1' }
          ]
        },
        {
          title: 'Workshop roles',
          subtitle: 'Sample job listings',
          items: [
            { title: 'Optical Laboratory Technician', meta: 'VisionCare Instruments · Accra', tag: 'Full-time', href: '/jobs/demo-j3' },
            { title: 'Optical Sales Representative', meta: 'VisionCare Instruments · Dubai', tag: 'Sales', href: '/jobs/demo-j8' }
          ]
        }
      ],
      fields: [
        { label: 'Lab', value: 'VisionCare Instruments, Accra' },
        { label: 'Equipment', value: 'Freeform generator, edger, coater' },
        { label: 'Specialisms', value: 'Surfacing, edging, maintenance' },
        { label: 'Certifications', value: '2 active' }
      ]
    },

    shop_owner: {
      key: 'shop_owner',
      label: 'Optical Shop Owner',
      short: 'Shop owner',
      accent: '#be123c',
      tagline: 'Hire well, train your team and keep the practice growing.',
      user: {
        id: 'demo-me',
        name: 'Nia Patel',
        email: 'owner@demo.opticalcommunity.test',
        role: 'shop_owner',
        roleLabel: 'Optical Shop Owner',
        headline: 'Owner, ClearView Optics · hiring optometrists',
        location: 'Mombasa, Kenya',
        bio: 'Owner of a three-branch optical practice. Focused on paediatric services, staff development and community screening.',
        skills: 'Practice management, Recruitment, Stock control, Team leadership',
        education: 'BSc Optometry, MBA',
        organizationName: 'ClearView Optics',
        experience: 'Founder, ClearView Optics (2015 – present)',
        website: 'https://example.org/clearview'
      },
      kpis: [
        { label: 'Open roles', value: '3', hint: 'Sample figure' },
        { label: 'New applicants', value: '14', hint: 'Sample figure' },
        { label: 'Team members', value: '8', hint: 'Sample figure' },
        { label: 'Plan', value: 'Growth', hint: 'Demo subscription' }
      ],
      focus: [
        'Review 14 sample applicants for the paediatric role',
        'Shortlist two interns for the 12-month placement',
        'Assign a team course before the next CET cycle',
        'Update your organization profile'
      ],
      actions: [
        { label: 'Manage job postings', href: '/jobs', hint: 'Create, edit and close listings' },
        { label: 'Review applicants', href: '/jobs?manage=1', hint: 'Shortlist and message candidates' },
        { label: 'Train your team', href: '/learning', hint: 'Assign courses and track progress' },
        { label: 'Organization profile', href: '/organization', hint: 'Your public company page' }
      ],
      panels: [
        {
          title: 'Recruitment pipeline',
          subtitle: 'Sample applicants from demo data',
          items: [
            { title: 'Dr. Daniel Mwangi', meta: 'Optometrist · shortlisted · 2 days ago', tag: 'Shortlist', href: '/jobs?manage=1' },
            { title: 'Aisha Rahman', meta: 'Optical Student · new application', tag: 'New', href: '/jobs?manage=1' },
            { title: 'Lerato Dube', meta: 'Optician · interview scheduled', tag: 'Interview', href: '/jobs?manage=1' }
          ]
        },
        {
          title: 'Your live roles',
          subtitle: 'Sample job listings',
          items: [
            { title: 'Optometrist — Paediatric Clinic', meta: 'Mombasa · closes in 21 days', tag: 'Active', href: '/jobs/demo-j1' },
            { title: 'Optometry Internship (12 months)', meta: 'Nairobi · closes in 10 days', tag: 'Active', href: '/jobs/demo-j4' }
          ]
        }
      ],
      fields: [
        { label: 'Organization', value: 'ClearView Optics' },
        { label: 'Branches', value: '3 · Mombasa and Nairobi' },
        { label: 'Team size', value: '8 people' },
        { label: 'Hiring for', value: 'Optometrist, intern' }
      ]
    },

    company: {
      key: 'company',
      label: 'Optical Company',
      short: 'Company',
      accent: '#0e7490',
      tagline: 'Showcase equipment, publish training content and reach practices.',
      user: {
        id: 'demo-me',
        name: 'VisionCare Instruments',
        email: 'company@demo.opticalcommunity.test',
        role: 'company',
        roleLabel: 'Optical Company',
        headline: 'Diagnostic equipment and lens technology',
        location: 'Dubai, United Arab Emirates',
        bio: 'Supplier of diagnostic and lab equipment to optical practices across the Gulf and East Africa. Demo organization profile.',
        skills: 'Autorefractors, Lens edging systems, Coating lines, Service contracts',
        education: '',
        organizationName: 'VisionCare Instruments',
        experience: 'Established 2009',
        website: 'https://example.org/visioncare'
      },
      kpis: [
        { label: 'Active postings', value: '4', hint: 'Sample figure' },
        { label: 'Applicants', value: '22', hint: 'Sample figure' },
        { label: 'Course learners', value: '316', hint: 'Sample figure' },
        { label: 'Profile views', value: '1.2k', hint: 'Sample figure' }
      ],
      focus: [
        'Publish the new autorefractor training module',
        'Review 22 sample applicants across four roles',
        'Share one equipment case study in the feed',
        'Keep the organization profile current'
      ],
      actions: [
        { label: 'Publish a job', href: '/jobs', hint: 'Reach practices and technicians' },
        { label: 'Create a course', href: '/learning', hint: 'Train customers on your equipment' },
        { label: 'Organization page', href: '/organization', hint: 'Showcase products and teams' },
        { label: 'Applicant pipeline', href: '/jobs?manage=1', hint: 'Track candidate progress' }
      ],
      panels: [
        {
          title: 'Hiring across the region',
          subtitle: 'Sample postings',
          items: [
            { title: 'Optical Laboratory Technician', meta: 'Accra · 22 applicants', tag: 'Active', href: '/jobs/demo-j3' },
            { title: 'Optical Sales Representative', meta: 'Dubai · closes in 28 days', tag: 'Active', href: '/jobs/demo-j8' }
          ]
        },
        {
          title: 'Training published by your team',
          subtitle: 'Sample courses',
          items: [
            { title: 'Optical Lab Quality Control', meta: '316 learners · free', tag: 'Published', href: '/learning/demo-co4' },
            { title: 'Progressive Lens Dispensing', meta: '189 learners', tag: 'Published', href: '/learning/demo-co3' }
          ]
        }
      ],
      fields: [
        { label: 'Company', value: 'VisionCare Instruments' },
        { label: 'Founded', value: '2009 · Dubai' },
        { label: 'Coverage', value: 'Gulf and East Africa' },
        { label: 'Products', value: 'Diagnostics, lab systems' }
      ]
    },

    trainer: {
      key: 'trainer',
      label: 'Trainer / Educator',
      short: 'Trainer',
      accent: '#4f46e5',
      tagline: 'Teach live, build courses and see your learners progress.',
      user: {
        id: 'demo-me',
        name: 'Dr. Sofia Almeida',
        email: 'trainer@demo.opticalcommunity.test',
        role: 'trainer',
        roleLabel: 'Trainer / Educator',
        headline: 'Clinical trainer · contact lens fitting faculty',
        location: 'Lisbon, Portugal',
        bio: 'Clinical trainer delivering contact lens and anterior segment teaching, live classes and recorded modules.',
        skills: 'Contact lens fitting, Anterior segment, Curriculum design, Clinical assessment',
        education: 'OD, PhD Vision Science',
        organizationName: 'Optical Learning Institute',
        experience: 'Faculty trainer, Optical Learning Institute (2017 – present)',
        website: ''
      },
      kpis: [
        { label: 'Live classes', value: '2 upcoming', hint: 'Sample figure' },
        { label: 'Learners', value: '148', hint: 'Sample figure' },
        { label: 'Courses', value: '3', hint: 'Sample figure' },
        { label: 'Average rating', value: '4.8 / 5', hint: 'Sample figure' }
      ],
      focus: [
        'Prepare Thursday’s live case clinic',
        'Review two learner practical assessments',
        'Publish the next recorded module',
        'Answer questions in the course comments'
      ],
      actions: [
        { label: 'Schedule a live class', href: '/learning', hint: 'Live classes and recordings' },
        { label: 'Manage courses', href: '/learning?tab=mine', hint: 'Lessons and materials' },
        { label: 'Learner questions', href: '/home', hint: 'Reply in the community feed' },
        { label: 'Trainer profile', href: '/profile', hint: 'Show your teaching credentials' }
      ],
      panels: [
        {
          title: 'Upcoming teaching',
          subtitle: 'Sample live classes',
          items: [
            { title: 'Toric Lens Rotation — Live Case Clinic', meta: 'Tomorrow · 22 of 30 seats', tag: 'Upcoming', href: '/live/demo-lc1' },
            { title: 'Retinoscopy Speed Drills', meta: 'In 4 days · 31 of 40 seats', tag: 'Upcoming', href: '/live/demo-lc2' }
          ]
        },
        {
          title: 'Your courses',
          subtitle: 'Sample course catalogue',
          items: [
            { title: 'Contact Lens Fitting Essentials', meta: '312 learners · 4 lessons', tag: 'Published', href: '/learning/demo-co2' },
            { title: 'Clinical Refraction Foundations', meta: '428 learners', tag: 'Published', href: '/learning/demo-co1' }
          ]
        }
      ],
      fields: [
        { label: 'Faculty', value: 'Contact lens fitting' },
        { label: 'Institution', value: 'Optical Learning Institute' },
        { label: 'Teaching', value: 'Live classes and recorded modules' },
        { label: 'Languages', value: 'English, Portuguese' }
      ]
    },

    recruiter: {
      key: 'recruiter',
      label: 'Recruiter',
      short: 'Recruiter',
      accent: '#0369a1',
      tagline: 'Find optical talent, manage mandates and move candidates faster.',
      user: {
        id: 'demo-me',
        name: 'Marcus Bell',
        email: 'recruiter@demo.opticalcommunity.test',
        role: 'recruiter',
        roleLabel: 'Recruiter',
        headline: 'Talent partner for optical retail groups',
        location: 'Manchester, United Kingdom',
        bio: 'Recruiter specialising in optical retail and clinical roles across the UK and Ireland. Demo recruiter account.',
        skills: 'Talent sourcing, Interviewing, Employer branding, Market mapping',
        education: 'BA Business',
        organizationName: 'Northern Optics Group',
        experience: 'Talent partner, Northern Optics Group (2020 – present)',
        website: ''
      },
      kpis: [
        { label: 'Open mandates', value: '6', hint: 'Sample figure' },
        { label: 'Candidates', value: '34', hint: 'Sample figure' },
        { label: 'Placements', value: '3', hint: 'Sample figure' },
        { label: 'Interviews this week', value: '9', hint: 'Sample figure' }
      ],
      focus: [
        'Screen five optometrist candidates for the Leeds locum',
        'Move two shortlisted candidates to interview',
        'Refresh the retail manager listing',
        'Search the network for lab technicians'
      ],
      actions: [
        { label: 'Post a role', href: '/jobs', hint: 'Publish to the community' },
        { label: 'Candidate pipeline', href: '/jobs?manage=1', hint: 'Applicants and shortlists' },
        { label: 'Source talent', href: '/network', hint: 'Search optometrists and opticians' },
        { label: 'Recruiter profile', href: '/profile', hint: 'Build candidate trust' }
      ],
      panels: [
        {
          title: 'Candidate pipeline',
          subtitle: 'Sample applicants',
          items: [
            { title: 'Dr. Daniel Mwangi', meta: 'Optometrist · shortlisted', tag: 'Shortlist', href: '/jobs?manage=1' },
            { title: 'Grace Adeyemi', meta: 'Optician · interview scheduled', tag: 'Interview', href: '/jobs?manage=1' },
            { title: 'Peter Okoye', meta: 'Technician · reviewing', tag: 'Review', href: '/jobs?manage=1' }
          ]
        },
        {
          title: 'Open mandates',
          subtitle: 'Sample job listings',
          items: [
            { title: 'Optical Retail Manager', meta: 'Manchester · closes in 25 days', tag: 'Active', href: '/jobs/demo-j6' },
            { title: 'Locum Optometrist — Weekend Clinics', meta: 'Leeds · closed', tag: 'Closed', href: '/jobs/demo-j7' }
          ]
        }
      ],
      fields: [
        { label: 'Specialism', value: 'Optical retail and clinical roles' },
        { label: 'Region', value: 'United Kingdom and Ireland' },
        { label: 'Employer', value: 'Northern Optics Group' },
        { label: 'Open mandates', value: '6 active' }
      ]
    }
  };

  const roleOrder = [
    'student',
    'optometrist',
    'optician',
    'optical_technician',
    'shop_owner',
    'company',
    'trainer',
    'recruiter'
  ];

  function roleList() {
    return roleOrder.map((key) => roles[key]);
  }

  function roleConfig(key) {
    return roles[key] || roles.optometrist;
  }

  // A demo user object shaped like the API's public user, with the sample
  // profile fields merged in.
  function demoUser(key) {
    const config = roleConfig(key);
    return Object.assign({}, config.user, { isAdmin: false, demo: true });
  }

  return {
    people,
    posts,
    comments,
    jobs,
    applications,
    applicants,
    courses,
    liveClasses,
    certificates,
    programs,
    media,
    conversations,
    notifications,
    plans,
    roles,
    roleOrder,
    roleList,
    roleConfig,
    demoUser,
    authorOf,
    personById
  };
})();
