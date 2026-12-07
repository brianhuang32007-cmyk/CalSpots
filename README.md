# CalCorners

Find, rate and share study spots around UC Berkeley.

## The problem

Berkeley students spend a lot of time on homework and studying, and a good study spot makes a difference. During midterms and finals the popular places like Moffitt and Main Stacks fill up fast, and every student wants something different: quiet, outlets, room for a group, or somewhere open late.

CalCorners helps students find a spot that fits. Students rate locations around campus so others can choose well, and anyone can add a new spot, which spreads people out from the most crowded places. The goal is a community where students share, rate and browse the many study spots at Berkeley.

## Features

- **Accounts:** sign up and log in to post spots, leave ratings and join the feed.
- **Interactive map:** every study spot is a pin on a campus map, centered on your location so you can see what's closest.
- **Post a spot:** add a name, location, category (library, cafe, outdoor, classroom and more) and features like quiet, outlets, Wi-Fi, group-friendly or open late.
- **Ratings and reviews:** give each spot 1 to 5 stars and a short review. Average ratings show on the map and in search.
- **Search and filters:** search by name, category or feature, and narrow results, for example to spots with outlets that are open late.
- **Feed:** a Reddit-style board for sharing and discussing study spots.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React (Vite), React Router |
| Map | Leaflet, OpenStreetMap, Geolocation API |
| Backend | Node.js, Express |
| Database | MongoDB Atlas, Mongoose |
| Auth | bcrypt, JWT in HTTP-only cookies |

## Pages

Home (map), Spot details, Post a spot, Search, Feed, Profile, Settings.

## Status

Early development. Working now: landing page, sign up (Berkeley email, username, password, name, birthday, graduation year, major), sign in with email or username, forgot and reset password. The map is an early version.

## Run it locally

You need Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173. The API runs on port 4000; the client forwards `/api` to it.

With no settings, the server uses a temporary in-memory database (it resets when the server restarts) and prints password-reset emails in the terminal. You can also read them at http://localhost:5173/dev/inbox.

To use real services, copy `server/.env.example` to `server/.env` and fill in:

- `MONGODB_URI`: your MongoDB Atlas connection string
- `JWT_SECRET`: a long random string
- `SMTP_*` and `MAIL_FROM`: an SMTP account for reset emails (a Gmail app password or Brevo works)

## Tests

```bash
npm test
```

Runs the sign-up, sign-in and password-reset tests against an in-memory database.

## Deploying to Vercel

The repo deploys as one Vercel project: the React app is served as static files and `api/index.js` runs the Express API as a serverless function (see `vercel.json`). In the Vercel project settings, add these environment variables: `MONGODB_URI` and `JWT_SECRET` (required), plus the `SMTP_*` and `MAIL_FROM` settings to send reset emails.
