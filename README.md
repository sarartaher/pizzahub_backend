# PizzaHub — Server

Express + MongoDB + Better Auth API for the PizzaHub pizza ordering & delivery platform.

## Tech stack (npm packages)
- `express`, `cors`, `dotenv`
- `mongodb` (native driver), `mongodb-memory-server` (dev fallback when `MONGODB_URI` is unset)
- `better-auth` (MongoDB adapter, email/password + Google OAuth)
- `jsonwebtoken` (Bearer JWT issued at `GET /api/auth-token`)
- `stripe` (Checkout + webhooks), `multer` (ImgBB uploads)

## Environment variables (see `.env.example`)
`PORT`, `NODE_ENV`, `MONGODB_URI`, `DB_NAME`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `JWT_SECRET`, `CLIENT_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID`, `IMGBB_API_KEY`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`. Never commit `.env`.

## Run locally
```bash
npm install
cp .env.example .env   # fill values
npm run dev            # http://localhost:5000  (in-memory MongoDB if MONGODB_URI unset, dev only)
npm start              # production
npm run seed           # requires MONGODB_URI: promotes ADMIN_EMAIL user + demo vendor/items
```

## Creating the admin
Public sign-up can only create `customer`/`vendor` (enforced server-side in a Better Auth database hook). To create an admin: sign up once with `ADMIN_EMAIL`, then run `npm run seed` (promotes that user) or in mongosh: `db.user.updateOne({email:"admin@pizzahub.app"},{$set:{role:"admin"}})`.

## API highlights
- Auth: Better Auth handler at `/api/auth/*`; `GET /api/auth-token` issues a 7-day JWT.
- Public: `GET /api/menu-items?search=&category=&location=&sort=price-asc|price-desc`, `GET /api/menu-items/:id` (only `approved` items are listed publicly).
- Vendor: `POST/PATCH/DELETE /api/menu-items`, `GET /api/menu-items/mine`, `GET /api/orders/vendor`, `PATCH /api/orders/:id/status` (accept/reject, pending only, own orders only), `POST /api/upload` (file → ImgBB).
- Customer: `POST /api/orders` (duplicate active order for same item+date → 409; cannot order own/pending items), `GET /api/orders/mine`, cancel while pending.
- Admin: `GET /api/users?search=&role=`, `PATCH /api/users/:id/block`, `GET /api/users/admin/all-items?status=`, approve/reject via menu-item PATCH, `GET /api/transactions` (read-only).
- Stats: `GET /api/stats` (role-shaped counts).
- Payments: `POST /api/payments/create-checkout` (vendor-only Checkout Session), `POST /api/payments/webhook` (raw body, signature-verified; activates Premium on `checkout.session.completed`, downgrades on `customer.subscription.deleted`), `POST /api/payments/verify-session` (server re-retrieves the session from Stripe before activating).

## Challenge implementation notes
- **JWT verification:** `requireAuth` accepts either the Better Auth session cookie (verified against the `session` collection + expiry) or a Bearer JWT verified with `JWT_SECRET`; it then loads the user, rejects blocked users (403), and `requireRole(...)` enforces admin/vendor/customer per route. Invalid/expired tokens → 401.
- **Advanced search/sorting:** menu list supports `search` (regex on item name), `category`, `location`, `vendorId`, and `sort=price-asc|price-desc|newest` query parameters, applied server-side in MongoDB.
- **Free-plan limit:** vendors on the free plan are capped at 3 active (approved/inactive) items, enforced on create and on reactivation; Premium expiry is checked with `isPremium()`.
- **Data model:** Better Auth collections (`user`, `session`, `account`, …) plus business collections `menuItems`, `orders`, `transactions`. Reviews are embedded in `menuItems.reviews` (no extra collection).

## Stripe test card
Use `4242 4242 4242 4242`, any future date, any CVC. Webhook: `stripe listen --forward-to localhost:5000/api/payments/webhook` locally, or a production webhook endpoint pointing at `/api/payments/webhook`.

## Repositories & live site
- Client repo: https://github.com/sarartaher/pizzahub
- Server repo: https://github.com/sarartaher/pizzahub_backend
- Live site: https://pizzahub-two-nu.vercel.app
