import { Group, GroupMember, GroupBan, Invite, JoinRequest, Message, StudySession, Poll, ChatFile } from '../models/Group.js';
import { groupNameSearchOf, topicKeyOf } from '../models/Group.js';
import { initialsOf } from '../lib/groups.js';

/*
 * Demo groups and chat: five groups of demo students at real seed spots, two weeks of conversation each
 * (replies, reactions, @mentions, spot cards, a link, system messages), study sessions with RSVPs, a poll,
 * and a couple of direct messages. Every record is isDemo: true. Deterministic given the rng and `now`.
 *
 * People are indexes into DEMO_PEOPLE (people.js). Script entries:
 *   at: [daysAgo, 'HH:MM']   start a new burst at that Pacific time (else a few minutes after the previous line)
 *   by: person | sys: { kind, actor, target, detail }
 *   text, id (label for replies), reply: label, react: { emoji: [people] }, mention: [people], everyone,
 *   spot: 'Seed spot name' (a spot card), link: { url, title, description, siteName }, pin: true,
 *   session: { day: daysAhead (negative = past), time, minutes, spot, note, going, maybe, no }
 *   poll: { question, options: [{ text } | { spot }], votes: [[optionIndex, [people]]], multiple }
 */

const DAY = 24 * 60 * 60 * 1000;

export const DEMO_CHAT_GROUPS = [
  {
    name: 'Econ 101A Midterm Grind', topic: 'ECON 101A', privacy: 'public', spot: 'Gardner Main Stacks, level C', color: 'gold',
    description: 'Problem sets and midterm prep for Econ 101A. We usually take the big table on level C, Tuesday nights.',
    meets: [{ day: 2, time: '19:00', minutes: 120 }],
    members: [[2, 'owner'], [6, 'admin'], [10], [18], [3], [15], [11]],
    script: [
      { at: [14, '18:40'], sys: { kind: 'created', actor: 2, detail: 'Econ 101A Midterm Grind' } },
      { sys: { kind: 'added', actor: 2, target: 6 } },
      { sys: { kind: 'added', actor: 2, target: 10 } },
      { by: 2, id: 'hello', text: 'Made this so we stop losing each other in the group chat with 200 people. Tuesdays 7pm at Main Stacks level C, the long table past the elevators.', pin: true, react: { thumbs_up: [6, 10] } },
      { by: 6, text: 'Perfect. Is the plan to go through the problem set together or work on our own and compare?' },
      { by: 2, reply: 'hello', text: 'Own first for an hour, then compare. Otherwise we just copy whoever is fastest' , react: { laugh: [10, 6] } },
      { by: 10, text: 'Fair, that is usually me' },
      { by: 2, spot: 'Gardner Main Stacks, level C', text: 'Here for anyone who has never been down there' },
      { at: [13, '12:15'], sys: { kind: 'joined', actor: 18 } },
      { by: 18, text: 'Hi! Found this from the Discover page. Is PS3 due Thursday or Friday?' },
      { by: 6, id: 'ps3due', text: 'Friday 11:59, on Gradescope' },
      { by: 18, reply: 'ps3due', text: 'Thank you, I was about to panic', react: { heart: [6] } },
      { at: [12, '19:05'], by: 2, text: 'At the table now. Outlets on the wall side all work today' },
      { by: 10, text: 'Omw, 10 min' },
      { by: 6, text: 'Q2b: are we assuming the utility function is quasilinear? The setup reads that way but it never says' },
      { by: 10, id: 'quasi', text: 'Yes, office hours confirmed. Income effect is zero so the Slutsky part is short' },
      { by: 18, reply: 'quasi', text: 'Oh that makes 2c way easier', react: { check: [2, 6] } },
      { by: 2, text: 'Leaving at 9, anyone want to walk to Southside?' },
      { at: [11, '10:30'], sys: { kind: 'joined', actor: 3 } },
      { by: 3, text: 'hey all, Jordan, data sci major taking 101A as an elective. Glad this exists' },
      { by: 2, text: 'Welcome! Tuesdays are the main thing, otherwise just ask here' },
      { at: [10, '21:40'], by: 10, mention: [2], text: '@sofia.ramirez did you get 1.4 for the elasticity in Q4? I keep getting 0.71 and I think I flipped it' },
      { by: 2, text: 'I got 1.4. You probably did dQ/dP times Q/P instead of P/Q' },
      { by: 10, text: 'That was it. Thank you', react: { thumbs_up: [2] } },
      { at: [8, '14:00'], sys: { kind: 'joined', actor: 15 } },
      { sys: { kind: 'joined', actor: 11 } },
      { by: 11, text: 'Is the midterm cumulative or just through chapter 5?' },
      { by: 6, text: 'Through chapter 5 plus the first lecture on game theory. Prof said it on Monday' },
      { by: 15, text: 'Is anyone making a formula sheet? Happy to split it by chapter' },
      { by: 2, id: 'sheet', text: 'Yes please. I can do chapters 1 and 2' },
      { by: 10, reply: 'sheet', text: 'I will take 3 and 4', react: { heart: [15] } },
      { by: 15, text: 'I will do 5 and the game theory part then' },
      { at: [5, '18:20'], by: 2, session: { day: -5, time: '19:00', minutes: 150, spot: 'Gardner Main Stacks, level C', note: 'Practice midterm, timed. Bring a calculator.', going: [2, 6, 10, 18], maybe: [3], no: [11] }, text: '' },
      { at: [5, '21:55'], by: 6, text: 'That practice exam was rough. Q3 took me 25 minutes' },
      { by: 18, text: 'Same. Comparative statics is my weak spot' },
      { by: 10, link: { url: 'https://www.econ.berkeley.edu/undergrad/home', title: 'Undergraduate Program | Department of Economics', description: 'Tutoring hours, course pages and advising for economics students.', siteName: 'econ.berkeley.edu' }, text: 'Drop-in tutoring is listed here, Wednesdays at Evans' },
      { at: [3, '16:10'], by: 15, text: 'Formula sheet chapters 5 + game theory is in the drive folder' , react: { heart: [2, 10, 6], thumbs_up: [18] } },
      { by: 11, text: 'This is so clean' },
      { at: [1, '20:30'], by: 2, mention: [], everyone: true, session: { day: 2, time: '19:00', minutes: 120, spot: 'Gardner Main Stacks, level C', note: 'Last session before the midterm. Going through the formula sheet and the 2024 exam.', going: [2, 10, 15], maybe: [6, 11], no: [3] }, text: '@everyone last one before the midterm' },
      { by: 3, text: 'Can’t make it Tuesday, I have a lab. Will check the chat after' },
      { by: 6, text: 'I might be late, section ends at 7' },
      { at: [0, '09:12'], by: 18, text: 'Does anyone know if we get a cheat sheet in the actual exam?' },
      { by: 10, text: 'One page, both sides, handwritten' },
    ],
  },
  {
    name: 'Math 1A Problem Sets', topic: 'MATH 1A', privacy: 'invite_only', spot: 'Engineering & Mathematical Sciences Library', color: 'green',
    description: 'Weekly Math 1A homework. Invite only so it stays small enough to actually work through problems.',
    meets: [{ day: 1, time: '16:00', minutes: 90 }, { day: 3, time: '16:00', minutes: 90 }],
    members: [[7, 'owner'], [13], [17], [19], [14]],
    script: [
      { at: [13, '15:20'], sys: { kind: 'created', actor: 7, detail: 'Math 1A Problem Sets' } },
      { sys: { kind: 'added', actor: 7, target: 13 } },
      { sys: { kind: 'added', actor: 7, target: 17 } },
      { by: 7, id: 'plan', text: 'Mondays and Wednesdays 4pm at Kresge. The group tables on the main floor, near the printers.', pin: true },
      { by: 13, text: 'Works for me. Wednesday I might be 15 min late' },
      { by: 17, spot: 'Engineering & Mathematical Sciences Library', text: '' },
      { at: [12, '16:05'], by: 7, text: 'Got the corner table' },
      { by: 17, text: 'Does anyone get the epsilon delta one, problem 7? I can see why it is true but I can’t write it' },
      { by: 7, id: 'eps', text: 'Pick delta = epsilon/3 and the triangle inequality does the rest' },
      { by: 17, reply: 'eps', text: 'oh. that is so much shorter than what I had', react: { laugh: [7, 13] } },
      { at: [11, '09:30'], sys: { kind: 'added', actor: 7, target: 19 } },
      { by: 19, text: 'Thanks for the add Lucas' },
      { by: 7, text: 'Of course. Homework 5 is up' },
      { at: [10, '16:00'], by: 13, text: 'Room is packed today, we are at the tables by the window instead' },
      { by: 19, text: 'See you there' },
      { by: 17, mention: [7], text: '@lucas.martin for 5.3 #12, do we need L’Hôpital or is there a trick?' },
      { by: 7, text: 'Factor first, the 0/0 goes away. L’Hôpital works too but it is messier' },
      { at: [8, '15:50'], by: 7, session: { day: -8, time: '16:00', minutes: 90, spot: 'Engineering & Mathematical Sciences Library', note: 'Homework 5 plus practice for quiz 3', going: [7, 13, 17, 19], maybe: [], no: [] }, text: '' },
      { at: [8, '17:40'], by: 19, text: 'That was helpful, quiz 3 feels less scary now', react: { heart: [7] } },
      { at: [6, '11:00'], sys: { kind: 'added', actor: 13, target: 14 } },
      { by: 14, text: 'Hi everyone! Cog sci, taking 1A late. Ryan said you are nice' },
      { by: 13, text: 'We try' , react: { laugh: [14, 7] } },
      { at: [4, '20:15'], by: 14, text: 'Is the related rates section on the midterm?' },
      { by: 7, text: 'Yes, it was on the review sheet' },
      { by: 17, text: 'The ladder problem is basically guaranteed' },
      { at: [2, '16:20'], by: 13, text: 'Anyone want to do the old midterm on Sunday at Doe instead? Kresge is closed' },
      { by: 7, spot: 'Doe Library North Reading Room', text: 'Doe works. North reading room, 1pm?' },
      { by: 19, text: 'I’m in' },
      { by: 14, text: 'Me too', react: { thumbs_up: [13] } },
    ],
  },
  {
    name: 'CS 61B Night Owls', topic: 'COMPSCI 61B', privacy: 'public', spot: 'Soda Hall', color: 'blue',
    description: 'Late-night 61B labs and projects. Mostly at Soda, sometimes Moffitt when Soda is full.',
    meets: [{ day: 4, time: '21:00', minutes: 150 }, { day: 0, time: '20:00', minutes: 120 }],
    members: [[1, 'owner'], [4, 'admin'], [3], [7], [13], [10], [16], [8]],
    script: [
      { at: [14, '22:10'], sys: { kind: 'created', actor: 1, detail: 'CS 61B Night Owls' } },
      { sys: { kind: 'added', actor: 1, target: 4 } },
      { sys: { kind: 'added', actor: 1, target: 3 } },
      { by: 1, id: 'rules', text: 'Thursday 9pm and Sunday 8pm, Soda 2nd floor. Rule one: no sharing project code, only ideas and debugging help.', pin: true, react: { check: [4, 3] } },
      { by: 4, text: 'Good rule. I will bring the extension cord' },
      { by: 3, text: 'lol the one that trips everyone' , react: { laugh: [1, 4] } },
      { at: [13, '21:20'], by: 1, link: { url: 'https://sp26.datastructur.es/', title: 'CS 61B Data Structures', description: 'Course website: labs, projects, and staff office hours.', siteName: 'datastructur.es' }, text: 'Course site for anyone new' },
      { sys: { kind: 'joined', actor: 7 } },
      { by: 7, text: 'Is project 1 deque due tonight or tomorrow?' },
      { by: 4, id: 'due', text: 'Tomorrow 11:59pm' },
      { by: 7, reply: 'due', text: 'You just saved my night' },
      { at: [12, '23:45'], by: 3, text: 'My ArrayDeque resize keeps dropping the last element. Anyone hit this?' },
      { by: 1, id: 'resize', text: 'Probably copying from nextFirst instead of nextFirst + 1. Draw the circular array on paper' },
      { by: 3, reply: 'resize', text: 'That was exactly it', react: { heart: [1], check: [4] } },
      { at: [11, '21:05'], sys: { kind: 'joined', actor: 13 } },
      { sys: { kind: 'joined', actor: 10 } },
      { by: 10, text: 'Soda 2nd floor is full, we are at Moffitt 4th' },
      { by: 4, spot: 'Moffitt Library, 4th floor', text: 'Backup spot when Soda is full' },
      { by: 13, text: 'Coming' },
      { by: 16, text: 'Hi, Emily. Taking 61B for the cog sci minor. Is this the group that meets at Soda?' },
      { by: 1, text: 'Yes! Thursdays and Sundays. Come by' },
      { at: [8, '22:30'], by: 8, text: 'Does anyone understand why my BST delete breaks when the node has two children?' },
      { by: 4, mention: [8], text: '@hana.tanaka swap with the successor first, then delete the successor. It has at most one child' },
      { by: 8, text: 'Ohh. Thank you!' , react: { heart: [4] } },
      { at: [6, '21:15'], by: 1, text: 'Who is here tonight? I have a table by the windows' },
      { by: 3, text: 'here' },
      { by: 7, text: '20 min' },
      { by: 10, text: 'Doing lab 8 from home tonight, will join Sunday' },
      { at: [5, '00:40'], by: 13, text: 'Gitlet merge is breaking my brain' },
      { by: 1, text: 'Write the split point finder first and test it on its own. Everything else is easier after' },
      { by: 13, text: 'ok going to bed and trying again tomorrow' , react: { thumbs_up: [1, 3] } },
      { at: [2, '19:30'], by: 4, session: { day: 1, time: '21:00', minutes: 150, spot: 'Soda Hall', note: 'Gitlet debugging night. Bring your failing tests.', going: [1, 4, 13, 3], maybe: [8, 16], no: [10] }, text: '' },
      { by: 16, text: 'I can come after 10' },
      { at: [1, '23:10'], by: 3, text: 'Merge tests passing!!' , react: { wow: [1, 13], heart: [4, 16, 7] } },
      { by: 1, mention: [3], text: '@jordan.lee nice. Write up what fixed it for the others?' },
      { by: 3, text: 'Will do tomorrow' },
    ],
  },
  {
    name: 'MCB 102 problem sets', topic: 'MCB 102', privacy: 'invite_only', spot: 'Bioscience & Natural Resources Library', color: 'teal',
    description: 'Biochem problem sets on Monday evenings at the Bioscience Library in VLSB.',
    meets: [{ day: 1, time: '17:00', minutes: 120 }],
    members: [[0, 'owner'], [9, 'admin'], [15], [17]],
    script: [
      { at: [12, '17:00'], sys: { kind: 'created', actor: 0, detail: 'MCB 102 problem sets' } },
      { sys: { kind: 'added', actor: 0, target: 9 } },
      { sys: { kind: 'added', actor: 0, target: 15 } },
      { by: 0, text: 'Mondays 5pm at the bio library, 2nd floor tables. Quiet floor, so we whisper or go outside to argue', pin: true, react: { laugh: [9, 15] } },
      { by: 0, spot: 'Bioscience & Natural Resources Library', text: '' },
      { by: 9, text: 'I can explain the Michaelis-Menten derivation if people want, I did it for chem last year' },
      { by: 15, text: 'Yes please' },
      { at: [10, '17:15'], by: 0, text: 'Problem 4: why does the Lineweaver-Burk plot cross on the y axis for competitive inhibition?' },
      { by: 9, id: 'lb', text: 'Vmax doesn’t change, only apparent Km. Same 1/Vmax intercept' },
      { by: 0, reply: 'lb', text: 'Right, and noncompetitive crosses on the x axis', react: { check: [9] } },
      { at: [8, '19:40'], sys: { kind: 'added', actor: 9, target: 17 } },
      { by: 17, text: 'Thanks Omar. Physics major here, the thermodynamics questions are my thing, the enzyme names are not' },
      { by: 15, text: 'We will trade' , react: { laugh: [17, 0] } },
      { at: [6, '17:05'], by: 15, text: 'Running late, saving me a seat?' },
      { by: 0, text: 'Saved, the one by the outlet' },
      { at: [4, '21:20'], by: 17, mention: [0], text: '@maya.okafor is the ΔG° question asking for kJ or kcal? The key uses both' },
      { by: 0, text: 'kJ/mol, the problem set intro says so' },
      { at: [2, '13:00'], by: 9, text: 'Midterm review session by the GSIs is Thursday 6pm in VLSB 2050' },
      { by: 15, text: 'Adding to my calendar', react: { thumbs_up: [0] } },
      { by: 0, text: 'Let’s do our usual Monday after that and only go over what we still don’t get' },
    ],
  },
  {
    name: 'Moffitt crew', topic: '', privacy: 'private', spot: 'Moffitt Library, 4th floor', color: 'coral',
    description: 'Finals season survival.',
    meets: [],
    members: [[3, 'owner'], [1], [10], [16], [14]],
    script: [
      { at: [9, '13:30'], sys: { kind: 'created', actor: 3, detail: 'Moffitt crew' } },
      { sys: { kind: 'added', actor: 3, target: 1 } },
      { sys: { kind: 'added', actor: 3, target: 10 } },
      { sys: { kind: 'added', actor: 3, target: 16 } },
      { sys: { kind: 'added', actor: 3, target: 14 } },
      { by: 3, text: 'ok finals group chat. Who is at Moffitt today' },
      { by: 16, text: '4th floor, by the windows' },
      { by: 14, text: 'Coming after my 2pm' },
      { at: [8, '22:50'], by: 1, text: 'They are closing the 4th floor early tonight?' },
      { by: 10, text: 'Only during the break week. Normal hours now' },
      { at: [7, '15:00'], by: 16, spot: 'Sharetea', text: 'Boba break at 5?' , react: { heart: [14, 10], thumbs_up: [3] } },
      { by: 14, text: 'Always' },
      { at: [5, '11:20'], by: 10, text: 'Moffitt is full full. Zero seats on 4 or 5' },
      { by: 3, spot: 'Free Speech Movement Café', text: 'FSM café has tables right now' },
      { by: 1, text: 'omw' },
      { at: [3, '19:00'], by: 3, poll: { question: 'Where tonight?', options: [{ spot: 'Moffitt Library, 4th floor' }, { spot: 'Free Speech Movement Café' }, { spot: 'Sharetea' }, { text: 'Someone’s apartment' }], votes: [[0, [3, 10]], [1, [1]], [3, [16, 14]]], multiple: false }, text: '' },
      { by: 16, text: 'Apartment means snacks' , react: { laugh: [3, 14] } },
      { by: 10, text: 'Apartment means no studying' , react: { laugh: [1, 16, 14] } },
      { at: [1, '16:40'], by: 14, mention: [16], text: '@emily.park did you finish the psych 1 study guide? I am stuck on the memory section' },
      { by: 16, text: 'Yes, sending you my notes tonight' , react: { heart: [14] } },
      { at: [0, '10:05'], by: 3, text: 'Good luck on the stats final today Grace' },
      { by: 10, text: 'Thank youuu' , react: { heart: [3, 1, 16] } },
    ],
  },
];

export const DEMO_DMS = [
  {
    people: [1, 3],
    script: [
      { at: [6, '23:30'], by: 1, text: 'Did you end up switching your Gitlet branch storage to a map?' },
      { by: 3, text: 'Yeah, TreeMap so the log order is stable' },
      { by: 1, text: 'Smart. I used a HashMap and the tests hate me' , react: { laugh: [3] } },
      { at: [2, '12:10'], by: 3, spot: 'Soda Hall', text: 'Grabbing a room here at 9 if you want to pair on merge' },
      { by: 1, text: 'Yes, see you there' },
    ],
  },
  {
    people: [2, 6],
    script: [
      { at: [4, '09:15'], by: 6, text: 'Are you going to the review session Thursday?' },
      { by: 2, text: 'Planning to. Want to get lunch at Strada before?' },
      { by: 6, spot: 'Caffe Strada', text: '' },
      { by: 6, text: '12:30?' },
      { by: 2, text: 'Perfect' , react: { thumbs_up: [6] } },
    ],
  },
];

/** "HH:MM" Pacific, `daysAgo` days before now (negative = in the future) → Date. December: UTC−8. */
function pacific(now, daysAgo, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const local = new Date(now.getTime() - 8 * 3600e3); // shift so UTC fields read as Pacific
  const d = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, m) + 8 * 3600e3);
  return new Date(d.getTime() - daysAgo * DAY);
}

const previewOf = (m, spotName) => {
  if (m.type === 'system') return m._preview || '';
  if (m.type === 'spot') return m.text || `Shared a spot: ${spotName || 'a spot'}`;
  if (m.type === 'session') return 'Planned a study session';
  if (m.type === 'poll') return `Poll: ${m._question}`;
  return (m.text || '').slice(0, 120);
};

/**
 * Builds every demo group record in memory. users: demo user docs (same order as DEMO_PEOPLE).
 * Returns arrays: groups, groupMembers, messages, studySessions, polls (all isDemo: true).
 */
export function buildDemoGroups({ users, spotsByName, now, r, makeId }) {
  const out = { groups: [], groupMembers: [], messages: [], studySessions: [], polls: [] };
  const nameOf = (i) => users[i].firstName;
  const sysPreview = (s) => {
    const a = s.actor != null ? nameOf(s.actor) : 'Someone';
    const t = s.target != null ? nameOf(s.target) : '';
    return { created: `${a} created the group`, added: `${a} added ${t}`, joined: `${a} joined`, renamed: `${a} renamed the group` }[s.kind] || '';
  };

  const playScript = (group, script, memberIdx) => {
    let t = null;
    const labels = new Map();
    const msgs = [];
    for (const e of script) {
      if (e.at) t = pacific(now, e.at[0], e.at[1]);
      else t = new Date(t.getTime() + r.int(1, 11) * 60000 + r.int(0, 59) * 1000);
      if (t > now) t = new Date(now.getTime() - r.int(2, 30) * 60000);
      const msg = {
        _id: makeId(), group: group._id, sender: e.sys ? null : users[e.by]._id, type: 'text', text: e.text || '', createdAt: t,
        attachments: [], link: null, spot: null, location: null, live: null, session: null, poll: null, system: null,
        replyTo: null, mentions: (e.mention || []).map((i) => users[i]._id), mentionsEveryone: !!e.everyone,
        reactions: Object.entries(e.react || {}).map(([emoji, who]) => ({ emoji, users: who.filter((i) => memberIdx.has(i) && i !== e.by).map((i) => users[i]._id) })).filter((x) => x.users.length),
        pinnedAt: null, pinnedBy: null, editedAt: null, deletedAt: null, deletedBy: null, isDemo: true,
      };
      if (e.sys) {
        msg.type = 'system';
        msg.system = { kind: e.sys.kind, actor: e.sys.actor != null ? users[e.sys.actor]._id : null, target: e.sys.target != null ? users[e.sys.target]._id : null, detail: e.sys.detail || '' };
        msg._preview = sysPreview(e.sys);
      }
      if (e.reply && labels.has(e.reply)) msg.replyTo = labels.get(e.reply);
      if (e.link) { msg.type = 'link'; msg.link = { ...e.link, image: null }; if (!msg.text.includes(e.link.url)) msg.text = `${msg.text} ${e.link.url}`.trim(); }
      if (e.spot) {
        const spot = spotsByName.get(e.spot);
        if (spot) { msg.type = 'spot'; msg.spot = spot._id; msg._spotName = spot.name; } else if (!msg.text) continue;
      }
      if (e.pin) { msg.pinnedAt = new Date(t.getTime() + 60000); msg.pinnedBy = users[e.by]._id; }
      if (e.session) {
        const s = e.session;
        const spot = spotsByName.get(s.spot) || group._homeSpotDoc;
        if (!spot) continue;
        const startsAt = pacific(now, -s.day, s.time);
        const rsvp = (list, status) => (list || []).filter((i) => memberIdx.has(i)).map((i) => ({ user: users[i]._id, status, at: new Date(t.getTime() + r.int(5, 600) * 60000) }));
        const session = {
          _id: makeId(), group: group._id, spot: spot._id, startsAt, endsAt: new Date(startsAt.getTime() + (s.minutes || 120) * 60000), note: s.note || '',
          createdBy: users[e.by]._id, message: msg._id, rsvps: [...rsvp(s.going, 'going'), ...rsvp(s.maybe, 'maybe'), ...rsvp(s.no, 'no')].map((x) => ({ ...x, at: x.at > now ? now : x.at })),
          cancelledAt: null, remindedAt: startsAt < now ? new Date(startsAt.getTime() - 30 * 60000) : null, isDemo: true,
        };
        out.studySessions.push(session);
        msg.type = 'session';
        msg.session = session._id;
      }
      if (e.poll) {
        const p = e.poll;
        const options = p.options.map((o, i) => {
          const spot = o.spot ? spotsByName.get(o.spot) : null;
          return { id: `o${i + 1}`, text: o.text || spot?.name || '', spot: spot?._id || null, votes: [] };
        }).filter((o) => o.text);
        for (const [idx, who] of p.votes || []) if (options[idx]) options[idx].votes = who.filter((i) => memberIdx.has(i)).map((i) => users[i]._id);
        const poll = { _id: makeId(), group: group._id, question: p.question, options, multiple: !!p.multiple, closesAt: null, closedAt: null, createdBy: users[e.by]._id, message: msg._id, createdAt: t, isDemo: true };
        out.polls.push(poll);
        msg.type = 'poll';
        msg.poll = poll._id;
        msg._question = p.question;
      }
      if (e.id) labels.set(e.id, msg._id);
      msgs.push(msg);
    }
    return msgs;
  };

  const finish = (group, msgs, memberIdx, roles) => {
    const last = msgs[msgs.length - 1];
    if (last) {
      group.lastMessageAt = last.createdAt;
      group.lastMessage = { id: last._id, senderId: last.sender, type: last.type, preview: previewOf(last, last._spotName) };
    }
    const firstSeen = new Map();
    for (const m of msgs) {
      const who = m.system?.kind === 'joined' ? m.system.actor : m.system?.kind === 'added' ? m.system.target : null;
      if (who && !firstSeen.has(String(who))) firstSeen.set(String(who), m.createdAt);
    }
    const start = msgs[0]?.createdAt || new Date(now.getTime() - 14 * DAY);
    [...memberIdx].forEach((i, k) => {
      const joinedAt = firstSeen.get(String(users[i]._id)) || start;
      // Most people are caught up; a few have unread messages so the demo shows badges.
      const behind = k % 3 === 2 ? Math.min(msgs.length, r.int(2, 6)) : 0;
      const readMsg = msgs[msgs.length - 1 - behind] || null;
      out.groupMembers.push({
        _id: makeId(), group: group._id, user: users[i]._id, role: roles.get(i) || 'member', joinedAt,
        lastReadMessageId: readMsg?._id || null, lastReadAt: readMsg?.createdAt || joinedAt, notify: 'all', mutedUntil: null,
        pinned: false, sessionReminders: true, isDemo: true,
      });
    });
    for (const m of msgs) { delete m._preview; delete m._spotName; delete m._question; }
    out.messages.push(...msgs);
  };

  for (const g of DEMO_CHAT_GROUPS) {
    const home = spotsByName.get(g.spot) || null;
    const memberIdx = new Set(g.members.map(([i]) => i));
    const roles = new Map(g.members.map(([i, role]) => [i, role || 'member']));
    const group = {
      _id: makeId(), name: g.name, description: g.description, topic: g.topic, topicKey: topicKeyOf(g.topic),
      nameSearch: groupNameSearchOf(g), photo: { imageId: null, url: null, color: g.color, initials: initialsOf(g.name) },
      homeSpot: home?._id || null, privacy: g.privacy,
      permissions: { send: 'everyone', addMembers: g.privacy === 'public' ? 'everyone' : 'admins', editInfo: 'admins', pin: 'admins', createSessions: 'everyone' },
      allowInviteLinks: true, slowModeSec: 0, maxSize: 200, meets: g.meets, createdBy: users[g.members[0][0]]._id,
      isDirect: false, directKey: undefined, memberCount: memberIdx.size, lastMessageAt: null, lastMessage: null, isDemo: true,
    };
    group._homeSpotDoc = home;
    const msgs = playScript(group, g.script, memberIdx);
    group.createdAt = msgs[0]?.createdAt || new Date(now.getTime() - 14 * DAY);
    group.updatedAt = group.createdAt;
    delete group._homeSpotDoc;
    out.groups.push(group);
    finish(group, msgs, memberIdx, roles);
  }

  for (const dm of DEMO_DMS) {
    const [a, b] = dm.people;
    const memberIdx = new Set(dm.people);
    const group = {
      _id: makeId(), name: '', description: '', topic: '', topicKey: '', nameSearch: '', photo: { imageId: null, url: null, color: 'blue', initials: '' },
      homeSpot: null, privacy: 'private', permissions: { send: 'everyone', addMembers: 'admins', editInfo: 'admins', pin: 'everyone', createSessions: 'everyone' },
      allowInviteLinks: false, slowModeSec: 0, maxSize: 2, meets: [], createdBy: users[a]._id, isDirect: true,
      directKey: [String(users[a]._id), String(users[b]._id)].sort().join('_'), memberCount: 2, lastMessageAt: null, lastMessage: null, isDemo: true,
    };
    const msgs = playScript(group, dm.script, memberIdx);
    group.createdAt = msgs[0]?.createdAt || now;
    group.updatedAt = group.createdAt;
    out.groups.push(group);
    finish(group, msgs, memberIdx, new Map());
  }
  return out;
}

/** Writes what buildDemoGroups made. */
export async function insertDemoGroups(world) {
  await Group.insertMany(world.groups, { ordered: false });
  await Promise.all([
    GroupMember.insertMany(world.groupMembers, { ordered: false }),
    Message.insertMany(world.messages, { ordered: false }),
    StudySession.insertMany(world.studySessions, { ordered: false }),
    Poll.insertMany(world.polls, { ordered: false }),
  ]);
}

/**
 * Removes every demo group record, plus anything real students added to demo groups (their memberships,
 * messages, invites…), and demo students' traces in real groups. ids: demo user ids.
 */
export async function clearDemoGroups(ids = []) {
  const demoGroups = (await Group.find({ isDemo: true }, { _id: 1 }).lean()).map((g) => g._id);
  const inDemo = { group: { $in: demoGroups } };
  // Real groups demo students were added to: their member counts are fixed below.
  const touched = ids.length ? await GroupMember.distinct('group', { user: { $in: ids }, group: { $nin: demoGroups } }) : [];
  const results = await Promise.all([
    Group.deleteMany({ isDemo: true }),
    GroupMember.deleteMany({ $or: [{ isDemo: true }, inDemo, { user: { $in: ids } }] }),
    Message.deleteMany({ $or: [{ isDemo: true }, inDemo, { sender: { $in: ids } }] }),
    StudySession.deleteMany({ $or: [{ isDemo: true }, inDemo] }),
    Poll.deleteMany({ $or: [{ isDemo: true }, inDemo] }),
    Invite.deleteMany({ $or: [{ isDemo: true }, inDemo, { invitedUser: { $in: ids } }, { invitedBy: { $in: ids }, invitedUser: { $ne: null } }] }),
    JoinRequest.deleteMany({ $or: [{ isDemo: true }, inDemo, { user: { $in: ids } }] }),
    GroupBan.deleteMany({ $or: [{ isDemo: true }, inDemo, { user: { $in: ids } }] }),
    ChatFile.deleteMany({ $or: [{ isDemo: true }, inDemo] }),
  ]);
  if (ids.length) {
    await Promise.all([
      Message.updateMany({ 'reactions.users': { $in: ids } }, { $pull: { 'reactions.$[].users': { $in: ids } } }),
      Poll.updateMany({ 'options.votes': { $in: ids } }, { $pull: { 'options.$[].votes': { $in: ids } } }),
      StudySession.updateMany({ 'rsvps.user': { $in: ids } }, { $pull: { rsvps: { user: { $in: ids } } } }),
    ]);
    for (const g of touched) {
      const n = await GroupMember.countDocuments({ group: g });
      await Group.updateOne({ _id: g }, { $set: { memberCount: n } });
    }
  }
  return { groups: results[0].deletedCount, messages: results[2].deletedCount };
}
