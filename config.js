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
  // Change this when you move to your own domain, e.g. 'https://app.monthwise.com/'.
  appUrl: 'https://solvane-system.github.io/MonthWise/',

  // ── Trial & pricing ────────────────────────────────────────────────────────
  trialDays: 30,
  currencySymbol: '$',
  // Prices are per workspace. Yearly = 2 months free. Adjust freely.
  plans: [
    {
      id: 'starter', name: 'Starter', monthly: 12, yearly: 120, seats: 3,
      blurb: 'For freelancers and very small teams.',
      features: ['Up to 3 team members', 'Unlimited tasks & categories', 'Owner + reviewer sign-off', 'Excel export'],
    },
    {
      id: 'team', name: 'Team', monthly: 39, yearly: 390, seats: 15, popular: true,
      blurb: 'For finance and project teams that close together.',
      features: ['Up to 15 team members', 'Everything in Starter', 'Team dashboard & late tracking', 'Holiday-aware deadlines', 'Real-time sync'],
    },
    {
      id: 'business', name: 'Business', monthly: 99, yearly: 990, seats: 50,
      blurb: 'For growing companies with multiple departments.',
      features: ['Up to 50 team members', 'Everything in Team', 'Multiple workspaces', 'Priority support'],
    },
  ],
  // Seats available while a workspace is on its free trial.
  trialSeats: 15,

  // ── Billing (web) ──────────────────────────────────────────────────────────
  // Create one Stripe Payment Link per plan/interval and paste the URLs here.
  // MonthWise appends ?client_reference_id=<workspace id>&prefilled_email=<email>
  // so the Stripe webhook (supabase/functions/stripe-webhook) can activate the
  // right workspace.
  paymentLinks: {
    starter_monthly: '', starter_yearly: '',
    team_monthly: '',    team_yearly: '',
    business_monthly: '', business_yearly: '',
  },
  // Stripe customer portal link (Settings → Billing → "Manage subscription").
  customerPortalUrl: '',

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
  supportEmail: 'support@monthwise.app',
  privacyUrl: '',   // required for the App Store
  termsUrl: '',
};
