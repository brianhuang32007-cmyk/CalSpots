import mongoose from 'mongoose';
import { SOURCE_OFFICIAL } from '../../../shared/spotSource.js';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Thread, Comment, Vote, Report, PostMedia, SpotEdit } from '../models/Post.js';
import { insertSaves, deleteSavesWhere } from '../lib/saves.js';
import { hotScore, normalizeClassTag } from '../lib/posts.js';
import { childPath, wilsonLowerBound, controversy } from '../discuss/contract.js';

/*
 * Demo discussion: about 30 threads across every topic, some linked to seed spots, some anonymous, some
 * class-tagged, with comment chains (one deep enough for "Continue this thread"), votes and a few saves.
 * Every record is isDemo: true. Authors are the demo students (User.isDemo), found by first name; spots
 * are the seed spots, found by exact name (a missing spot is just not linked).
 *
 *   await seedPosts(world)  // after the demo users are inserted. world is optional: { now } is read from it.
 *   await clearPosts()      // before the demo users are deleted (it also looks up their ids).
 */

const HOUR = 60 * 60 * 1000;

/** Small deterministic generator so the same seed gives the same votes. */
function rng(seed = 11) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (a, b) => a + Math.floor(next() * (b - a + 1)), chance: (p) => next() < p };
}

// c(by, text, replies?, extra?) — a comment. by: a demo student's first name, or 'OP' (the thread's poster).
const c = (by, text, replies = [], extra = {}) => ({ by, text, replies, ...extra });

export const DEMO_THREADS = [
  {
    by: 'Maya', topic: 'looking', hours: 3, votes: 14, title: 'Silent spot with outlets near the Life Sciences Building?',
    body: 'I have a 3 hour gap between labs on Tuesdays. Bio library fills up by noon. Anywhere else close by that is actually silent and has outlets?',
    spots: ['Bioscience & Natural Resources Library'],
    comments: [
      c('Omar', 'Second floor of the Bio library, the carrels along the back wall. Outlets under every desk and nobody talks.', [
        c('Maya', 'The ones by the stairs? Those were all taken when I went at 12:30.', [
          c('Omar', 'Further back, past the periodicals. People miss them.'),
        ]),
      ]),
      c('Kwame', 'Not silent but the Social Research Library is a 5 minute walk and always has seats.'),
    ],
  },
  {
    by: 'Ethan', topic: 'late_night', hours: 7, votes: 22, title: 'What is still open after midnight during dead week?',
    body: 'Moffitt used to be 24 hours during finals. Is that still a thing? Need somewhere that is not my dorm.',
    spots: ['Moffitt Library, 4th floor'],
    comments: [
      c('Jordan', 'Last year Moffitt stayed open really late during RRR week. Check the library hours page though, it changes every term.', [
        c('Ethan', 'Good to know, thanks.'),
        c('Grace', 'The 4th floor gets loud around 2am when the group study people show up. 5th floor is better then.', [
          c('Jordan', 'Fair. 5th floor has fewer outlets though.', [
            c('Grace', 'Bring an extension cord. Nobody minds if you share it.', [
              c('Ethan', 'Big brain. Buying one today.'),
            ]),
          ]),
        ]),
      ]),
      c('Hana', 'Wurster is open late if you have card access through CED. Studio floors are loud but the 2nd floor lounge is fine.'),
    ],
  },
  {
    by: 'Sofia', topic: 'finals', hours: 20, votes: 31, classTag: 'ECON 101A', title: 'ECON 101A final study group, Gardner level C?',
    body: 'Looking for 3 or 4 people to go over problem sets before the final. Thinking Thursday and Sunday afternoons at Main Stacks.\n\n- bring your own practice exams\n- we split topics and teach each other',
    spots: ['Gardner Main Stacks, level C'],
    comments: [
      c('Aaliyah', 'In. Thursday works better for me than Sunday.', [
        c('Sofia', 'Thursday at 2 then. I will grab one of the big tables near the elevator.'),
      ]),
      c('Grace', 'Can I join for the Sunday one? I am weak on game theory.'),
      c('Fatima', 'Group study rooms in Main Stacks can be booked online, worth doing since the tables fill up fast in finals.'),
    ],
  },
  {
    by: 'Mateo', topic: 'review', hours: 30, votes: 9, title: 'Free Speech Movement Café is underrated for group work',
    body: 'Went there with my media studies group yesterday. **Big tables, decent coffee, nobody shushes you.** Wifi held up for four people on Zoom. Only downside is it closes kind of early.',
    spots: ['Free Speech Movement Café'],
    comments: [
      c('Isabella', 'Agree. The outlets along the window wall are the move.'),
      c('Chloe', 'It gets very loud at lunch though. Before 11 or after 2 is best.', [
        c('Mateo', 'True, we went around 3.'),
      ]),
    ],
  },
  {
    by: 'Grace', topic: 'questions', hours: 5, votes: 6, title: 'Do you need a Cal ID to get into the East Asian Library at night?',
    body: 'Went at 8pm and someone at the desk asked for ID. Is that always the case after a certain time?',
    spots: ['C.V. Starr East Asian Library'],
    comments: [
      c('Emily', 'I think they check after 5 on weekdays. I have never been asked in the morning.'),
    ],
  },
  {
    by: 'Lucas', topic: 'group_study', hours: 26, votes: 12, classTag: 'ME 40', title: 'ME 40 thermo problem session, Kresge Wednesday nights',
    body: 'A few of us have been meeting at Kresge on Wednesdays around 7. Anyone in ME 40 is welcome. We take the tables on the main floor by the windows.',
    spots: ['Engineering & Mathematical Sciences Library'],
    comments: [
      c('Ryan', 'Is this the Tuesday/Thursday lecture or the other one?', [
        c('Lucas', 'Either. The problem sets are the same.'),
      ]),
      c('Noah', 'Not in ME 40 but I am at Kresge most Wednesdays. The study rooms upstairs are bookable if you need a whiteboard.'),
    ],
  },
  {
    by: 'Chloe', topic: 'lost_found', hours: 9, votes: 4, title: 'Found: navy Hydro Flask at Morrison Library',
    body: 'Left on the table by the fireplace around 4pm today. Has a Yosemite sticker on it. I gave it to the front desk.',
    spots: ['Morrison Library'], location: { lat: 37.8723, lng: -122.2594, label: 'Morrison Library, by the fireplace' },
    comments: [
      c('Aaliyah', 'Not mine but bless you for turning it in.'),
    ],
  },
  {
    by: 'Priya', topic: 'review', hours: 44, votes: 17, title: 'CITRIS (Sutardja Dai) after 6pm is a hidden gem',
    body: 'Lobby tables empty out after 6. Plenty of outlets, decent wifi, and the café is right there until it closes. You can talk at a normal volume.',
    spots: ['Sutardja Dai Hall (CITRIS)'],
    comments: [
      c('Ethan', 'Been going there for two years. Please stop telling people.', [
        c('Priya', 'Sorry. The secret is out.'),
      ]),
      c('Jordan', 'Is the building open to everyone or do you need card access?', [
        c('Priya', 'Lobby and the first floor are open until late. The upper floors need access.'),
      ]),
    ],
  },
  {
    by: 'Emily', topic: 'late_night', hours: 50, votes: 11, anonymous: true, title: 'Boba places that let you sit for hours?',
    body: 'I study better with a drink and some background noise. Which boba shops are fine with you staying 3+ hours? I always buy something.',
    spots: ['Asha Tea House', 'Sharetea', 'Yi Fang Taiwan Fruit Tea'],
    comments: [
      c('Grace', 'Sharetea is chill about it. Asha is smaller and feels busier, I would not stay long there on a weekend.'),
      c('OP', 'Thanks, will try Sharetea this week.', [], { anonymous: true }),
      c('Isabella', 'Yi Fang has like four tables total so probably not.'),
    ],
  },
  {
    by: 'Daniel', topic: 'group_study', hours: 33, votes: 8, classTag: 'UGBA 10', title: 'UGBA 10 midterm review at Chou Hall',
    body: 'Booked a room in Chou for Sunday 1 to 4pm. Room fits 8. Reply if you want in, first come first served.',
    spots: ['Chou Hall'],
    comments: [
      c('Kwame', 'Can I bring a friend who is not in Haas?', [
        c('Daniel', 'Sure, as long as they are in the class.'),
      ]),
    ],
  },
  {
    by: 'Hana', topic: 'review', hours: 70, votes: 13, title: 'Environmental Design Library: quiet, gorgeous, and almost never full',
    body: 'If you need light and quiet this is it. The reading area on the main floor has huge windows. Outlets are limited, so come charged.',
    spots: ['Environmental Design Library'],
    comments: [
      c('Leo', 'Big plus one. The architecture books make good procrastination material though.'),
      c('Chloe', 'How strict are they about food?', [
        c('Hana', 'Covered drinks are fine. I have not seen anyone eat there.'),
      ]),
    ],
  },
  {
    by: 'Noah', topic: 'questions', hours: 12, votes: 3, classTag: 'PHYSICS 7B', title: 'Physics 7B: anyone know where the GSI office hours moved?',
    body: 'The room on the syllabus was locked yesterday. Did they move to the physics library?',
    spots: ['Chemistry, Astronomy & Physics Library'],
    comments: [
      c('Omar', 'They posted on Ed that it moved to the basement of LeConte for the rest of the term.'),
    ],
  },
  {
    by: 'Isabella', topic: 'general', hours: 15, votes: 19, title: 'Studying outside while it is still sunny: where?',
    body: 'Memorial Glade is great until the frisbee people show up. Any calmer places outside with some shade?',
    spots: ['Memorial Glade', 'Faculty Glade'],
    comments: [
      c('Leo', 'Cherry Tree Grove. Quiet, shady, and nobody plays frisbee there.', [
        c('Isabella', 'Never heard of it, where is it exactly?', [
          c('Leo', 'Near the Bioscience building, toward Oxford. Look for the bench under the trees.'),
        ]),
      ]),
      c('Mateo', 'Faculty Glade in the morning is perfect. After 1 it is all sun.'),
    ],
  },
  {
    by: 'Kwame', topic: 'looking', hours: 22, votes: 5, title: 'Somewhere with a printer and seats near MLK?',
    body: 'Need to print a 30 page reading and then actually read it. Is there anywhere in the student union with both?',
    spots: ['Martin Luther King Jr. Student Union'],
    comments: [
      c('Jordan', 'Moffitt has printers on the 3rd floor and you can sit right there. MLK seats are mostly taken at lunch.'),
    ],
  },
  {
    by: 'Aaliyah', topic: 'finals', hours: 60, votes: 27, title: 'Doe North Reading Room during finals: what time do you need to get there?',
    body: 'Every time I show up after 10am every table is taken. Is it worth getting there at opening?',
    spots: ['Doe Library North Reading Room'],
    comments: [
      c('Fatima', 'Opening or right after. By 9:30 the window tables are gone.', [
        c('Aaliyah', 'Painful but okay.'),
      ]),
      c('Maya', 'Afternoons get better around 4 when people leave for dinner. Worth trying then.'),
      c('Sofia', 'Honestly Gardner level C is less crowded and almost as quiet.'),
    ],
  },
  {
    by: 'Ryan', topic: 'late_night', hours: 80, votes: 7, title: 'Earth Sciences & Map Library is the quietest place on campus',
    body: 'I have been there 5 times this month and never heard anyone speak. Closes earlier than Moffitt, but for a few hours of reading it is unbeatable.',
    spots: ['Earth Sciences & Map Library'],
    comments: [
      c('Noah', 'Can confirm. Even the printer is quiet there.'),
    ],
  },
  {
    by: 'Jordan', topic: 'questions', hours: 2, votes: 2, classTag: 'DATA C100', title: 'Data 100 people: where do you work on projects with a partner?',
    body: 'Libraries are too quiet for talking through code, cafés are too loud. What is the middle ground?',
    comments: [
      c('Priya', 'Sutardja Dai lobby. You can talk, and there is room to spread out a laptop and notes.'),
      c('Ethan', 'Soda Hall 2nd floor has open tables. Mostly CS people talking through code anyway.'),
    ],
  },
  {
    by: 'Fatima', topic: 'questions', hours: 100, votes: 10, title: 'Has anyone studied at the Berkeley Law Library as an undergrad?',
    body: 'I heard parts of it are open to undergrads during the day. Anyone tried? It looks very quiet and the chairs look like the best on campus.',
    spots: ['Berkeley Law Library'],
    comments: [
      c('Aaliyah', 'I always assumed it was law students only.', [
        c('Fatima', 'Going to ask at the front desk tomorrow and report back.'),
      ]),
    ],
  },
  {
    by: 'Leo', topic: 'general', hours: 140, votes: 6, title: 'Coworking spaces downtown that give student discounts?',
    body: 'Thinking of getting a day pass somewhere downtown for a long writing day. Anyone tried NextSpace?',
    spots: ['NextSpace Berkeley'],
    comments: [
      c('Daniel', 'They had a student rate last semester, ask at the desk. Worth it for a full day.'),
    ],
  },
  {
    by: 'Omar', topic: 'looking', hours: 36, votes: 4, anonymous: true, title: 'Places where it is okay to take a quick nap between classes?',
    body: 'I commute and have a long gap on Mondays. Is there anywhere with couches where nobody will judge?',
    comments: [
      c('Kwame', 'MLK upper floors have couches. Plenty of people sleeping there at any given time.'),
      c('Hana', 'Wurster lounge couches too, but they are always occupied.'),
      c('OP', 'Thank you, MLK it is.', [], { anonymous: true }),
    ],
  },
  {
    by: 'Chloe', topic: 'review', hours: 52, votes: 15, title: 'Blue Bottle vs Goldie’s for a long reading session',
    body: 'Tried both this week. Goldie’s had more seats and outlets, Blue Bottle had better light and was quieter. Neither loves you staying past 2 hours on weekends.',
    spots: ['Blue Bottle Coffee', 'Goldie’s Coffee'],
    comments: [
      c('Mateo', 'Goldie’s for me, I need outlets more than vibes.'),
      c('Sofia', 'Caffe Strada beats both for staying all day, if you can find a seat.', [
        c('Chloe', 'That is a big if.'),
      ]),
    ],
  },
  {
    by: 'Sofia', topic: 'general', hours: 4, votes: 3, title: 'How do you all stay off your phone at the library?',
    body: 'I keep opening my phone every 5 minutes. What actually works for you?',
    comments: [
      c('Maya', 'Phone in my backpack, backpack on the floor. Slightly annoying to get to and that is enough.'),
      c('Noah', 'Pomodoro. 50 minutes on, 10 off, phone only during the 10.', [
        c('Sofia', 'I tried 25/5 and it felt too short. Will try 50.'),
      ]),
      c('Lucas', 'Study with a friend who will roast you for it.'),
    ],
  },
  {
    by: 'Ethan', topic: 'questions', hours: 90, votes: 5, classTag: 'CS 61B', title: 'Is the Soda Hall basement open to non-EECS students?',
    body: 'A friend in 61B wants to come to the lab with me. Does she need card access?',
    spots: ['Soda Hall'],
    comments: [
      c('Priya', 'Doors need card access after hours. During the day the main entrance is open.'),
    ],
  },
  {
    by: 'Lucas', topic: 'lost_found', hours: 18, votes: 2, title: 'Lost: TI-84 calculator in Hearst Mining Building',
    body: 'Black TI-84 with my initials LM on the back in silver marker. Probably left in the atrium on Tuesday. Reward is a boba of your choice.',
    spots: ['Hearst Memorial Mining Building'],
    comments: [],
  },
  {
    by: 'Grace', topic: 'finals', hours: 28, votes: 9, classTag: 'STAT 134', title: 'STAT 134 final: who wants to do practice exams together?',
    body: 'I have 4 old finals. Planning to do one each evening next week at Moffitt 4th floor, 7pm. Come for one or all.',
    spots: ['Moffitt Library, 4th floor'],
    comments: [
      c('Jordan', 'Monday and Wednesday for me.'),
      c('Sofia', 'Do you have solutions for the 2023 one?', [
        c('Grace', 'Partial ones. We can fill in the rest together.'),
      ]),
    ],
  },
  {
    by: 'Jordan', topic: 'review', hours: 75, votes: 8, title: 'Golden Bear Café upstairs seating is a decent backup',
    body: 'When everything else is full the seats upstairs in Golden Bear usually have room. Loud at lunch, fine after 2.',
    spots: ['Golden Bear Café'],
    comments: [
      c('Mateo', 'And you can get food without leaving. Underrated.'),
    ],
  },
  {
    by: 'Daniel', topic: 'looking', hours: 110, votes: 6, title: 'Quiet place to take a video interview on campus?',
    body: 'Have a 45 minute interview next week. Where can I get a quiet room with good wifi?',
    spots: ['Thomas J. Long Business Library'],
    comments: [
      c('Fatima', 'Book a group study room in any library for an hour. Main Stacks and Moffitt both have them.'),
      c('Priya', 'Career Center has interview rooms you can book too.'),
    ],
  },
  {
    by: 'Kwame', topic: 'group_study', hours: 130, votes: 4, classTag: 'PH 150A', title: 'PH 150A study group, Mondays at the Social Research Library',
    body: 'We meet Monday afternoons. Mostly going over readings and the weekly quiz. Small group, very low key.',
    spots: ['Social Research Library'],
    comments: [
      c('Maya', 'Is it okay to join halfway through the semester?', [
        c('Kwame', 'Of course. Come by next Monday.'),
      ]),
    ],
  },
  {
    by: 'Emily', topic: 'late_night', hours: 40, votes: 10, title: 'Sweetheart Cafe late night study session tonight?',
    body: 'Going around 8 with a psych 1 problem set. Anyone else around? We can share a table.',
    spots: ['Sweetheart Cafe'],
    comments: [
      c('Isabella', 'Might stop by around 9.'),
    ],
  },
  {
    by: 'Aaliyah', topic: 'questions', hours: 160, votes: 7, anonymous: true, title: 'Is it weird to study at a library alone on a Friday night?',
    body: 'Everyone in my hall goes out and I would rather get ahead on reading. Am I the only one?',
    comments: [
      c('Noah', 'Not weird at all. Friday nights are the best time, the place is empty.'),
      c('Hana', 'Half of Wurster is there on Friday nights. You are in good company.'),
      c('OP', 'This made me feel better, thank you.', [], { anonymous: true }),
    ],
  },
];

/** Inserts the demo threads, comments, votes and saves. Returns counts. */
export async function seedPosts(world = {}, { seed = 11 } = {}) {
  const now = world?.now instanceof Date ? world.now : new Date();
  const r = rng(seed);
  const users = await User.find({ isDemo: true }, { firstName: 1, username: 1 }).sort({ createdAt: 1, _id: 1 }).lean();
  if (!users.length) return { threads: 0, comments: 0, votes: 0, saves: 0 };
  const spots = await Spot.find({ source: SOURCE_OFFICIAL }, { name: 1 }).lean();
  const spotByName = new Map(spots.map((s) => [s.name, s._id]));
  const byFirst = new Map(users.map((u) => [u.firstName, u]));
  let fallback = 0;
  const person = (first) => byFirst.get(first) || users[(fallback++) % users.length];
  const oid = () => new mongoose.Types.ObjectId();

  const threads = [];
  const comments = [];
  const votes = [];
  const saves = [];

  DEMO_THREADS.forEach((d) => {
    const op = person(d.by);
    const createdAt = new Date(now.getTime() - d.hours * HOUR - r.int(0, 50) * 60000);
    const thread = {
      _id: oid(), title: d.title, body: d.body || '', topic: d.topic, ...normalizeClassTag(d.classTag || ''),
      spots: (d.spots || []).map((n) => spotByName.get(n)).filter(Boolean).slice(0, 3),
      photos: [], location: d.location || null, author: op._id, isAnonymous: !!d.anonymous,
      status: 'active', isDemo: true, createdAt, updatedAt: createdAt,
    };

    // Comments: each a little after its parent.
    let clock = createdAt.getTime();
    const span = Math.max(d.hours * HOUR - 10 * 60000, 60 * 60000);
    const step = () => { clock = Math.min(clock + r.int(4, 90) * 60000, createdAt.getTime() + span); return new Date(clock); };
    const add = (node, replyTo, depth) => {
      const author = node.by === 'OP' ? op : person(node.by);
      const at = step();
      const id = oid();
      const doc = {
        _id: id, parentType: 'thread', parentId: thread._id, post: thread._id, replyTo, parent: replyTo,
        path: childPath(replyTo ? comments.find((x) => x._id.equals(replyTo)).path : '', id), depth: Math.min(depth, 2), author: author._id,
        isAnonymous: node.by === 'OP' && !!d.anonymous && !!node.anonymous, text: node.text, mentions: [],
        upvotes: 0, downvotes: 0, score: 0, status: 'active', isDemo: true, createdAt: at, updatedAt: at,
      };
      // A few upvotes on comments (never by the commenter).
      const ups = r.int(0, Math.min(8, users.length - 1));
      const voters = users.filter((u) => !u._id.equals(author._id)).sort(() => r.next() - 0.5).slice(0, ups);
      voters.forEach((u) => votes.push({ user: u._id, targetType: 'comment', targetId: doc._id, value: 1, isDemo: true, createdAt: at, updatedAt: at }));
      doc.upvotes = voters.length;
      doc.score = voters.length;
      doc.bestScore = wilsonLowerBound(doc.upvotes, 0);
      comments.push(doc);
      (node.replies || []).forEach((child) => add(child, doc._id, depth + 1));
    };
    (d.comments || []).forEach((node) => add(node, null, 0));
    thread.commentCount = comments.filter((x) => x.parentId.equals(thread._id)).length;

    // Thread votes: mostly up, a couple down.
    const pool = users.filter((u) => !u._id.equals(op._id)).sort(() => r.next() - 0.5);
    const ups = Math.min(d.votes || 0, pool.length);
    const downs = Math.min(r.int(0, 2), Math.max(pool.length - ups, 0));
    pool.slice(0, ups).forEach((u) => votes.push({ user: u._id, targetType: 'thread', targetId: thread._id, value: 1, isDemo: true, createdAt, updatedAt: createdAt }));
    pool.slice(ups, ups + downs).forEach((u) => votes.push({ user: u._id, targetType: 'thread', targetId: thread._id, value: -1, isDemo: true, createdAt, updatedAt: createdAt }));
    thread.upvotes = ups;
    thread.downvotes = downs;
    thread.score = ups - downs;
    thread.hotScore = hotScore(thread.score, createdAt);
    thread.lastActivityAt = comments.filter((x) => x.parentId.equals(thread._id)).reduce((m, x) => (x.createdAt > m ? x.createdAt : m), createdAt);
    threads.push(thread);

    if (r.chance(0.3)) {
      const saver = pool[pool.length - 1];
      if (saver) saves.push({ user: saver._id, thread: thread._id, isDemo: true, createdAt, updatedAt: createdAt });
    }
  });

  await Thread.insertMany(threads, { ordered: false });
  await Comment.insertMany(comments, { ordered: false });
  for (let i = 0; i < votes.length; i += 1000) await Vote.insertMany(votes.slice(i, i + 1000), { ordered: false });
  if (saves.length) await insertSaves(saves.map((s) => ({ user: s.user, targetType: 'post', target: s.thread, isDemo: true, createdAt: s.createdAt, updatedAt: s.updatedAt })));
  return { threads: threads.length, comments: comments.length, votes: votes.length, saves: saves.length };
}

/**
 * Removes demo posts and anything demo students did on posts (comments, votes, reports, saves, photos),
 * plus every comment, vote, save and report attached to a demo thread. Real students' own threads stay.
 */
export async function clearPosts() {
  const demoUsers = (await User.find({ isDemo: true }, { _id: 1 }).lean()).map((u) => u._id);
  const demoThreads = (await Thread.find({ $or: [{ isDemo: true }, { author: { $in: demoUsers } }] }, { _id: 1 }).lean()).map((t) => t._id);
  const demoComments = (await Comment.find({ $or: [{ isDemo: true }, { author: { $in: demoUsers } }, { parentType: 'thread', parentId: { $in: demoThreads } }] }, { _id: 1 }).lean()).map((x) => x._id);
  // Real threads and comments that demo students commented on or voted on: their counts are fixed afterwards.
  const realThreadsTouched = await Comment.distinct('parentId', { parentType: 'thread', author: { $in: demoUsers }, parentId: { $nin: demoThreads } });
  const touchedTargets = await Vote.find({ user: { $in: demoUsers } }, { targetType: 1, targetId: 1 }).lean();
  const [threads, comments, votes, reports, saves] = await Promise.all([
    Thread.deleteMany({ _id: { $in: demoThreads } }),
    Comment.deleteMany({ _id: { $in: demoComments } }),
    Vote.deleteMany({ $or: [{ isDemo: true }, { user: { $in: demoUsers } }, { targetType: 'thread', targetId: { $in: demoThreads } }, { targetType: 'comment', targetId: { $in: demoComments } }] }),
    Report.deleteMany({ $or: [{ isDemo: true }, { reporter: { $in: demoUsers } }, { targetType: 'thread', targetId: { $in: demoThreads } }, { targetType: 'comment', targetId: { $in: demoComments } }] }),
    deleteSavesWhere({ $or: [
      { targetType: { $in: ['post', 'comment'] }, $or: [{ isDemo: true }, { user: { $in: demoUsers } }] },
      { targetType: 'post', target: { $in: demoThreads } }, { targetType: 'comment', target: { $in: demoComments } },
    ] }).then((deletedCount) => ({ deletedCount })),
    PostMedia.deleteMany({ $or: [{ isDemo: true }, { owner: { $in: demoUsers } }] }),
    SpotEdit.deleteMany({ $or: [{ isDemo: true }, { user: { $in: demoUsers } }] }),
  ]);
  await repairCounts(realThreadsTouched, touchedTargets);
  return { threads: threads.deletedCount, comments: comments.deletedCount, votes: votes.deletedCount, reports: reports.deletedCount, saves: saves.deletedCount };
}

/** Re-counts comments and votes on real threads / comments after demo activity on them was removed. */
async function repairCounts(threadIds, voteTargets) {
  for (const id of threadIds) {
    const n = await Comment.countDocuments({ parentType: 'thread', parentId: id, status: 'active' });
    await Thread.updateOne({ _id: id }, { $set: { commentCount: n } });
  }
  const seen = new Set();
  for (const { targetType, targetId } of voteTargets) {
    const key = `${targetType}:${targetId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const Model = targetType === 'thread' ? Thread : Comment;
    const doc = await Model.findById(targetId, { createdAt: 1 }).lean();
    if (!doc) continue;
    const [up, down] = await Promise.all([1, -1].map((value) => Vote.countDocuments({ targetType, targetId, value })));
    const set = { upvotes: up, downvotes: down, score: up - down };
    if (targetType === 'thread') set.hotScore = hotScore(up - down, doc.createdAt);
    else { set.bestScore = wilsonLowerBound(up, down); set.controversy = controversy(up, down); }
    await Model.updateOne({ _id: targetId }, { $set: set });
  }
}
