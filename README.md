# CR Cosmetics Retail

Retail point-of-sale, catalogue, barcode-label printing, and store operations for CR Cosmetics and Essentials. The catalogue and initial business records come from the live Supabase export in `src/data/liveProducts.ts` and `src/data/liveData.ts`. Production persistence and staff authentication run through Vercel Functions and Neon Postgres.

## Local UI development

Requirements: Node.js 20 or newer.

```powershell
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. This starts only the Vite UI; production data and authentication are intentionally available only through the deployed Vercel API.

## First sign-in

Every browser starts signed out. There are no deployed default passwords or PINs.

Create the initial administrator by setting `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (at least 14 unique characters), and optionally `BOOTSTRAP_ADMIN_NAME` in Vercel before the first deployment. The function creates this account only if the database has no users. Remove `BOOTSTRAP_ADMIN_PASSWORD` after first successful sign-in.

Cashier PIN login is deliberately disabled until the POS uses dedicated server-side sale and stock transaction endpoints. Do not create cashier accounts for the current whole-store-state API.

## Main routes

- Back office: `/app/overview`
- Barcode & label studio: `/app/barcodes`
- POS: `/pos`
- Held sales: `/pos/held-sales`
- Returns: `/pos/returns`
- Manager sign-in: `/login`
- Cashier PIN sign-in: `/cashier-login`

## Production data and authentication

The browser holds state only in memory. Vercel Functions authenticate requests with a secure, HTTP-only session cookie and persist the store snapshot in Neon. Every write uses a revision check to prevent silent last-write-wins overwrites.

Set these Vercel environment variables for **Production**, **Preview**, and **Development** as appropriate:

- `DATABASE_URL`: Neon pooled/serverless connection string with TLS.
- `BOOTSTRAP_ADMIN_EMAIL`: initial administrator email.
- `BOOTSTRAP_ADMIN_PASSWORD`: unique 14+ character initial password; remove after bootstrap.
- `BOOTSTRAP_ADMIN_NAME`: optional initial administrator display name.

Never prefix server secrets with `VITE_`; that would expose them to the browser. The API exposes `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/session`, administrator-only `GET`/`POST /api/admin/users`, and authenticated `GET`/`PUT /api/state`.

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

`vercel.json` configures the Vite build, SPA and API rewrites, long-lived caching for hashed assets, and security headers. Deploy the repository with Vercel's build command `npm run build` and output directory `dist`.

Do not commit `node_modules/`, `dist/`, environment files, or browser-test artifacts.
