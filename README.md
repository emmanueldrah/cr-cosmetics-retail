# CR Cosmetics Retail

Retail point-of-sale, catalogue, barcode-label printing, and store operations for CR Cosmetics and Essentials. The catalogue and initial business records come from the live Supabase export in `src/data/liveProducts.ts` and `src/data/liveData.ts`.

## Run locally

Requirements: Node.js 20 or newer.

```powershell
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. The development command starts both the Vite application and the optional local API.

## First sign-in

Staff accounts and roles come from the live staff export. A fresh browser always starts signed out.

- Super Admin account: `admin@crcosmetics.com`
- Initial local access password: `manager`
- Cashier PIN login (`/cashier-login`): initial PIN `123456`

Change the password and POS PIN under **Profile → Security** after the first sign-in. Staff sign-in is a local device gate only (there is no server-side authentication in the static build), so do not reuse a sensitive password here.

## Main routes

- Back office: `/app/overview`
- Barcode & label studio: `/app/barcodes`
- POS: `/pos`
- Held sales: `/pos/held-sales`
- Returns: `/pos/returns`
- Manager sign-in: `/login`
- Cashier PIN sign-in: `/cashier-login`

## Data and persistence

- **Local development / Node API:** `npm run dev` starts `server/index.mjs` on `127.0.0.1:3001` and enables API sync automatically in the Vite dev server. When the API responds, the app hydrates from and saves to the local SQLite store (`data/retail.sqlite`), with a localStorage cache for offline use.
- **Static hosting (Vercel):** the deployed frontend has no backend API. Production builds do not call `/api/*` unless built with `VITE_API_SYNC=true` against a running API, so the Vercel deployment keeps all edits (products, stock, sales, profiles, label preferences) in the browser's localStorage. Changes are per-browser, and clearing site data resets the workspace to the live catalogue export.

The local API has no authentication, authorization, or multi-user conflict handling. Run it only on a trusted machine and do not expose it to a network or store real production data in it.

### Environment variables

- `RETAIL_DB_PATH`: SQLite database location. Defaults to `data/retail.sqlite`.
- `API_PORT`: Local API port. Defaults to `3001`.

The API exposes `GET /api/health`, `GET /api/state`, and `PUT /api/state`.

## Barcode labels and printing

The Barcode Studio (`/app/barcodes`) and product print buttons support eight label templates: thermal rolls (`30×20`, `35×25`, `40×30`, `50×25`, `60×40` mm) and A4 sheets (Avery L7651 65-up, 40-up, and 24-up), each with Classic, Price tag, Boutique, and Shelf talker styles.

- `30×20 mm` is a mini test-scan size; its EAN-13 X-dimension is below the GS1 80% minimum and may not scan reliably.
- Label bars use a compact, height-truncated retail profile. The studio shows the measured X-dimension for the active template and style; test-scan one label with the shop's scanner before a full print run.
- In the browser print dialog choose **100% / Actual size**, margins **None**, and enable **Background graphics**.

## Validate and build

```powershell
npm run lint
npm run build
```

The production bundle is created in `dist/`.

## Deployment (Vercel)

`vercel.json` configures the Vite build, SPA rewrites so direct links such as `/app/barcodes` and `/pos` resolve on refresh, long-lived caching for hashed assets, and basic security headers. Deploy the repository with Vercel's build command `npm run build` and output directory `dist`.

Do not commit `node_modules/`, `dist/`, local SQLite databases, uploaded avatars, environment files, or browser-test artifacts.
