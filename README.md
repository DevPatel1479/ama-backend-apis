# AMA Connect backend

The API behind the AMA Connect app: Node.js, Express and Firebase, hosted on Vercel.

## Run it on your computer

1. Install Node.js 22, then run `npm install`.
2. Copy `.env.example` to `.env.local` and fill in the values. Never commit `.env.local`.
3. Run `npm start`. The API opens on port 5000.

**Take care:** with the live settings in `.env.local`, your local server reads and changes live data and can send real notifications and WhatsApp messages.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Starts the API |
| `npm test` | Runs the tests (they use fake data) |
| `npm run lint` | Checks the code for mistakes |

Run the tests and lint before every deploy.

## Where things are

| Folder | Contents |
|---|---|
| `index.js` | Starts the app and connects the routes |
| `src/routes` | API addresses |
| `src/controllers` | What each API does |
| `src/services` | Login codes, comments and notifications |
| `src/config` | Connections to the three Firebase projects |
| `src/middleware` | Login token check |
| `src/utils` | Shared helpers |
| `test` | Tests |

## Firebase projects

- **Main app** (`src/config/firebase.js`): users, questions, queries and notifications.
- **CRM** (`src/config/crmFirebase.js`): clients and leads.
- **AMA** (`src/config/amaFirebase.js`): team list.

The CRM and AMA projects connect only when an API first needs them.
