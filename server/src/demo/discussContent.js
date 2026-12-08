/*
 * Demo content for Discussion: the Tables and the posts written for them. Fictional students from people.js,
 * referred to by first name. Spot names match src/seed.js exactly. Built and inserted by demo/discuss.js.
 */

const CLASS_LABELS = [
  { key: 'homework', name: 'Homework' },
  { key: 'exams', name: 'Exams' },
  { key: 'notes', name: 'Notes' },
  { key: 'questions', name: 'Questions' },
  { key: 'group_study', name: 'Study groups' },
  { key: 'general', name: 'General' },
];
const UPDATE_LABELS = [
  { key: 'hours', name: 'Hours change' },
  { key: 'closure', name: 'Closure' },
  { key: 'spot_update', name: 'Spot update' },
  { key: 'general', name: 'General' },
];

const EVERYONE = ['Maya', 'Ethan', 'Sofia', 'Jordan', 'Priya', 'Daniel', 'Aaliyah', 'Lucas', 'Hana', 'Omar', 'Grace', 'Mateo', 'Chloe', 'Ryan', 'Isabella', 'Kwame', 'Emily', 'Noah', 'Fatima', 'Leo'];

/**
 * owner / mods / members: first names. posters: approved posters (restricted). pending: join requests
 * (private). invited: invites not answered yet. banned: [{ who, days, reason }] (days null = permanent).
 */
export const DEMO_TABLES = [
  {
    handle: 'Econ101A', displayName: 'ECON 101A', category: 'class', type: 'public', icon: 'rose', banner: 'coral',
    description: 'Intermediate micro with the fall section. Problem sets, exam prep and finding study partners.',
    about: 'For students in ECON 101A this term. Post questions about problem sets, share notes you wrote yourself, and find people to review with.\n\nPlease don’t post answer keys before the due date.',
    owner: 'Sofia', mods: ['Grace'], members: ['Aaliyah', 'Fatima', 'Daniel', 'Mateo', 'Jordan', 'Kwame', 'Chloe'],
    labels: CLASS_LABELS,
    rules: [
      { title: 'No answer keys before the due date', description: 'Hints and approaches are fine. Full solutions get removed until the set is due.' },
      { title: 'Notes you wrote only', description: 'Don’t upload the instructor’s slides or paid readers.' },
      { title: 'Be patient with questions', description: '' },
    ],
  },
  {
    handle: 'Math1A', displayName: 'Math 1A', category: 'class', type: 'public', icon: 'blue', banner: 'blue',
    description: 'Calculus. Weekly problem sessions, Webwork help and exam review.',
    about: 'Mostly first-years. Weekly problem session on Tuesdays at 7pm on Moffitt’s 4th floor, everyone welcome.',
    owner: 'Jordan', mods: ['Noah'], members: ['Lucas', 'Leo', 'Isabella', 'Emily', 'Maya', 'Ethan', 'Ryan', 'Hana', 'Grace'],
    labels: CLASS_LABELS,
    rules: [{ title: 'Show what you tried', description: 'Questions with your work get better answers.' }, { title: 'No exam answers during the exam window', description: '' }],
  },
  {
    handle: 'CS61B', displayName: 'CS 61B', category: 'class', type: 'public', icon: 'gold', banner: 'gold',
    description: 'Data structures. Project partners, debugging help and where to work late.',
    about: 'Not affiliated with course staff. For official answers use Ed.',
    owner: 'Priya', mods: ['Ethan'], members: ['Jordan', 'Lucas', 'Noah', 'Hana', 'Grace', 'Ryan'],
    labels: CLASS_LABELS,
    rules: [{ title: 'No project code', description: 'Describe the bug, don’t paste your solution.' }, { title: 'Use the partner thread for partner posts', description: '' }],
  },
  {
    handle: 'latenight', displayName: 'Late Night Study', category: 'campus_life', type: 'public', icon: 'slate', banner: 'slate',
    description: 'What is open after 10pm, who is still up, and getting home safe.',
    about: 'For people who do their best work after dark. Keep the pinned hours post up to date if you notice a change.',
    owner: 'Ethan', mods: ['Hana', 'Ryan'], members: ['Grace', 'Emily', 'Jordan', 'Lucas', 'Priya', 'Noah', 'Sofia', 'Isabella', 'Kwame', 'Mateo'],
    banned: [{ who: 'Mateo', days: 7, reason: 'Selling things in posts after a warning' }],
    rules: [
      { title: 'No selling or ads', description: 'Posts selling anything get removed.' },
      { title: 'Safety posts stay serious', description: 'Jokes in safety threads get removed.' },
    ],
  },
  {
    handle: 'moffitt', displayName: 'Moffitt Library', category: 'study_spot', type: 'public', icon: 'teal', banner: 'teal',
    homeSpot: 'Moffitt Library, 4th floor', homeBuilding: 'moffitt',
    description: 'Seats, noise, outlets and hours at Moffitt, floor by floor.',
    about: 'Everything about Moffitt. New spot posts for Moffitt show up here too.',
    owner: 'Kwame', mods: ['Jordan'], members: ['Grace', 'Sofia', 'Ethan', 'Maya', 'Aaliyah', 'Emily', 'Daniel', 'Noah'],
    rules: [{ title: 'Keep it about Moffitt', description: '' }, { title: 'No saving seats posts', description: 'Asking people to hold seats for you gets removed.' }],
  },
  {
    handle: 'bobaspots', displayName: 'Boba Spots', category: 'hobby', type: 'public', icon: 'coral', banner: 'sand',
    description: 'Boba places where you can actually sit and study.',
    about: 'Rate places on seating, outlets and how long they let you stay, not just the drinks.',
    owner: 'Emily', mods: [], members: ['Isabella', 'Grace', 'Mateo', 'Chloe', 'Hana', 'Jordan', 'Priya'],
    rules: [{ title: 'Say when you went', description: 'Hours and menus change, so a date helps.' }],
  },
  {
    handle: 'finals', displayName: 'Finals Week', category: 'campus_life', type: 'public', icon: 'purple', banner: 'purple',
    description: 'RRR week and finals: extended hours, quiet spots, and looking out for each other.',
    about: 'The megathread is pinned. Please put hours updates there so they are easy to find.',
    owner: 'Aaliyah', mods: ['Priya', 'Fatima'], members: ['Maya', 'Ethan', 'Sofia', 'Jordan', 'Daniel', 'Lucas', 'Omar', 'Grace', 'Chloe', 'Kwame', 'Emily', 'Noah', 'Isabella'],
    rules: [{ title: 'Be kind', description: 'Everyone is stressed.' }, { title: 'No exam content', description: 'Questions or answers from an exam get removed and reported.' }],
  },
  {
    handle: 'outdoorstudy', displayName: 'Outdoor Study', category: 'study_spot', type: 'public', icon: 'green', banner: 'green',
    description: 'Glades, courtyards and benches. Sun, shade and where the wifi reaches.',
    owner: 'Leo', mods: [], members: ['Isabella', 'Mateo', 'Hana', 'Maya', 'Chloe'],
    rules: [{ title: 'Post conditions with a time', description: '' }],
  },
  {
    handle: 'unit2', displayName: 'Unit 2', category: 'housing', type: 'public', icon: 'teal', banner: 'teal',
    description: 'Study lounge updates and study buddies for Unit 2 residents.',
    owner: 'Maya', mods: [], members: ['Lucas', 'Emily'],
    rules: [],
  },
  {
    handle: 'questions', displayName: 'Questions', category: 'campus_life', type: 'public', icon: 'blue', banner: 'blue',
    description: 'Ask anything about studying at Berkeley. Mark the answer that helped.',
    about: 'Pick a best answer when you get one, so the next person can find it.',
    owner: 'Priya', mods: ['Fatima'], members: ['Maya', 'Ethan', 'Sofia', 'Jordan', 'Daniel', 'Aaliyah', 'Lucas', 'Hana', 'Omar', 'Grace', 'Chloe', 'Ryan', 'Kwame', 'Noah'],
    rules: [{ title: 'Search first', description: 'Hours questions are usually answered already.' }, { title: 'Pick a best answer', description: '' }],
  },
  {
    handle: 'SpotUpdates', displayName: 'Spot Updates', category: 'study_spot', type: 'restricted', icon: 'gold', banner: 'gold',
    description: 'Hours changes, closures and other spot updates from approved posters. Anyone can read.',
    about: 'Only approved posters can post, so the feed stays accurate. Ask a moderator if you want to help.',
    owner: 'Chloe', mods: ['Kwame'], posters: ['Hana', 'Omar'],
    members: ['Maya', 'Ethan', 'Sofia', 'Priya', 'Grace', 'Ryan', 'Emily', 'Noah', 'Fatima', 'Hana', 'Omar'],
    labels: UPDATE_LABELS,
    rules: [{ title: 'Only post what you saw yourself', description: 'Say where and when.' }],
  },
  {
    handle: 'ThursdayPsetCrew', displayName: 'Thursday Pset Crew', category: 'class', type: 'private', icon: 'purple', banner: 'purple',
    description: 'Our Thursday night problem set group.',
    owner: 'Fatima', mods: [], members: ['Sofia', 'Aaliyah', 'Grace'], pending: ['Daniel'], invited: ['Mateo'],
    labels: CLASS_LABELS,
    rules: [],
  },
];

/** Demo students who join t/general (everyone except two who never got around to it). */
export const GENERAL_MEMBERS = EVERYONE.filter((n) => !['Omar', 'Leo'].includes(n));

// c(by, text, replies?, extra?) — a comment. by: first name or 'OP'. extra: { best, deleted, removed, anonymous, votes: [up, down] }
const c = (by, text, replies = [], extra = {}) => ({ by, text, replies, ...extra });

/**
 * Posts. table: home Table handle (tables: extra Tables). votes: [up, down]. photo: a spot name (its first demo
 * photo). key / crosspostOf: crossposts point at another post's key. pinned / locked / removed: moderation state.
 */
export const DEMO_DISCUSS_POSTS = [
  // ---------------------------------------------------------------- ECON 101A
  {
    key: 'econ_welcome', table: 'Econ101A', by: 'Sofia', label: 'general', hours: 310, votes: [24, 0], pinned: true,
    title: 'Read first: how this Table works',
    body: 'Hi all. Three things:\n\n1. Use the Homework label for problem set questions, and say which problem.\n2. Notes you wrote yourself are welcome. Slides and the reader are not.\n3. Study group posts go under Study groups so people can filter for them.\n\nGrace and I moderate. Message either of us if something looks off.',
    comments: [c('Kwame', 'Thanks for setting this up. Is there a Discord too?', [c('Sofia', 'Not yet. This is it for now.')])],
  },
  {
    table: 'Econ101A', by: 'Grace', label: 'homework', hours: 6, votes: [12, 0], classTag: 'ECON 101A',
    title: 'PS5 question 3: is the reservation price the same as willingness to pay here?',
    body: 'The question uses both terms and I can’t tell if they mean different things. If they are the same, my answer for (b) comes out negative, which seems wrong.',
    comments: [
      c('Sofia', 'Same thing in this problem. Check your sign on the subsidy in (a), I had the same negative number until I fixed that.', [
        c('OP', 'That was it. I subtracted it instead of adding it. Thank you!'),
        c('Aaliyah', 'Wait, is the subsidy per unit or lump sum?', [
          c('Sofia', 'Per unit. It says "for each unit sold" in the second paragraph.'),
        ]),
      ]),
      c('Daniel', 'Office hours on Thursday covered this exact setup if anyone missed it.'),
    ],
  },
  {
    table: 'Econ101A', by: 'Daniel', label: 'exams', hours: 30, votes: [18, 1], classTag: 'ECON 101A',
    title: 'Midterm 2 grades are out. How did the curve land for you?',
    body: 'Median was a 61 according to the announcement. Not sure how that maps to letter grades yet.',
    comments: [
      c('Fatima', 'Last term the median mapped to a B-. Same professor, so probably similar.', [
        c('Mateo', 'Where did you see last term’s mapping?', [
          c('Fatima', 'A friend who took it showed me the end of term email. Not official, so don’t quote me.'),
        ]),
      ]),
      c('Chloe', 'this exam was brutal and the review session did not prepare us at all', [
        c('Grace', 'The review covered Q2 and Q4 pretty directly. Q3 was the curveball.', [
          c('Chloe', 'Fair. Q3 is what got me.'),
        ]),
      ], { deleted: true }),
      c('Jordan', 'Regrade requests close Friday at 5 if anyone has a grading error.', [], { votes: [9, 0] }),
    ],
  },
  {
    table: 'Econ101A', by: 'Fatima', label: 'group_study', hours: 52, votes: [9, 0], photo: 'Gardner Main Stacks, level C', spots: ['Gardner Main Stacks, level C'],
    title: 'Our table for the Thursday review, level C by the elevator',
    body: 'Seats for about six. We start at 2. Bring the practice midterm.',
    comments: [c('Kwame', 'I’ll be there at 2:30 after lab.'), c('Aaliyah', 'Saving the seat next to the outlet.')],
  },
  {
    table: 'Econ101A', by: 'Aaliyah', label: 'questions', hours: 70, votes: [7, 0], classTag: 'ECON 101A',
    title: 'Does the final cover the behavioral econ lectures?',
    body: 'The syllabus says "all material" but those two lectures were marked optional.',
    comments: [
      c('Mateo', 'I think optional means not on the exam?'),
      c('Grace', 'Asked in office hours: the behavioral lectures are not on the final, but the problem sets from that week are. So know the setups, not the readings.', [
        c('OP', 'This is exactly what I needed, thanks Grace.'),
      ], { best: true, votes: [14, 0] }),
    ],
  },
  {
    table: 'Econ101A', by: 'Mateo', label: 'general', hours: 4, votes: [2, 3],
    title: 'Anyone selling the course reader?',
    body: 'Will pay $15.',
    comments: [c('Sofia', 'The reader is free on bCourses this term.', [c('OP', 'Oh. Never mind then.')])],
  },

  // ---------------------------------------------------------------- Math 1A
  {
    table: 'Math1A', by: 'Jordan', label: 'group_study', hours: 200, votes: [15, 0], pinned: true, spots: ['Moffitt Library, 4th floor'],
    title: 'Weekly problem session: Tuesdays 7pm, Moffitt 4th floor',
    body: 'Long tables on the north side. Bring the week’s Webwork. Noah and I usually stay until 9.',
    comments: [c('Emily', 'Is this every week through finals?', [c('OP', 'Yes, including RRR week.')]), c('Leo', 'Came last week, really helpful.')],
  },
  {
    table: 'Math1A', by: 'Leo', label: 'questions', hours: 26, votes: [11, 0],
    title: 'Integration by parts vs u-substitution: how do you decide?',
    body: 'I keep trying u-sub on everything and getting stuck halfway.',
    comments: [
      c('Noah', 'Quick test: if part of the integrand is the derivative of another part, try u-sub. If it’s a product of two unrelated kinds of function (x times e^x, x times sin x), go by parts and pick u with LIATE.', [
        c('OP', 'What is LIATE?', [
          c('Noah', 'Logs, inverse trig, algebraic, trig, exponential. Pick u from whichever comes first in that list.', [
            c('Maya', 'This saved me on the quiz, thank you', [
              c('Noah', 'Glad it helped.'),
            ]),
          ]),
        ]),
      ], { best: true, votes: [17, 0] }),
      c('Ryan', 'Honestly just practice 20 of them and you start to see it.', [], { votes: [3, 1] }),
    ],
  },
  {
    table: 'Math1A', by: 'Isabella', label: 'exams', hours: 20, votes: [5, 0], anonymous: true,
    title: 'Is the final cumulative?',
    body: 'Too embarrassed to ask in lecture at this point.',
    comments: [
      c('Jordan', 'Yes, cumulative, but weighted toward the last three chapters. It’s on the course page under Exams.', [
        c('OP', 'Thank you, I somehow never saw that page.', [], { anonymous: true }),
      ]),
    ],
  },
  {
    table: 'Math1A', by: 'Emily', label: 'homework', hours: 1, votes: [3, 0],
    title: 'Webwork 12 is down for anyone else?',
    body: 'Getting a 502 on every problem.',
    comments: [c('Lucas', 'Same. Probably everyone doing it at the last minute.')],
  },
  {
    table: 'Math1A', by: 'Lucas', label: 'notes', hours: 90, votes: [21, 1],
    title: 'My cleaned-up notes for 7.1–7.4 (series tests)',
    body: 'One page per test, with when to use it and the usual trap. Written by me from lecture, so tell me if anything is wrong.\n\n- Divergence test first, always\n- Ratio test for factorials and exponentials\n- Comparison when it looks like a p-series',
    comments: [
      c('Hana', 'The ratio test trap (limit = 1 tells you nothing) is the one that got me last time. Good call putting it in bold.'),
      c('Grace', 'Small fix: alternating series test also needs the terms to decrease, not just go to 0.', [c('OP', 'Good catch, fixed.')]),
    ],
  },

  // ---------------------------------------------------------------- CS 61B
  {
    table: 'CS61B', by: 'Priya', label: 'general', hours: 120, votes: [16, 0], pinned: true,
    title: 'Project 2 partner finder thread',
    body: 'Reply with your section, when you can meet, and what you’re good at. Please keep partner posts in this thread.',
    comments: [
      c('Lucas', 'Section 104, free Tue/Thu evenings. Good at testing, bad at Git.'),
      c('Noah', 'Section 112, mornings. Looking for someone who starts early.', [c('Hana', 'I start early. Messaging you.')]),
      c('Grace', 'Already have a partner but we’d join a group debugging session.'),
      c('Ryan', 'deleted my post because I found someone', [], { deleted: true }),
    ],
  },
  {
    table: 'CS61B', by: 'Ethan', label: 'questions', hours: 26, votes: [11, 0], classTag: 'CS 61B',
    title: 'Gitlet merge: what happens when the split point is the current branch?',
    body: 'The spec says something about fast-forwarding but my tests disagree.',
    comments: [
      c('Priya', 'If the split point is the current branch, you check out the given branch and print the fast-forward message. No merge commit. Re-read the third bullet under merge.', [
        c('OP', 'I was making a merge commit anyway. That explains the extra log entry.'),
      ], { best: true, votes: [12, 0] }),
      c('Jordan', 'Also watch for the case where the split point is the given branch, that one is a no-op.'),
    ],
  },
  {
    table: 'CS61B', by: 'Noah', label: 'group_study', hours: 3, votes: [4, 0], spots: ['Soda Hall'],
    title: 'Soda 2nd floor lab room tonight for proj 2 debugging',
    body: 'Grabbed the room by the stairs until midnight. Plenty of outlets.',
    comments: [c('Lucas', 'Coming at 9.')],
  },
  {
    table: 'CS61B', by: 'Hana', label: 'general', hours: 60, votes: [8, 0],
    title: 'Is 61B doable alongside an architecture studio?',
    body: 'Thinking about taking it next term with studio. Studio eats most nights.',
    comments: [
      c('Priya', 'Doable if you start projects the day they come out. The last week before a deadline is where people get stuck.'),
      c('Ethan', 'Two friends did it. Both said the midterm weeks were the hard part, not the projects.', [
        c('OP', 'Good to know. Studio reviews line up with midterms too, of course.'),
      ]),
    ],
  },

  // ---------------------------------------------------------------- Late Night Study
  {
    table: 'latenight', by: 'Ethan', label: 'late_night', hours: 48, votes: [33, 1], pinned: true,
    spots: ['Moffitt Library, 4th floor', 'Doe Library North Reading Room', 'Engineering & Mathematical Sciences Library'],
    title: 'What closes when this week (keeping this updated)',
    body: 'From what I’ve checked in person:\n\n- Moffitt: open late, 4th floor quiet after 11\n- Doe North: closes at 5 on Saturdays\n- Kresge: open until 1am on weeknights\n\nComment if something changes and I’ll edit.',
    comments: [
      c('Ryan', 'Kresge closed at midnight on Sunday, not 1.', [c('OP', 'Edited, thanks.')]),
      c('Grace', 'Moffitt 5th floor is quieter than 4th after 1am.'),
    ],
  },
  {
    table: 'latenight', by: 'Ryan', label: 'late_night', hours: 11, votes: [14, 0], photo: 'Engineering & Mathematical Sciences Library', spots: ['Engineering & Mathematical Sciences Library'],
    title: 'Kresge at 1am is a different place',
    body: 'Six people on the whole floor. Every outlet free.',
    comments: [c('Lucas', 'Shh, don’t tell everyone.')],
  },
  {
    key: 'sharetea_late', table: 'latenight', by: 'Grace', label: 'late_night', hours: 8, votes: [10, 0], spots: ['Sharetea'],
    title: 'Sharetea is open until midnight now',
    body: 'New hours posted on the door. Tables in the back are fine for an hour or two.',
    comments: [c('Emily', 'Finally. Going tonight.')],
  },
  {
    table: 'latenight', by: 'Mateo', label: 'general', hours: 15, votes: [0, 6],
    removed: { by: 'Hana', reason: 'No selling or ads (rule 1)' },
    title: 'Selling energy drinks from my dorm, DM me',
    body: '$2 each, cheaper than the vending machines.',
    comments: [],
  },
  {
    table: 'latenight', by: 'Emily', label: 'late_night', hours: 35, votes: [19, 2], anonymous: true,
    title: 'Does anyone else study better after midnight, or is my sleep schedule just broken?',
    body: 'I get nothing done before 10pm and then three hours of real work from midnight on.',
    comments: [
      c('Noah', 'Same. Fewer messages, nobody around, nothing else to do.', [
        c('OP', 'Exactly. It’s the quiet more than the time.', [], { anonymous: true }),
      ]),
      c('Hana', 'Studio people are all like this. Just protect your 8am days.'),
      c('Priya', 'Try one early week before finals. Exams are at 8am and your brain will not be ready otherwise.', [
        c('Jordan', 'This is real advice. I bombed an 8am final because of this.', [
          c('Priya', 'Same, freshman year.'),
        ]),
      ], { votes: [11, 0] }),
    ],
  },
  {
    table: 'latenight', by: 'Priya', label: 'questions', hours: 75, votes: [12, 0],
    title: 'Best way back to Northside from the MLK Union after 1am?',
    body: 'Walking alone up Sather Road at that hour doesn’t feel great.',
    comments: [
      c('Ryan', 'Night Safety Shuttle runs until 3am and stops right outside the Union. Track it in the app so you don’t wait outside.', [
        c('OP', 'Didn’t know it went that late. Thank you.'),
      ], { best: true, votes: [15, 0] }),
      c('Kwame', 'BearWALK also sends a walking escort if the shuttle timing doesn’t work.'),
    ],
  },

  // ---------------------------------------------------------------- Moffitt
  {
    table: 'moffitt', by: 'Kwame', label: 'general', hours: 400, votes: [41, 2], pinned: true, spots: ['Moffitt Library, 4th floor'],
    title: 'Moffitt floor guide: which floor for what',
    body: '- 3rd: group tables, talking is fine\n- 4th: quiet-ish, most outlets\n- 5th: silent, fewer outlets, best after 9pm\n\nThe café downstairs (FSM) closes before the library does.',
    comments: [c('Emily', 'Adding: the 4th floor window seats fill up by 10am.'), c('Maya', 'This should be printed at the entrance.')],
  },
  {
    table: 'moffitt', by: 'Grace', label: 'review', hours: 22, votes: [26, 1], photo: 'Moffitt Library, 4th floor', spots: ['Moffitt Library, 4th floor'],
    title: '4th floor at 9am. Two hours later there wasn’t a seat left',
    body: 'Get there before 10 during dead week.',
    comments: [c('Daniel', 'Can confirm, walked a full loop at 11:30 and left.')],
  },
  {
    table: 'moffitt', by: 'Daniel', label: 'looking', hours: 40, votes: [6, 0],
    title: 'Do Moffitt group study rooms need a booking?',
    body: 'Want a room for four people on Sunday afternoon.',
    comments: [
      c('Jordan', 'Yes, book through the library website. Two hour max, and they hold it for 15 minutes past the start before releasing it.', [], { best: true, votes: [8, 0] }),
      c('Sofia', 'Weekends are easier to get than weekday evenings.'),
    ],
  },
  {
    table: 'moffitt', by: 'Aaliyah', label: 'general', hours: 95, votes: [30, 9], locked: { by: 'Kwame' },
    title: 'The 5th floor is supposed to be silent. Can we talk about phone calls?',
    body: 'Three phone calls in an hour last night, one on speaker.',
    comments: [
      c('Noah', 'Just ask them to step out. Most people don’t realize.'),
      c('Ethan', 'Some people have nowhere else to take a call though.', [
        c('OP', 'The stairwell is right there.', [
          c('Ethan', 'Fair.'),
        ]),
      ]),
      c('Daniel', 'whoever was on speaker at 11 last night, you know who you are and everyone hates you', [], { removed: { by: 'Kwame', reason: 'Personal attack' } }),
      c('Kwame', 'Locking this one. Thanks for the suggestions, we’ll ask the library about a sign for the stairwell.', [], { votes: [12, 0] }),
    ],
  },

  // ---------------------------------------------------------------- Boba Spots
  {
    key: 'boba_ranking', table: 'bobaspots', by: 'Emily', label: 'review', hours: 130, votes: [28, 4],
    spots: ['Asha Tea House', 'Sharetea', 'Yi Fang Taiwan Fruit Tea'],
    title: 'Ranking boba places near campus for studying (not for the drinks)',
    body: '1. Asha: back room, quiet on weekdays, a few outlets\n2. Sharetea: open late now, small tables\n3. Yi Fang: great drinks, nowhere to sit for long\n\nArgue in the comments.',
    comments: [
      c('Isabella', 'Asha on weekends is packed though.', [c('OP', 'True, weekday ranking.')]),
      c('Grace', 'Sweetheart should be on this list. Big tables, open until 11.', [
        c('OP', 'I forgot about Sweetheart. Probably #2.', [c('Chloe', 'Sweetheart is #1 and I will not be taking questions.')]),
      ], { votes: [9, 1] }),
    ],
  },
  { key: 'xp_sharetea', table: 'bobaspots', by: 'Grace', hours: 7, votes: [6, 0], crosspostOf: 'sharetea_late' },
  {
    table: 'bobaspots', by: 'Isabella', label: 'review', hours: 50, votes: [9, 0], photo: 'Asha Tea House', spots: ['Asha Tea House'],
    title: 'Asha’s back room on a Tuesday afternoon',
    body: 'Had it almost to myself for two hours.',
    comments: [c('Hana', 'Adding this to my list.')],
  },
  {
    table: 'bobaspots', by: 'Chloe', label: 'questions', hours: 2, votes: [1, 0], spots: ['Yi Fang Taiwan Fruit Tea'],
    title: 'Is the Yi Fang wifi working for anyone?',
    body: 'Connected but nothing loads.',
    comments: [],
  },

  // ---------------------------------------------------------------- Finals Week
  {
    table: 'finals', by: 'Aaliyah', label: 'finals', hours: 30, votes: [52, 1], pinned: true,
    title: 'Finals megathread: hours, quiet spots, food',
    body: 'Put hours changes, places with free seats, and free food here so they’re all in one place. I’ll keep the top of this post updated.',
    comments: [
      c('Fatima', 'Doe North closes at 5 on Saturday. Main Stacks stays open later.'),
      c('Kwame', 'Free coffee at the MLK Union 2nd floor tomorrow 8–10am.', [c('Jordan', 'Is it actually free or "free with a club signup"?', [c('Kwame', 'Actually free. ASUC is running it.')])]),
      c('Grace', 'Moffitt 4th floor is full by 9:45. 5th floor had seats at 11.'),
      c('Omar', 'Chemistry library is empty all day if you don’t need to talk.'),
    ],
  },
  {
    table: 'finals', by: 'Priya', label: 'looking', hours: 18, votes: [14, 0],
    title: 'Where do you study the day before a final when every library is full?',
    body: 'Tried Moffitt, Main Stacks and Kresge this morning. Nothing.',
    comments: [
      c('Fatima', 'Department libraries nobody thinks of: Earth Sciences & Map, Social Research, the Music library. All had seats at noon today.', [
        c('OP', 'Earth Sciences was perfect. Thank you!'),
      ], { best: true, votes: [21, 0] }),
      c('Daniel', 'Empty classrooms in Dwinelle after 6pm.'),
    ],
  },
  {
    table: 'finals', by: 'Fatima', label: 'finals', hours: 9, votes: [22, 0], spots: ['Doe Library North Reading Room'],
    title: 'Reminder: Doe North closes at 5 on Saturdays',
    body: 'Saw at least ten people get kicked out mid-essay last weekend.',
    comments: [c('Chloe', 'This happened to me. Thank you for posting.')],
  },
  {
    table: 'finals', by: 'Omar', label: 'general', hours: 14, votes: [31, 0], anonymous: true,
    title: 'Feeling really behind going into finals',
    body: 'Missed a couple of weeks for family stuff and I don’t know where to start.',
    comments: [
      c('Aaliyah', 'Start with whichever final is first and only that. One at a time. And email your professors, most of them will work with you.', [
        c('OP', 'I didn’t think emailing would do anything. Will try.', [], { anonymous: true }),
      ], { votes: [18, 0] }),
      c('Isabella', 'Tang Center has drop-in counseling too if it gets heavy. No shame in it.'),
      c('Noah', 'Happened to me last year. Passed everything. You can do this.'),
    ],
  },
  {
    table: 'finals', by: 'Lucas', label: 'questions', hours: 5, votes: [3, 0],
    title: 'Where can I get scantrons on campus?',
    body: 'Need two for tomorrow morning.',
    comments: [c('Emily', 'Cal Student Store, by the register. A few cents each.', [], { best: true })],
  },

  // ---------------------------------------------------------------- Outdoor Study
  {
    table: 'outdoorstudy', by: 'Leo', label: 'general', hours: 4, votes: [8, 0], photo: 'Memorial Glade', spots: ['Memorial Glade'],
    title: 'Glade today: sunny, dry, half empty',
    body: 'Grass is dry by 11. Shade under the trees on the Doe side.',
    comments: [c('Isabella', 'On my way.')],
  },
  {
    table: 'outdoorstudy', by: 'Isabella', label: 'review', hours: 60, votes: [6, 0], spots: ['Faculty Glade', 'Cherry Tree Grove'],
    title: 'Faculty Glade or Cherry Tree Grove for a reading afternoon?',
    body: 'Want somewhere quiet without people throwing frisbees.',
    comments: [c('Leo', 'Cherry Tree Grove. Fewer people, more shade.'), c('Mateo', 'Faculty Glade has the creek sound though.')],
  },
  {
    table: 'outdoorstudy', by: 'Mateo', label: 'review', hours: 100, votes: [3, 2], photo: 'Lower Sproul Plaza', spots: ['Lower Sproul Plaza'],
    title: 'Lower Sproul tables are fine if you can tune out the tabling',
    body: 'Free wifi reaches. It’s loud between 11 and 2.',
    comments: [],
  },

  // ---------------------------------------------------------------- Unit 2
  {
    table: 'unit2', by: 'Maya', label: 'general', hours: 12, votes: [6, 0],
    title: 'Study lounge closed for carpet cleaning until Friday',
    body: 'Sign on the door. Ground floor lounge in the next building is open.',
    comments: [c('Lucas', 'Thanks, was about to walk down there.')],
  },
  {
    table: 'unit2', by: 'Lucas', label: 'group_study', hours: 16, votes: [2, 0], spots: ['Moffitt Library, 4th floor'],
    title: 'Anyone want to walk to Moffitt at 8 tomorrow?',
    body: 'Leaving from the front desk.',
    comments: [c('Emily', 'Me, see you at 8.')],
  },

  // ---------------------------------------------------------------- Questions
  {
    table: 'questions', by: 'Priya', label: 'general', hours: 500, votes: [19, 0], pinned: true,
    title: 'How to get a good answer here',
    body: 'Say where you are, when you need the spot, and what matters most (quiet, outlets, group). Then pick a best answer so the next person sees it first.',
    comments: [],
  },
  {
    table: 'questions', by: 'Noah', label: 'questions', hours: 33, votes: [12, 0],
    title: 'Which libraries have standing desks?',
    body: 'My back is done with Moffitt chairs.',
    comments: [
      c('Kwame', 'Two in the Social Research Library by the windows, a few on the Main Stacks C level near the elevators, and adjustable ones in the Engineering library.', [
        c('OP', 'Exactly the list I needed.'),
      ], { best: true, votes: [10, 0] }),
      c('Hana', 'Wurster has drafting tables you can stand at.'),
    ],
  },
  {
    table: 'questions', by: 'Maya', label: 'questions', hours: 47, votes: [9, 0],
    title: 'Can you bring food into Main Stacks?',
    body: 'Long day ahead and I don’t want to keep leaving.',
    comments: [
      c('Ryan', 'lol no', [], { deleted: true }),
      c('Fatima', 'Covered drinks are fine everywhere. Snacks are tolerated on C level if you’re tidy. Hot food is not.', [
        c('OP', 'Covered drinks and quiet snacks, got it.'),
      ], { best: true, votes: [11, 0] }),
    ],
  },
  {
    table: 'questions', by: 'Daniel', label: 'questions', hours: 80, votes: [23, 1], anonymous: true,
    title: 'Is it normal not to have a study group in your major?',
    body: 'Junior, transferred in, and everyone already has their people.',
    comments: [
      c('Sofia', 'Very normal for transfers. Post in your class Table, people are looking more than you’d think.', [], { votes: [13, 0] }),
      c('Grace', 'The Econ101A Table found me two study partners in a week.', [c('OP', 'Going to try that, thanks.', [], { anonymous: true })]),
    ],
  },
  {
    table: 'questions', by: 'Hana', label: 'questions', hours: 3, votes: [2, 0],
    title: 'Where can I print large-format posters on campus?',
    body: 'Need a 24x36 by Thursday.',
    comments: [],
  },

  // ---------------------------------------------------------------- Spot Updates (restricted)
  {
    table: 'SpotUpdates', by: 'Omar', label: 'hours', hours: 20, votes: [15, 0], spots: ['Chemistry, Astronomy & Physics Library'],
    title: 'Chemistry library closing at 6pm all next week',
    body: 'Sign at the entrance says it’s for maintenance. Back to normal the week after.',
    comments: [c('Noah', 'Good to know, that’s my finals spot.')],
  },
  {
    table: 'SpotUpdates', by: 'Hana', label: 'closure', hours: 45, votes: [7, 0], spots: ['Wurster Hall, 2nd floor lounge'],
    title: 'Wurster 2nd floor lounge closed Saturday for an event',
    body: 'All day. Studio floors stay open.',
    comments: [],
  },
  {
    table: 'SpotUpdates', by: 'Kwame', label: 'spot_update', hours: 1, votes: [3, 0], spots: ['Martin Luther King Jr. Student Union'],
    title: 'MLK Union 2nd floor reopened after the repair',
    body: 'The south side tables are back in use and the outlets work again.',
    comments: [],
  },

  // ---------------------------------------------------------------- Thursday Pset Crew (private)
  {
    table: 'ThursdayPsetCrew', by: 'Fatima', label: 'general', hours: 26, votes: [3, 0],
    title: 'This week: my place or Main Stacks?',
    body: 'Either works for me. Starting at 7.',
    comments: [c('Sofia', 'Main Stacks, I need the outlets.'), c('Grace', 'Main Stacks.')],
  },
  {
    table: 'ThursdayPsetCrew', by: 'Sofia', label: 'homework', hours: 10, votes: [3, 0],
    title: 'Check your Q1–Q4 against mine',
    body: 'Not posting them in the public Table. Q3 is the one I’m least sure about.',
    comments: [c('Aaliyah', 'Q3 matches mine.', [c('Fatima', 'Mine too.')])],
  },

  // ---------------------------------------------------------------- General
  {
    table: 'general', by: 'Chloe', label: 'general', hours: 64, votes: [37, 3],
    title: 'What’s your most underrated study spot?',
    body: 'Not Moffitt, not Main Stacks. Where do you go that nobody else seems to know about?',
    comments: [
      c('Ryan', 'Earth Sciences & Map Library. Giant tables, almost silent.', [
        c('Leo', 'Seconding. The map drawers make it feel like a museum.', [
          c('Ryan', 'And nobody ever asks to share a table.', [
            c('Hana', 'Okay I’m going tomorrow.', [
              c('Ryan', 'Third floor is the quietest.', [
                c('Hana', 'Went. You were right.', [
                  c('Leo', 'Told you.'),
                ]),
              ]),
            ]),
          ]),
        ]),
      ], { votes: [22, 0] }),
      c('Omar', 'Hargrove Music Library. Soft chairs.'),
      c('Fatima', 'Berkeley Law Library reading room. Undergrads can use it during the day.', [], { votes: [8, 1] }),
      c('Mateo', 'my car', [], { votes: [5, 3] }),
    ],
  },
  { table: 'general', by: 'Emily', hours: 120, votes: [9, 1], crosspostOf: 'boba_ranking' },
  {
    table: 'general', by: 'Ryan', label: 'review', hours: 85, votes: [13, 0], photo: 'Earth Sciences & Map Library', spots: ['Earth Sciences & Map Library'],
    title: 'Map library has a giant table nobody uses',
    body: 'Room for a whole study group and nobody else was there all afternoon.',
    comments: [c('Lucas', 'Is it okay to talk there?', [c('OP', 'Quietly, yes.')])],
  },
];

/** Demo comments on the new_spot posts of a few seed spots (made by the migration). */
export const DEMO_SPOT_POST_COMMENTS = {
  'Moffitt Library, 4th floor': {
    votes: [18, 1],
    comments: [
      c('Kwame', '4th floor tip: the outlets under the long tables on the north side all work, the ones by the windows don’t.', [c('Grace', 'Learned this the hard way.')], { votes: [7, 0] }),
      c('Emily', 'Gets loud after 9pm on weeknights during midterms.'),
    ],
  },
  'Caffe Strada': {
    votes: [11, 0],
    comments: [c('Sofia', 'Patio is the move until about 3, then it gets loud.', [c('Daniel', 'And bring a jacket, the heaters are random.')])],
  },
  'Memorial Glade': {
    votes: [9, 0],
    comments: [c('Leo', 'Grass is wet until about 10 most mornings.'), c('Isabella', 'Best on Fridays when fewer people have class.')],
  },
  Sharetea: {
    votes: [6, 1],
    comments: [c('Grace', 'Open until midnight now.', [c('Emily', 'Finally')])],
  },
};

/**
 * Where the posting feature's demo threads (demo/posts.js) go: by class tag, then linked spots, then topic.
 * Anything left over stays in t/general.
 */
export const THREAD_TABLE_RULES = {
  classTag: { econ101a: 'Econ101A', cs61b: 'CS61B', math1a: 'Math1A' },
  spots: {
    'Moffitt Library, 4th floor': 'moffitt',
    'Free Speech Movement Café': 'moffitt',
    'Asha Tea House': 'bobaspots',
    Sharetea: 'bobaspots',
    'Yi Fang Taiwan Fruit Tea': 'bobaspots',
    'Sweetheart Cafe': 'bobaspots',
    'Memorial Glade': 'outdoorstudy',
    'Faculty Glade': 'outdoorstudy',
  },
  topic: { finals: 'finals', late_night: 'latenight', questions: 'questions' },
};
