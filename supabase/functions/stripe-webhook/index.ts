// MonthWise — Stripe webhook (Supabase Edge Function)
// Keeps organizations.plan / subscription_status in sync with Stripe.
//
// Deploy:   supabase functions deploy stripe-webhook --no-verify-jwt
// Secrets:  supabase secrets set STRIPE_SECRET_KEY=sk_live_... STRIPE_WEBHOOK_SECRET=whsec_... \
//             PRICE_PLAN_MAP='{"price_123":"starter","price_456":"team","price_789":"business"}'
// Stripe:   Developers → Webhooks → add endpoint https://<project>.supabase.co/functions/v1/stripe-webhook
//           Events: checkout.session.completed, customer.subscription.created,
//                   customer.subscription.updated, customer.subscription.deleted
import Stripe from 'https://esm.sh/stripe@16?target=deno';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, { httpClient: Stripe.createFetchHttpClient() });
const cryptoProvider = Stripe.createSubtleCryptoProvider();
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const PRICE_PLAN: Record<string, string> = JSON.parse(Deno.env.get('PRICE_PLAN_MAP') || '{}');

// Stripe status → MonthWise status
const STATUS: Record<string, string> = {
  trialing: 'active', active: 'active', past_due: 'past_due', unpaid: 'unpaid',
  canceled: 'canceled', incomplete: 'incomplete', incomplete_expired: 'canceled', paused: 'canceled',
};

async function applySubscription(sub: Stripe.Subscription, orgId?: string | null) {
  const priceId = sub.items.data[0]?.price?.id ?? '';
  const periodEnd = (sub as any).current_period_end ?? sub.items.data[0]?.current_period_end;
  const row: Record<string, unknown> = {
    stripe_subscription_id: sub.id,
    stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
    subscription_status: STATUS[sub.status] ?? 'canceled',
    current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
  };
  if (PRICE_PLAN[priceId]) row.plan = PRICE_PLAN[priceId];
  const q = db.from('organizations').update(row);
  const { error } = orgId ? await q.eq('id', orgId) : await q.eq('stripe_subscription_id', sub.id);
  if (error) throw error;
}

Deno.serve(async (req) => {
  const signature = req.headers.get('Stripe-Signature');
  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, signature!, Deno.env.get('STRIPE_WEBHOOK_SECRET')!, undefined, cryptoProvider);
  } catch (err) {
    return new Response(`Webhook signature verification failed: ${(err as Error).message}`, { status: 400 });
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        // The app sends the workspace id as client_reference_id on the Payment Link.
        const session = event.data.object as Stripe.Checkout.Session;
        const orgId = session.client_reference_id;
        if (orgId && session.subscription) {
          const sub = await stripe.subscriptions.retrieve(session.subscription as string);
          await applySubscription(sub, orgId);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        await applySubscription(event.data.object as Stripe.Subscription);
        break;
    }
    return new Response(JSON.stringify({ received: true }), { headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    console.error(err);
    return new Response(`Webhook handler failed: ${(err as Error).message}`, { status: 500 });
  }
});
