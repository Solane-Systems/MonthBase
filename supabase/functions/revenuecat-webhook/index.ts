// MonthBase — RevenueCat webhook (Supabase Edge Function)
// Keeps organizations.plan / subscription_status in sync with Apple In-App Purchases.
// The iPhone app uses the workspace id as the RevenueCat "app user id".
//
// Secrets:   supabase secrets set REVENUECAT_WEBHOOK_AUTH=<long random string> \
//              PRODUCT_PLAN_MAP='{"monthwise.team.monthly":"team", ...}'
// RevenueCat: Project → Integrations → Webhooks
//              URL: https://<project>.supabase.co/functions/v1/revenuecat-webhook
//              Authorization header: Bearer <REVENUECAT_WEBHOOK_AUTH>
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const AUTH = Deno.env.get('REVENUECAT_WEBHOOK_AUTH') || '';
const PRODUCT_PLAN: Record<string, string> = JSON.parse(Deno.env.get('PRODUCT_PLAN_MAP') || '{}');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LEGACY: Record<string, string> = { starter: 'solo', business: 'firm' };   // old plan names
const planFromProduct = (id?: string) => {
  if (id && PRODUCT_PLAN[id]) return PRODUCT_PLAN[id];
  const m = id?.match(/solo|team|firm|starter|business/)?.[0];
  return m ? (LEGACY[m] ?? m) : null;
};

Deno.serve(async (req) => {
  if (!AUTH || req.headers.get('Authorization') !== `Bearer ${AUTH}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  const { event } = await req.json().catch(() => ({ event: null }));
  if (!event) return new Response('Bad request', { status: 400 });

  const orgId: string = event.app_user_id;
  if (!UUID.test(orgId || '')) return new Response(JSON.stringify({ ignored: 'not a workspace id' }), { status: 200 });

  const expires = event.expiration_at_ms ? new Date(event.expiration_at_ms).toISOString() : null;
  const row: Record<string, unknown> = {};
  switch (event.type) {
    case 'INITIAL_PURCHASE':
    case 'RENEWAL':
    case 'UNCANCELLATION':
    case 'PRODUCT_CHANGE':
    case 'SUBSCRIPTION_EXTENDED':
      row.subscription_status = 'active';
      row.current_period_end = expires;
      break;
    case 'CANCELLATION':          // auto-renew turned off: keep access until the period ends
      row.subscription_status = 'canceled';
      row.current_period_end = expires;
      break;
    case 'EXPIRATION':
      row.subscription_status = 'canceled';
      row.current_period_end = expires ?? new Date().toISOString();
      break;
    case 'BILLING_ISSUE':
      row.subscription_status = 'past_due';
      break;
    default:
      return new Response(JSON.stringify({ ignored: event.type }), { status: 200 });
  }
  const plan = planFromProduct(event.type === 'PRODUCT_CHANGE' ? event.new_product_id : event.product_id);
  if (plan) row.plan = plan;

  const { error } = await db.from('organizations').update(row).eq('id', orgId);
  if (error) {
    console.error(error);
    return new Response(`Update failed: ${error.message}`, { status: 500 });
  }
  return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
});
