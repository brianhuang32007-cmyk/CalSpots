/**
 * Demo students for Discover while CalSpots has no real users yet. Fictional people; every record
 * made from them is marked isDemo: true (see generate.js) and removed by `npm run clear:demo`.
 *
 * style: what they tend to pick. likes: seed spot names they return to (exact names from seed.js).
 * circle: friend groups (people in the same circle become friends, plus a few cross-links).
 */
export const DEMO_PEOPLE = [
  { first: 'Maya', last: 'Okafor', major: 'Molecular & Cell Biology', year: 2028, residence: 'Unit 2', color: 'teal', circle: 'bio', style: { spotTypes: ['library'], lookFor: ['quiet', 'outlets'], times: ['morning', 'afternoon'], mode: 'solo', noise: 'silent' }, likes: ['Bioscience & Natural Resources Library', 'Gardner Main Stacks, level C', 'Doe Library North Reading Room'] },
  { first: 'Ethan', last: 'Nguyen', major: 'Computer Science', year: 2027, residence: 'Southside', color: 'blue', circle: 'cs', style: { spotTypes: ['lounge', 'library'], lookFor: ['outlets', 'wifi', 'late'], times: ['evening', 'late_night'], mode: 'both', noise: 'background' }, likes: ['Soda Hall', 'Sutardja Dai Hall (CITRIS)', 'Kresge Engineering Library'] },
  { first: 'Sofia', last: 'Ramírez', major: 'Economics', year: 2027, residence: 'Unit 3', color: 'rose', circle: 'econ', style: { spotTypes: ['library', 'cafe'], lookFor: ['quiet', 'wifi'], times: ['afternoon', 'evening'], mode: 'group', noise: 'low' }, likes: ['Gardner Main Stacks, level C', 'Caffe Strada', 'Moffitt Library, 4th floor'] },
  { first: 'Jordan', last: 'Lee', major: 'Data Science', year: 2028, residence: 'Unit 1', color: 'purple', circle: 'cs', style: { spotTypes: ['library', 'lounge'], lookFor: ['outlets', 'group'], times: ['evening'], mode: 'group', noise: 'background' }, likes: ['Moffitt Library, 4th floor', 'Free Speech Movement Café', 'Kresge Engineering Library'] },
  { first: 'Priya', last: 'Shah', major: 'Electrical Engineering & Computer Sciences', year: 2026, residence: 'Northside', color: 'gold', circle: 'cs', style: { spotTypes: ['lounge', 'cafe'], lookFor: ['outlets', 'wifi'], times: ['morning', 'evening'], mode: 'both', noise: 'background' }, likes: ['Sutardja Dai Hall (CITRIS)', 'Qualcomm Cafe', 'Jacobs Hall'] },
  { first: 'Daniel', last: 'Kim', major: 'Business Administration', year: 2026, residence: 'Downtown', color: 'slate', circle: 'haas', style: { spotTypes: ['cafe', 'lounge'], lookFor: ['wifi', 'group'], times: ['morning', 'afternoon'], mode: 'group', noise: 'background' }, likes: ['Chou Hall', 'Thomas J. Long Business Library', 'Caffe Strada'] },
  { first: 'Aaliyah', last: 'Johnson', major: 'Political Science', year: 2027, residence: 'Unit 3', color: 'coral', circle: 'econ', style: { spotTypes: ['library'], lookFor: ['quiet'], times: ['afternoon'], mode: 'solo', noise: 'silent' }, likes: ['Doe Library North Reading Room', 'Morrison Library', 'Bancroft Library Reading Room'] },
  { first: 'Lucas', last: 'Martin', major: 'Mechanical Engineering', year: 2028, residence: 'Unit 2', color: 'green', circle: 'eng', style: { spotTypes: ['library', 'lounge'], lookFor: ['outlets', 'group'], times: ['evening', 'late_night'], mode: 'group', noise: 'background' }, likes: ['Kresge Engineering Library', 'Jacobs Hall', 'Hearst Memorial Mining Building'] },
  { first: 'Hana', last: 'Tanaka', major: 'Architecture', year: 2027, residence: 'Elmwood', color: 'teal', circle: 'design', style: { spotTypes: ['lounge', 'cafe'], lookFor: ['outlets', 'late'], times: ['late_night', 'evening'], mode: 'solo', noise: 'background' }, likes: ['Wurster Hall, 2nd floor lounge', 'Environmental Design Library', 'Victory Point Café'] },
  { first: 'Omar', last: 'Haddad', major: 'Chemistry', year: 2026, residence: 'Clark Kerr', color: 'blue', circle: 'bio', style: { spotTypes: ['library', 'cafe'], lookFor: ['quiet'], times: ['morning'], mode: 'solo', noise: 'low' }, likes: ['Chemistry, Astronomy & Physics Library', 'The Coffee Lab', 'Doe Library North Reading Room'] },
  { first: 'Grace', last: 'Chen', major: 'Statistics', year: 2028, residence: 'Unit 1', color: 'purple', circle: 'econ', style: { spotTypes: ['library', 'tea'], lookFor: ['quiet', 'late'], times: ['evening', 'late_night'], mode: 'both', noise: 'low' }, likes: ['Moffitt Library, 4th floor', 'Sharetea', 'C.V. Starr East Asian Library'] },
  { first: 'Mateo', last: 'Silva', major: 'Media Studies', year: 2027, residence: 'Foothill', color: 'gold', circle: 'social', style: { spotTypes: ['cafe', 'outdoor'], lookFor: ['wifi', 'group'], times: ['afternoon'], mode: 'group', noise: 'background' }, likes: ['Golden Bear Café', 'Memorial Glade', 'Equator Coffee'] },
  { first: 'Chloe', last: 'Dubois', major: 'English', year: 2026, residence: 'Southside', color: 'rose', circle: 'social', style: { spotTypes: ['cafe', 'library'], lookFor: ['quiet'], times: ['morning', 'afternoon'], mode: 'solo', noise: 'low' }, likes: ['Morrison Library', 'Blue Bottle Coffee', 'Berkeley Public Library, Central'] },
  { first: 'Ryan', last: 'O’Connor', major: 'Civil Engineering', year: 2027, residence: 'Northside', color: 'green', circle: 'eng', style: { spotTypes: ['library'], lookFor: ['outlets', 'late'], times: ['late_night'], mode: 'solo', noise: 'low' }, likes: ['Kresge Engineering Library', 'Earth Sciences & Map Library', 'Roast & Toast Cafe'] },
  { first: 'Isabella', last: 'Rossi', major: 'Cognitive Science', year: 2028, residence: 'Foothill', color: 'coral', circle: 'social', style: { spotTypes: ['outdoor', 'cafe'], lookFor: ['group'], times: ['afternoon'], mode: 'group', noise: 'background' }, likes: ['Faculty Glade', 'Free Speech Movement Café', 'Lower Sproul Plaza'] },
  { first: 'Kwame', last: 'Mensah', major: 'Public Health', year: 2026, residence: 'Oakland', color: 'slate', circle: 'bio', style: { spotTypes: ['library', 'student_center'], lookFor: ['wifi', 'outlets'], times: ['afternoon', 'evening'], mode: 'both', noise: 'low' }, likes: ['Martin Luther King Jr. Student Union', 'Moffitt Library, 4th floor', 'Social Research Library'] },
  { first: 'Emily', last: 'Park', major: 'Psychology', year: 2028, residence: 'Unit 2', color: 'teal', circle: 'social', style: { spotTypes: ['tea', 'cafe'], lookFor: ['late', 'group'], times: ['late_night'], mode: 'group', noise: 'background' }, likes: ['Sweetheart Cafe', 'Asha Tea House', 'Yi Fang Taiwan Fruit Tea'] },
  { first: 'Noah', last: 'Goldberg', major: 'Physics', year: 2027, residence: 'Southside', color: 'blue', circle: 'eng', style: { spotTypes: ['library'], lookFor: ['quiet'], times: ['morning', 'late_night'], mode: 'solo', noise: 'silent' }, likes: ['Chemistry, Astronomy & Physics Library', 'Gardner Main Stacks, level C', 'Hearst Memorial Mining Building'] },
  { first: 'Fatima', last: 'Zahra', major: 'Legal Studies', year: 2026, residence: 'Northside', color: 'purple', circle: 'econ', style: { spotTypes: ['library', 'cafe'], lookFor: ['quiet', 'wifi'], times: ['morning', 'afternoon'], mode: 'solo', noise: 'silent' }, likes: ['Berkeley Law Library', 'Café Zeb', 'Doe Library North Reading Room'] },
  { first: 'Leo', last: 'Andersson', major: 'Environmental Science', year: 2028, residence: 'Unit 3', color: 'green', circle: 'design', style: { spotTypes: ['outdoor', 'coworking'], lookFor: ['quiet', 'wifi'], times: ['morning'], mode: 'solo', noise: 'low' }, likes: ['Cherry Tree Grove', 'Faculty Glade', 'Impact Hub Berkeley'] },
];

/** Study groups that meet at seed spots. day: 0 = Sunday. Members are indexes into DEMO_PEOPLE. */
export const DEMO_GROUPS = [
  { name: 'ECON 101A study group', course: 'ECON 101A', spot: 'Gardner Main Stacks, level C', meets: [{ day: 2, time: '19:00', minutes: 120 }], members: [2, 6, 10, 18, 3] },
  { name: 'CS 61B midterm prep', course: 'COMPSCI 61B', spot: 'Soda Hall', meets: [{ day: 4, time: '18:00', minutes: 150 }, { day: 0, time: '15:00', minutes: 120 }], members: [1, 3, 4, 7, 13] },
  { name: 'MCB 102 problem sets', course: 'MCB 102', spot: 'Bioscience & Natural Resources Library', meets: [{ day: 1, time: '17:00', minutes: 120 }], members: [0, 9, 15, 17] },
  { name: 'Data 100 project team', course: 'DATA C100', spot: 'Moffitt Library, 4th floor', meets: [{ day: 3, time: '20:00', minutes: 120 }], members: [3, 10, 15, 11, 1, 14] },
];

/** Short review lines by mood; generate.js picks ones that fit the spot's category and rating. */
export const REVIEW_LINES = {
  library: {
    high: ['Silent and easy to focus. My go-to before midterms.', 'Plenty of outlets if you get here before 11.', 'Big tables, good light, nobody talking.', 'Best place on campus for a long reading day.', 'Quiet enough that I actually finish problem sets here.'],
    mid: ['Good once you find a seat, but it fills up by noon.', 'Quiet, though the wifi drops on the lower floors.', 'Fine for a couple of hours. Chairs get uncomfortable.', 'Nice space, few outlets.'],
    low: ['Always packed during finals, couldn’t find a seat.', 'Too cold and the lights buzz.', 'Hard to get to and closes early.'],
  },
  cafe: {
    high: ['Great coffee and nobody minds if you stay a while.', 'Good background noise for writing papers.', 'Patio seats are the best on a sunny afternoon.', 'Friendly staff, decent wifi, solid pastries.'],
    mid: ['Gets loud around lunch. Mornings are better.', 'Good drinks, few outlets.', 'Nice for an hour, not for a full study day.'],
    low: ['Too loud to concentrate and the wifi kept failing.', 'Hard to find a table, and they want you to order again.'],
  },
  tea: {
    high: ['Open late and the boba is great. Good for group work.', 'Fun spot to study with friends after dinner.'],
    mid: ['Good drinks, crowded on weekends.', 'Okay for light work, too loud for reading.'],
    low: ['Music is way too loud for studying.'],
  },
  lounge: {
    high: ['Whiteboards and outlets everywhere. Perfect for group projects.', 'Open seating that never feels crowded in the evening.', 'Comfortable chairs and a nice view of the atrium.'],
    mid: ['Good outlets, but people take calls here.', 'Busy between classes, calm at night.'],
    low: ['Hard to find a free table during the day.'],
  },
  student_center: {
    high: ['Lots of tables and food close by. Easy group spot.', 'Good place to meet before and after classes.'],
    mid: ['Convenient but noisy at lunch.', 'Fine for group work, not for reading.'],
    low: ['Way too crowded to work in.'],
  },
  outdoor: {
    high: ['Nothing beats reading on the grass on a sunny day.', 'Shady and calm, nice break from the libraries.'],
    mid: ['Lovely when it’s warm, no outlets of course.', 'Good for reading, not for laptops in the sun.'],
    low: ['Too windy to keep papers on the table.'],
  },
  coworking: {
    high: ['Quiet desks, fast wifi, worth it before big deadlines.', 'Feels like a real office. Great for focus.'],
    mid: ['Nice space but you need a day pass.'],
    low: ['Too pricey for students.'],
  },
};
