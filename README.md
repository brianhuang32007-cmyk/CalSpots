# CalSpots

A web app for UC Berkeley students to discover, rate, share and discuss study spots on and around campus.

## The problem

Berkeley students spend hours a day studying, and where they study matters. During midterms and finals the well-known places like Moffitt and Main Stacks fill up fast, while dozens of quieter rooms, lounges and cafés nearby go unnoticed. Every student also wants something different: silence, outlets, a table for a group, or somewhere open past midnight. Today that knowledge lives in word of mouth and scattered group chats, so most students default to the same few crowded buildings.

## The solution

CalSpots puts every study spot on one map with the details that decide where to go: hours, open-now status, noise level, outlets, Wi-Fi and access rules. Students rate and review spots, post new ones and discuss them, so the map keeps growing past the famous libraries and people spread out to places that fit what they need. Study groups can then plan sessions at a spot and meet there, all in the same app.

## Demo and features

[Live site](https://calspots-two.vercel.app)

Screenshots below come from a local run seeded with the app's demo data (sample students, reviews and groups).

### Landing page with a live campus map

![Landing page with the live campus map](docs/screenshots/landing.jpg)

Signed-out visitors see a working map of every spot near campus, grouped by kind of place (libraries, cafés, boba shops, lounges, outdoor spots and more), with a count per category. Tapping a category hides or shows its pins. Sign-up is open to anyone with a @berkeley.edu email.

### Discover: a personalized feed of spots

![Discover feed with spot cards, filters and a study group card](docs/screenshots/discover.jpg)

Discover ranks spots for each student from what they save, rate and open, what their friends and groups use, what is popular on campus and what is close by. Every card shows a photo, rating, distance, open-now status and feature tags, plus a one-line reason it was picked, such as "Because you liked Soda Hall" or "Your ECON 101A group meets here". Quick filters (Silent, Outlets, Open now, Open late, Near me) narrow the feed, and upcoming sessions from your study groups are mixed in.

### Map with walking times and directions

![Map with the spot list, filters and a selected spot's preview card](docs/screenshots/map-selected.jpg)

The map view pairs a resizable list with the map. Students can search, filter by features, limit results to a 5 to 20 minute walk from where they are, and sort by distance. Selecting a spot opens a preview card with its photo, rating, walking time and open status, plus Directions, Save and Share. Directions draws a walking route on the map, with links out to Apple Maps and Google Maps.

### Spot pages, reviews and community hours

![Spot detail page for Doe Library North Reading Room](docs/screenshots/spot.jpg)

Each spot has its own page with a photo carousel (credited, Creative Commons photos), its rating, weekly hours, access notes (for example, which rooms need a Cal ID), features and a website link. Students leave 1 to 5 star reviews, comment, add or update hours, suggest fixes to wrong details, and see discussion threads that mention the spot.

### Post a new spot

![Post a spot form, step 1: pinning the location on a map](docs/screenshots/post-spot.jpg)

Anyone can add a spot through a six-step form: location, photos, details, hours and access, their own review, and a preview before posting. Students pin the exact spot rather than just the building, using their current location or an address search. Photos can be uploaded from a phone, including iPhone HEIC files. Drafts autosave on the device, and the form warns if the spot may already exist nearby.

### Discussion and Tables

![Discussion feed with Tables, votes and trending Tables](docs/screenshots/discuss.jpg)

A Reddit-style discussion board organized into Tables: topic or class communities like t/CS61B, t/latenight or t/bobaspots. Students post threads tagged with spots and classes, vote, comment, save, share and search, and can sort by Hot, New or Top. Anyone can create a Table. Table moderators get a mod queue, member tools and a moderation log, and reported posts go to a review queue.

### Study groups, sessions and live location

![Group chat with a study session card and RSVP buttons](docs/screenshots/group-chat.jpg)

Study groups have real-time chat with replies, reactions, mentions, pinned messages, polls and photos, as well as direct messages between friends. A member can schedule a study session at a spot: the session card shows the time and place, takes Going, Maybe and Can't go answers, links to directions, and sends a reminder before it starts. Members can share their live location with a group for a set time while they walk over.

### Saved spots and collections

![Saved page with a collection and saved spot cards](docs/screenshots/saved.jpg)

Students save spots and posts, add private notes to them, and organize spots into collections like "Between classes". Collections stay private until shared, and the Discover feed shows curated public collections such as "Open late". Friends, follows and a notification bell tie it together: friend requests, comments and replies, mentions, new messages, session reminders and changes to spots you saved all show up there.

## Tech stack

- **Frontend:** React 19 with Vite and React Router 7 renders the single-page app. React Leaflet and leaflet.markercluster draw the maps and group nearby pins, and lucide-react provides the icons.
- **Maps and places:** OpenStreetMap tiles locally and MapTiler tiles in production. Nominatim handles address search and reverse geocoding, and the OpenRouteService walking API draws routes.
- **Backend:** Node.js with Express 5 serves the REST API. Inputs are validated with zod, and helmet, rate limits and an origin check protect the endpoints.
- **Real time:** Socket.IO, with the MongoDB adapter, powers group chat, presence, typing and live location updates.
- **Database:** MongoDB Atlas through Mongoose 9 stores users, spots, reviews, posts, Tables, groups, messages and saves, and uses geospatial indexes for nearby queries.
- **Auth:** passwords are hashed with bcrypt, and sessions are JWTs in HTTP-only cookies. Password-reset emails go out through Nodemailer over SMTP.
- **Recommendations:** a custom ranking pipeline in plain JavaScript powers Discover. It gathers candidate spots from several sources, scores each one with a small logistic model that predicts opens, saves, ratings, visits and hides, spreads results across categories and buildings, then mixes in collections and group sessions. Its structure follows the design of X's open-source "For You" algorithm ([xai-org/x-algorithm](https://github.com/xai-org/x-algorithm), Apache-2.0). No code from that project is included.
- **Storage:** Vercel Blob holds uploaded photos.
- **Infra:** Vercel hosts the static client and runs the Express API as a serverless function. A Vercel Cron job runs every 15 minutes to send session reminders and close expired polls and live locations.
- **Testing:** Vitest, Supertest and mongodb-memory-server run the API tests against a throwaway in-memory database.

### How it fits together

```mermaid
flowchart LR
  Browser["React client<br/>(Vite, React Router, Leaflet)"]
  subgraph Vercel
    API["Express API<br/>(serverless function)"]
    WS["Socket.IO<br/>/api/socket"]
    Cron["Vercel Cron<br/>every 15 min"]
    Blob["Vercel Blob<br/>photos"]
  end
  DB[("MongoDB Atlas")]
  Ext["OpenRouteService<br/>Nominatim<br/>MapTiler / OSM tiles"]

  Browser -- "REST /api" --> API
  Browser <-- "chat, presence,<br/>live location" --> WS
  API --> DB
  WS --> DB
  API --> Blob
  API --> Ext
  Cron --> API
```

The client talks to one Express app over `/api`, and Vercel routes every other path to the React app. The API reads and writes MongoDB, stores photo uploads in Vercel Blob, and calls OpenRouteService and Nominatim for routes and addresses. Chat runs over Socket.IO on the same deployment. The cron job handles timed work, such as reminders and expiring polls and live locations, though every read also checks expiry, so nothing depends on the timer firing exactly on time.

### Run it locally

You need Node.js 20.19 or newer.

```bash
git clone https://github.com/brianhuang32007-cmyk/CalSpots.git
cd CalSpots
npm install
npm run dev
```

Open http://localhost:5173. The API runs on port 4000, and the client forwards `/api` to it. With no settings, the server starts a temporary in-memory database loaded with the 100 featured spots, prints password-reset emails in the terminal, and shows them at http://localhost:5173/dev/inbox.

To use real services, copy `server/.env.example` to `server/.env` (and `client/.env.example` to `client/.env`) and fill in what you need:

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | MongoDB Atlas connection string. Leave empty for the in-memory database. |
| `JWT_SECRET` | Signs session cookies. Required in production. |
| `CLIENT_ORIGIN` | Site origin. Optional; defaults to localhost locally. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Sends password-reset emails. |
| `ORS_API_KEY` | OpenRouteService key for walking routes. Without it, the map shows a straight-line estimate with Apple Maps and Google Maps links. |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob token for photo uploads in production. |
| `VITE_MAP_TILE_KEY` (client) | MapTiler key for production map tiles. Without it, the map uses OpenStreetMap tiles. |

Other scripts:

```bash
npm test             # API test suite (in-memory MongoDB)
npm run seed:demo    # fill a MONGODB_URI database with demo students, reviews, posts and groups
npm run clear:demo   # remove everything seed:demo added
```

## Key metrics

| Metric | Value | Source |
|---|---|---|
| Spots on the live site | 102 (100 featured, 2 posted by students) | live `/api/spots`, Dec 2026 |
| Featured spots with researched hours, access notes and credited photos | 100 | `server/src/featured/` |
| API tests | 468 passing across 27 test files | `npm test` on `main` |

Spots on the live site by kind of place:

```mermaid
pie showData
  "Cafés" : 47
  "Libraries" : 24
  "Boba shops" : 15
  "Lounges" : 8
  "Outdoor" : 4
  "Office spaces" : 2
  "Courtyard" : 1
  "Residence hall" : 1
```

Built as a final project for Cubstart Web (CS 198) at UC Berkeley, fall 2026. Made by Berkeley students; not affiliated with UC Berkeley.
