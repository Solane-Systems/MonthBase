// ─────────────────────────────────────────────────────────────────────────────
//  MonthWise configuration
//  This is the only file you need to edit to go live.
// ─────────────────────────────────────────────────────────────────────────────
window.MONTHWISE_CONFIG = {
  // ── Backend ────────────────────────────────────────────────────────────────
  // Connected to the MonthWise Supabase project (schema: supabase/schema.sql).
  // Blank both values to run in DEMO MODE (data stays in the browser only).
  supabaseUrl: 'https://wglpkcargnkkanuddhdj.supabase.co',
  supabaseAnonKey: 'sb_publishable_DrQDh-5gWMoSTqeLmm3FVw_CfrU8Hko',   // public key — safe to ship

  // Public web address of the app (used for invite links and emails, and by the iPhone app).
  // Must match the Site URL in Supabase → Authentication → URL Configuration.
  appUrl: 'https://monthwise.org/',

  // ── Maintenance / coming soon ──────────────────────────────────────────────
  // on: true shows a "launching soon" page to everyone. To use the real app while it's on,
  // open <appUrl>?preview=<previewKey> once on each device (?preview=off turns it back off).
  // This only hides the app; to stop sign-ups entirely, also turn off
  // "Allow new users to sign up" in Supabase → Authentication → Sign In / Providers.
  maintenance: {
    on: true,
    previewKey: '20e08de68512',
    message: 'We’re putting the finishing touches on MonthWise. Check back soon.',
  },

  // ── Trial & pricing ────────────────────────────────────────────────────────
  trialDays: 30,
  currencySymbol: '$',
  // One price per company account. Plans differ only by how many departments and
  // people they allow — every plan gets every feature. Yearly ≈ 11 months (1 month free),
  // rounded to prices the App Store accepts.
  plans: [
    {
      id: 'starter', name: 'Starter', monthly: 25, yearly: 275, seats: 10, departments: 1,
      blurb: 'For one team getting its monthly routine in order.',
      features: ['1 department', 'Up to 10 people'],
    },
    {
      id: 'team', name: 'Team', monthly: 49, yearly: 540, seats: 30, departments: 3, popular: true,
      blurb: 'For growing teams that run a few departments.',
      features: ['Up to 3 departments', 'Up to 30 people', 'All-departments overview'],
    },
    {
      id: 'business', name: 'Business', monthly: 99, yearly: 1090, seats: 150, departments: 10,
      blurb: 'For companies running every department in one place.',
      features: ['Up to 10 departments', 'Up to 150 people', 'All-departments overview', 'Priority email support'],
    },
  ],
  // Included in every plan (shown under the pricing cards).
  everyPlan: [
    'Recurring monthly checklists', 'Owner & reviewer sign-off', 'Weekend- and holiday-aware deadlines',
    'Dashboard with overdue & late tracking', 'Real-time updates for the whole team', 'Excel export',
    'Works on desktop, tablet and phone',
  ],
  // During the free month the account gets this plan's limits (everything unlocked).
  trialPlan: 'business',

  // ── Billing (web) ──────────────────────────────────────────────────────────
  // Create one Stripe Payment Link per plan/interval and paste the URLs here.
  // MonthWise appends ?client_reference_id=<workspace id>&prefilled_email=<email>
  // so the Stripe webhook (supabase/functions/stripe-webhook) can activate the
  // right workspace.
  paymentLinks: {   // Stripe TEST links — swap for the live ones before launch
    starter_monthly:  'https://buy.stripe.com/test_cNi3cw0jW2EweE0d0icbC00',
    starter_yearly:   'https://buy.stripe.com/test_28EdRa2s45QI67ue4mcbC03',
    team_monthly:     'https://buy.stripe.com/test_8x2aEY4Ac3IAgM84tMcbC01',
    team_yearly:      'https://buy.stripe.com/test_6oUaEYd6Ia6Y0NagcucbC04',
    business_monthly: 'https://buy.stripe.com/test_fZuaEYaYA4MEeE02lEcbC02',
    business_yearly:  'https://buy.stripe.com/test_8x214oeaMbb20Naf8qcbC05',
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
      starter_monthly: 'monthwise.starter.monthly', starter_yearly: 'monthwise.starter.yearly',
      team_monthly: 'monthwise.team.monthly',       team_yearly: 'monthwise.team.yearly',
      business_monthly: 'monthwise.business.monthly', business_yearly: 'monthwise.business.yearly',
    },
  },

  // ── Company / legal ────────────────────────────────────────────────────────
  // Shown on privacy.html and terms.html. Fill in your registered business name,
  // a contact email you actually read, and the state/country whose laws apply.
  legalName: 'MonthWise',          // e.g. 'Solvane Systems LLC'
  legalJurisdiction: '',           // e.g. 'the State of Florida, USA'
  supportEmail: 'support@monthwise.org',
  privacyUrl: 'privacy.html',      // App Store Connect needs the full address: <appUrl>privacy.html
  termsUrl: 'terms.html',
};
