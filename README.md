# CR Cosmetics Retail

Retail point-of-sale, catalogue, barcode-label printing, and store operations for CR Cosmetics and Essentials. The catalogue and initial business records come from the live Supabase export in `src/data/liveProducts.ts` and `src/data/liveData.ts`. Production persistence and staff authentication run through Vercel Functions and Neon Postgres.

## Local UI development

Requirements: Node.js 22.12 or newer (Node.js 24 LTS recommended).

```powershell
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. This starts only the Vite UI; production data and authentication are intentionally available only through the deployed Vercel API.

## First sign-in

Every browser starts signed out. There are no deployed default passwords or PINs.

Create the initial administrator by setting `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (at least 14 unique characters), and optionally `BOOTSTRAP_ADMIN_NAME` in Vercel before the first deployment. The function creates this account only if the database has no users. Remove `BOOTSTRAP_ADMIN_PASSWORD` after first successful sign-in.

Staff sign in with their email and password at `/login`, or set a six-digit POS PIN from **Profile → Security** and use the keypad at `/cashier-login`. PINs are scrypt-hashed server-side, must be unique within the store, and can be removed at any time with the current password.

Cashier accounts are restricted to the POS area. Product prices and stock are validated atomically on the server, so checkout requires a connection. Profile details, compressed profile photos, workspace preferences, password changes, and shift/refund operations are persisted through authenticated server endpoints in Neon. Managers and administrators can close the register shift to generate a saved Z-report; managers, administrators, and owners can process full or partial refunds with optional restocking.

Staff accounts are managed from **Staff**. Administrators can create, edit, deactivate, and delete accounts; staff with recorded sales or stock movements must be deactivated instead of deleted, and at least one active administrator is always required.

### Optional email receipts

The **Email receipt** button on a completed POS sale sends an HTML/text receipt through [Resend](https://resend.com). Configure these server-only environment variables in Vercel (Production, Preview, and Development) and redeploy:

- `RESEND_API_KEY`: Resend API key.
- `RECEIPT_FROM_EMAIL`: verified sender address (for example `receipts@your-domain.com`).
- `RECEIPT_REPLY_TO_EMAIL`: optional reply-to address.

Until `RESEND_API_KEY` and `RECEIPT_FROM_EMAIL` are configured, the receipt modal shows a clear setup notice instead of attempting a failed send. Never expose these values with a `VITE_` prefix.

## Main routes

- Back office: `/app/overview`
- Barcode & label studio: `/app/barcodes`
- POS: `/pos`
- Held sales: `/pos/held-sales`
- Returns: `/pos/returns`
- Manager sign-in: `/login`
- Cashier PIN sign-in: `/cashier-login`

## Production data and authentication

The browser holds state only in memory. Vercel Functions authenticate requests with a secure, HTTP-only session cookie and persist the store snapshot in Neon. Every write uses a revision check to prevent silent last-write-wins overwrites; transient network or server failures retry automatically with backoff, and expired sessions return the browser to sign-in.

Set these Vercel environment variables for **Production**, **Preview**, and **Development** as appropriate:

- `DATABASE_URL`: Neon pooled/serverless connection string with TLS.
- `APP_URL`: public HTTPS origin used to build password-reset links (optional on Vercel, where the project production/preview URL is used automatically).
- `BOOTSTRAP_ADMIN_EMAIL`: initial administrator email.
- `BOOTSTRAP_ADMIN_PASSWORD`: unique 14+ character initial password; remove after bootstrap.
- `BOOTSTRAP_ADMIN_NAME`: optional initial administrator display name.
- `BOOTSTRAP_ORGANIZATION_NAME`: optional initial organization name.
- `RESEND_API_KEY`: optional Resend API key for emailed receipts and password resets.
- `RECEIPT_FROM_EMAIL`: optional verified sender for emailed receipts and password resets.
- `RECEIPT_REPLY_TO_EMAIL`: optional reply-to address for emailed receipts.

Never prefix server secrets with `VITE_`; that would expose them to the browser. The API exposes normalized catalog and sales endpoints with atomic stock deduction, refunds, shift closing, cursor pagination, tenant isolation, and cross-instance Neon rate limits, alongside the authenticated workspace, profile, avatar, PIN, receipt email, and staff account APIs. Sessions use an HTTP-only, Secure, SameSite=Strict cookie, and PINs/passwords are stored only as scrypt hashes.

## Barcode labels and printing

The Barcode Studio (`/app/barcodes`) and product print buttons support eight label templates: thermal rolls (`30×20`, `35×25`, `40×30`, `50×25`, `60×40` mm) and A4 sheets (Avery L7651 65-up, 40-up, and 24-up), each with Classic, Price tag, Boutique, and Shelf talker styles.

- `30×20 mm` is a mini test-scan size; its EAN-13 X-dimension is below the GS1 80% minimum and may not scan reliably.
- Label bars use a compact, height-truncated retail profile. The studio shows the measured X-dimension for the active template and style; test-scan one label with the shop's scanner before a full print run.
- In the browser print dialog choose **100% / Actual size**, margins **None**, and enable **Background graphics**.

## Validate and build

```powershell
npm run lint
npm run typecheck
npm run test
npm run build
```

`npm run check` runs lint, typecheck, tests, and the production build in sequence. Tests cover the API security/origin helpers, the Neon schema functions against an in-memory Postgres engine (`@electric-sql/pglite`), the Vercel Function HTTP flows (bootstrap, auth, workspace, sales/refunds, staff, and password reset), and the browser sync retry/conflict engine. The production bundle is created in `dist/`.

## Capacity verification

The Vercel/Neon architecture is designed for concurrent users, but capacity must be demonstrated against a staging database before a 10,000-user claim. [`scripts/load/k6-retail.js`](scripts/load/k6-retail.js) is a safe read-load harness. Install k6 separately, use a staging deployment and test account only, then set `BASE_URL`, `TEST_EMAIL`, `TEST_PASSWORD`, and optionally `VUS=10000` and `DURATION=2m`.

## Deployment (Vercel)

`vercel.json` configures the Vite build, SPA and API rewrites, immutable caching for hashed assets, no-store caching for API responses and HTML shells, and security headers. Deploy the repository with Vercel's build command `npm run build` and output directory `dist`. GitHub Actions runs lint, typecheck, tests, build, and a production dependency audit on pushes and pull requests.

Do not commit `node_modules/`, `dist/`, environment files, or browser-test artifacts.
