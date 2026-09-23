# MonthWise

The shared checklist for everything your team does every month: month-end close, project milestones, operations routines. Teams sign up, get their **first month free**, and then pick a subscription.

## What's included

| Area | What it does |
|---|---|
| **Marketing page** | Hero, features, how it works, pricing with a monthly/yearly toggle, FAQ, calls to action |
| **Sign up / sign in** | Account creation, sign-in, password reset, invite links |
| **Setup wizard** | Name the workspace, choose what you track, deadline rules, optional categories, then invite people now or **add them later**. The workspace starts **empty** |
| **Guided walkthrough** | Spotlight tour of the real UI after setup (and for invited teammates), a getting-started checklist and a Help & how-to center. The tour can be replayed from the **?** menu |
| **Monthly checklist** | Each month keeps its own copy of the task list. Tasks have an owner, an optional reviewer (two-step sign-off), a start day and a due day. Deadlines skip weekends and holidays, and a single month can be adjusted on its own. Notes, filters, Excel export |
| **Dashboard** | Completion, on-time rate, overdue items, a year at a glance, team workload |
| **Team** | Roles (owner, admin, member), invite links, people without a login, seat limits per plan |
| **Billing** | 30-day trial with no card, then plans. When the trial ends the workspace becomes read-only and nothing is deleted |
| **Account** | Profile, password, sign out, **delete account** (the App Store requires this) |
| **Brand** | Your logo, app icons and the intro video as the launch splash |

## Files

```
index.html        The whole app (React, compiled in the browser)
config.js         ← the only file you edit: backend keys, prices, payment links, legal links
store.js          Data layer: demo mode (browser storage) or Supabase (cloud)
manifest.json     Installable web app (PWA) settings
sw.js             Offline cache. Bump VERSION on each deploy
assets/           Logos, app icons (1024/512/192/180/32), intro video
supabase/schema.sql                      Database, security rules, invite functions
supabase/functions/stripe-webhook/       Turns Stripe payments into active subscriptions
```

## 1. Try it right now (demo mode)

Leave `supabaseUrl` blank in `config.js` and serve the folder:

```bash
npx serve .          # or: python3 -m http.server 8080
```

Open the page, click **Start free trial**, and go through setup. In demo mode, accounts and data live only in that browser. That's useful for testing and screenshots, but not for real teams. "Subscribe" buttons activate a plan without taking payment.

## 2. Go live: accounts and a real database (Supabase)

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor**, paste all of `supabase/schema.sql`, and run it.
3. Go to **Authentication → URL Configuration** and set the Site URL to your domain.
4. Go to **Settings → API** and copy the Project URL and the `anon` public key into `config.js`:
   ```js
   supabaseUrl: 'https://xxxx.supabase.co',
   supabaseAnonKey: 'eyJ...',
   ```

Every workspace is isolated by Row Level Security. Only an owner or admin can manage the team. Subscription fields can only be changed by the Stripe webhook. After the trial ends, the database itself blocks edits, not just the UI.

## 3. Take payments (Stripe, web)

1. In Stripe, create a product for each plan, with a monthly and a yearly price.
2. Create a **Payment Link** for each price and paste the URLs into `config.js → paymentLinks`. The app adds the workspace ID automatically.
3. Turn on the **Customer portal** and paste its link into `customerPortalUrl`.
4. Deploy the webhook:
   ```bash
   supabase functions deploy stripe-webhook --no-verify-jwt
   supabase secrets set STRIPE_SECRET_KEY=sk_live_... STRIPE_WEBHOOK_SECRET=whsec_... \
     PRICE_PLAN_MAP='{"price_starter_m":"starter","price_starter_y":"starter","price_team_m":"team", ...}'
   ```
5. In Stripe, go to **Webhooks** and add `https://<project>.supabase.co/functions/v1/stripe-webhook` with the events `checkout.session.completed` and `customer.subscription.*`.

Prices, seat limits and plan features are all set in `config.js → plans`.

## 4. Publish on the web

Upload the folder to any static host (Netlify, Vercel, Cloudflare Pages, GitHub Pages). Add your Privacy Policy and Terms URLs to `config.js`. Once they're set, the sign-up form asks users to accept them.

## 5. The App Store

MonthWise is built mobile-first: bottom navigation on phones, safe-area support, and home-screen install. To ship it as an iPhone/iPad app:

1. **Wrap it with [Capacitor](https://capacitorjs.com):** `npm i @capacitor/core @capacitor/cli @capacitor/ios`, then `npx cap init MonthWise com.yourcompany.monthwise --web-dir .`, then `npx cap add ios`, then `npx cap open ios`. In the native app the marketing page is skipped and the app opens on sign-in.
2. **Payments:** Apple requires In-App Purchase for digital subscriptions bought inside the app. Only US storefront apps may also link out to web checkout. Use StoreKit (for example through RevenueCat) and expose it to the page as:
   ```js
   window.MonthWiseNativeBilling = { purchase: async ({ orgId, planId, interval, email }) => { /* StoreKit */ } };
   ```
   When that exists, the plan buttons use it instead of Stripe. Have your IAP server update the same `organizations` columns the Stripe webhook updates.
3. **Checklist Apple will look for:** in-app account deletion (done), a Privacy Policy URL, a demo login for the reviewer, `assets/icon-1024.png` for the store icon, and screenshots.
4. **Excel export** saves a file in browsers. Inside the native app, hook it up to the Capacitor Share or Filesystem plugin.

## Intro video

`assets/monthwise-intro.mp4` plays once as the launch splash (and can be replayed from the **?** menu). It's encoded as **HEVC/H.265**, which Safari and iOS play natively. Some desktop browsers (for example Firefox) can't. Those show an animated logo instead. To have the video play everywhere, export an H.264 copy named `assets/monthwise-intro-h264.mp4` and it will be used automatically.

## Performance note

`index.html` compiles its JSX in the browser with Babel, the same approach as the original app, so no build step is needed. Before launching to the public, pre-compile the `<script type="text/babel">` block (with Vite, esbuild or `tsc --jsx react`) and drop Babel for a faster first load.
