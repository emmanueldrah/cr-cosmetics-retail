# CR Cosmetics Retail

A production-style cosmetics retail, inventory, and point-of-sale frontend for CR Cosmetics.

## Run locally

Requirements: Node.js 20 or newer.

```powershell
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. The development command starts both the Vite application and local API.

## Demo access

- Manager login: `akosua@crcosmetics.com` / `manager`
- Cashier PIN: `123456`

## Main routes

- Back office: `/app/overview`
- POS: `/pos`
- Held sales: `/pos/held-sales`
- Returns: `/pos/returns`
- Cashier login: `/cashier-login`

## Backend and data

`npm run dev` starts the Vite frontend and a local Node API. The API stores the complete app state and staff profile preferences in SQLite at `data/retail.sqlite`; the browser keeps a localStorage cache and continues to work offline. On startup, the app hydrates from the API when it is available, then saves changes to both the local cache and backend.

The API listens on `127.0.0.1:3001` and currently exposes:

- `GET /api/health` for service status
- `GET /api/state` to read the store snapshot
- `PUT /api/state` to persist the store snapshot

Run only on a trusted local machine for now. This pilot API has no authentication, authorization, tenant isolation, or multi-user conflict resolution, so do not expose it to a network or use it for production data.

### Environment variables

- `RETAIL_DB_PATH`: SQLite database location. Defaults to `data/retail.sqlite`.
- `API_PORT`: Local API port. Defaults to `3001`.
- `VITE_API_URL`: Optional frontend API base URL.

To run only the API, use `npm run dev:api` or `npm run start:api`.

## Validate and build

```powershell
npm run lint
npm run build
```

The production bundle is created in `dist/`. Commit source files and `package-lock.json`, but do not commit `node_modules/`, `dist/`, local SQLite databases, uploaded avatars, environment files, or editor/browser test artifacts.
