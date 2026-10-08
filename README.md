# MonthWise

The shared checklist for everything your team does every month: month-end close, project milestones, operations routines. One **company account** holds several **departments** (Accounting, Operations, HR…), and each department has its own monthly checklist, categories and people. Teams sign up, get their **first month free**, and then pick a subscription. The same code runs as a website and as an iPhone/iPad app.

## How it fits together

```
GitHub (this repo) ──► GitHub Actions ──► website  (GitHub Pages: monthwise.org)
        │
        └──► npm run ios ──► Xcode ──► App Store
                                   
Website + iPhone app ──► Supabase (accounts, data, security)  ◄── Stripe webhook (web payments)
                                                             ◄── RevenueCat webhook (Apple payments)
```

## Files

```
index.html          The whole app (React)
config.js           ← settings: Supabase keys, web address, prices, payment links, legal links
store.js            Data layer (Supabase, or browser-only demo mode)
native.js           iPhone-only features: deep links, share-sheet export, Apple purchases
scripts/build.mjs   Production build → dist/ (compiles the app, bundles all libraries locally)
capacitor.config.json   iPhone app settings (bundle ID, name)
.github/workflows/web.yml   Builds on every push; publishes the website from main
.well-known/apple-app-site-association   Lets invite/reset links open the iPhone app
supabase/schema.sql                         Database, security rules, invite functions
supabase/functions/stripe-webhook/          Web payments → active subscription
supabase/functions/revenuecat-webhook/      Apple payments → active subscription
supabase/functions/daily-reminders/         Weekday reminder emails + Monday summary (needs RESEND_API_KEY)
APP_STORE.md        Step-by-step App Store checklist
```

## Supabase (already set up)

Project `wglpkcargnkkanuddhdj` is connected in `config.js`. Its database was created from `supabase/schema.sql` plus `supabase/migrations/002_departments.sql` and `003_one_company_per_owner.sql`, and both webhooks are deployed. For a brand-new project, run those files in order (schema.sql, then migrations 002, 003, 004). Every company account is isolated by Row Level Security, and members only see their own departments. Only the webhooks can mark an account as paid. After the trial ends, the database blocks edits, not just the app.

### Before taking paying customers (in the Supabase dashboard)
1. **Authentication → URL Configuration.** Site URL: `https://monthwise.org/`. Redirect URLs: add `https://monthwise.org/**` (keep `https://solvane-system.github.io/MonthWise/**` too, for links sent before the move). Without this, email links go to `localhost:3000` and fail.
2. **Authentication → SMTP Settings.** Connect an email service (e.g. Resend or Postmark). Supabase's built-in email is for testing only: a few emails per hour, and it may only deliver to your own team.
3. **Billing → upgrade to Pro.** The free plan pauses after about a week of inactivity and has no daily backups.

### Legal pages
`privacy.html` and `terms.html` are linked from the sign-up form and the site footer. They read your business name, jurisdiction and support email from `config.js` (`legalName`, `legalJurisdiction`, `supportEmail`). Fill those in and have the text reviewed for your business. They are a solid starting point, not legal advice.

## Run it locally

```bash
npm install
npm run dev        # the source files as-is, with CDN libraries   → http://localhost:3000
npm run build      # production build into dist/
npm run serve      # serve the production build
```

Blank `supabaseUrl` in `config.js` to use the offline demo mode, where data stays in the browser.

## Publish the website

1. On GitHub, open **Settings → Pages** and set **Source** to **GitHub Actions**.
2. Merge to `main`. The workflow builds the app and publishes it to `https://monthwise.org/`.

The custom domain `monthwise.org` is set in **Settings → Pages** (the `CNAME` file) and points at GitHub Pages from Cloudflare DNS. If it ever changes, update `appUrl` in `config.js` and the Site URL in Supabase.

Note: GitHub Pages on a private repository requires a paid GitHub plan. Netlify or Vercel work the same way: build command `npm run build`, publish directory `dist`.

## Take payments

- **Web (Stripe):** create Payment Links and paste them into `config.js → paymentLinks`. Then set the webhook secrets. See the comments at the top of `supabase/functions/stripe-webhook/index.ts`.
- **iPhone (Apple In-App Purchase via RevenueCat):** see [APP_STORE.md](APP_STORE.md).

Both write to the same subscription fields, so a customer can pay on either and use both.

## The intro video

`assets/monthwise-intro.mp4` is HEVC/H.265, which plays on iPhone, iPad and Safari. Browsers that can't play it show an animated logo instead. To play it everywhere, add an H.264 export named `assets/monthwise-intro-h264.mp4`.
