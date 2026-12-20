// ─────────────────────────────────────────────────────────────────────────────
//  MonthBase configuration
//  This is the only file you need to edit to go live.
// ─────────────────────────────────────────────────────────────────────────────
window.MONTHWISE_CONFIG = {
  // ── Backend ────────────────────────────────────────────────────────────────
  // Connected to the MonthBase Supabase project (schema: supabase/schema.sql).
  // Blank both values to run in DEMO MODE (data stays in the browser only).
  supabaseUrl: 'https://wglpkcargnkkanuddhdj.supabase.co',
  supabaseAnonKey: 'sb_publishable_DrQDh-5gWMoSTqeLmm3FVw_CfrU8Hko',   // public key — safe to ship

  // Public web address of the app (used for invite links and emails, and by the iPhone app).
  // Must match the Site URL in Supabase → Authentication → URL Configuration.
  appUrl: 'https://monthbase.org/',

  // ── Maintenance / coming soon ──────────────────────────────────────────────
  // on: true shows a "launching soon" page to everyone. To use the real app while it's on,
  // open <appUrl>?preview=<previewKey> once on each device (?preview=off turns it back off).
  // This only hides the app; to stop sign-ups entirely, also turn off
  // "Allow new users to sign up" in Supabase → Authentication → Sign In / Providers.
  maintenance: {
    on: true,
    previewKey: '20e08de68512',
    message: 'We’re putting the finishing touches on MonthBase. Check back soon.',
  },

  // ── Trial & pricing ────────────────────────────────────────────────────────
  trialDays: 30,
  currencySymbol: '$',
  // One price per company account, never per user. Plans differ only by how many entities and
  // people they allow — every plan gets every feature. An entity is a separate checklist: a company,
  // subsidiary or (for firms) a client. In the app each entity is a department.
  // Yearly = 10 months (2 months free).
  plans: [
    {
      id: 'solo', name: 'Solo', monthly: 29, yearly: 290, seats: 10, departments: 1,
      blurb: 'For one team or one company.',
      quote: 'That’s just a lunch.',
      features: ['1 entity', 'Up to 10 people'],
    },
    {
      id: 'team', name: 'Team', monthly: 59, yearly: 590, seats: 30, departments: 3, popular: true,
      blurb: 'For several departments, or a small group of companies.',
      quote: 'Cheaper than one awkward “did you do it yet?” meeting.',
      features: ['Up to 3 entities', 'Up to 30 people', 'All-entities overview for owners'],
    },
    {
      id: 'firm', name: 'Firm', monthly: 99, yearly: 990, seats: 50, departments: 5,
      blurb: 'For larger teams, groups of companies, or firms closing for clients.',
      quote: 'Cheaper than hiring someone to chase everyone.',
      features: ['Up to 5 entities', 'Up to 50 people', 'All-entities overview', 'Priority email support'],
    },
  ],
  // Included in every plan (shown under the pricing cards).
  everyPlan: [
    'Daily reminder emails & Monday summary', 'Tick tasks off straight from email', 'Team time-off calendar with backups',
    'Monthly, quarterly & yearly tasks', 'Working-day, weekend- and holiday-aware deadlines', 'Dashboard with overdue & late tracking',
    'Excel import & export', 'Full history, plus optional review sign-off',
    'Real-time updates for the whole team', 'Works on desktop, tablet and phone',
  ],
  // Optional features. Goals (weekly/monthly personal goals) is built but switched off.
  features: { goals: false },

  // Tutorial videos for the Learn page (Help menu → Learn). Paste a YouTube, Loom or Vimeo link
  // (or an .mp4 URL) next to a lesson to show the video above its steps. Empty = steps only.
  tutorialVideos: {
    basics: '', done: '', review: '', email: '', timeoff: '',
    build: '', deadlines: '', team: '', entities: '', track: '', approve: '', export: '',
  },
  // During the free month the account gets this plan's limits (everything unlocked).
  trialPlan: 'firm',

  // ── Billing (web) ──────────────────────────────────────────────────────────
  // Create one Stripe Payment Link per plan/interval and paste the URLs here.
  // MonthBase appends ?client_reference_id=<workspace id>&prefilled_email=<email>
  // so the Stripe webhook (supabase/functions/stripe-webhook) can activate the
  // right workspace.
  // Stripe product names must contain the plan name ("MonthBase Solo" / "Team" / "Firm").
  paymentLinks: {   // Stripe TEST links — swap for the live ones before launch
    solo_monthly:  'https://buy.stripe.com/test_8x25kEeaMdjaanKaSacbC06',   // $29 / month
    solo_yearly:   'https://buy.stripe.com/test_9B6dRa5Ega6YbrO3pIcbC07',   // $290 / year
    team_monthly:  'https://buy.stripe.com/test_00wcN63w8a6Y1Red0icbC08',   // OLD $79 / month — replace with the $59 link
    team_yearly:   'https://buy.stripe.com/test_14AcN68Qscf62Vi3pIcbC09',   // OLD $790 / year — replace with the $590 link
    firm_monthly:  'https://buy.stripe.com/test_cNi8wQ9UwfridzW5xQcbC0a',   // OLD $199 / month — replace with the $99 link
    firm_yearly:   'https://buy.stripe.com/test_cNi9AU2s4cf60Na4tMcbC0b',   // OLD $1,990 / year — replace with the $990 link
  },

  // Stripe customer portal link (Settings → Billing → "Manage subscription").
  customerPortalUrl: 'https://billing.stripe.com/p/login/test_cNi3cw0jW2EweE0d0icbC00',   // TEST — swap for live before launch

  // ── Billing (iPhone app, via RevenueCat + Apple In-App Purchase) ───────────
  // Apple requires in-app purchases for subscriptions bought inside the app.
  // Create the products in App Store Connect, add them to RevenueCat, then paste
  // RevenueCat's public iOS API key and your App Store product IDs here.
  revenuecat: {
    iosApiKey: '',   // appl_...
    products: {
      solo_monthly: 'monthwise.solo.monthly', solo_yearly: 'monthwise.solo.yearly',
      team_monthly: 'monthwise.team.monthly', team_yearly: 'monthwise.team.yearly',
      firm_monthly: 'monthwise.firm.monthly', firm_yearly: 'monthwise.firm.yearly',
    },
  },

  // ── Company / legal ────────────────────────────────────────────────────────
  // Shown on privacy.html and terms.html. Fill in your registered business name,
  // a contact email you actually read, and the state/country whose laws apply.
  legalName: 'MonthBase',          // e.g. 'Solane Systems LLC'
  legalJurisdiction: '',           // e.g. 'the State of Florida, USA'
  supportEmail: 'support@monthbase.org',
  privacyUrl: 'privacy.html',      // App Store Connect needs the full address: <appUrl>privacy.html
  termsUrl: 'terms.html',
};
