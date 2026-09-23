// ─────────────────────────────────────────────────────────────────────────────
//  MonthWise configuration
//  This is the only file you need to edit to go live.
// ─────────────────────────────────────────────────────────────────────────────
window.MONTHWISE_CONFIG = {
  // ── Backend ────────────────────────────────────────────────────────────────
  // Leave both blank to run in DEMO MODE: everything is stored in this browser
  // only (great for trying the app, NOT for real teams).
  // To go live, create a Supabase project, run supabase/schema.sql in its SQL
  // editor, then paste the project URL and the public "anon" key here.
  supabaseUrl: '',
  supabaseAnonKey: '',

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

  // ── Company / legal ────────────────────────────────────────────────────────
  supportEmail: 'support@monthwise.app',
  privacyUrl: '',   // required for the App Store
  termsUrl: '',
};
