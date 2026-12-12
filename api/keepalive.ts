// ============================================================================
// api/keepalive — daily "still alive" ping to Supabase (Vercel Cron).
// ----------------------------------------------------------------------------
// Supabase pauses Free-plan projects after ~7 days with too little database
// activity. Vercel Cron calls this once a day (see `crons` in vercel.json); it
// runs one tiny, harmless count query so the project always shows activity,
// even in a week when nobody opens the app.
//
// Auth: Vercel Cron sends `Authorization: Bearer <CRON_SECRET>` by itself when
// the CRON_SECRET env var is set (it already is — api/send-reminders uses it).
// Secrets (Vercel env): CRON_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
// ============================================================================
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const secret = process.env.CRON_SECRET;
  const header = req.headers['authorization'];
  if (!secret || header !== `Bearer ${secret}`) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    res.status(500).json({ error: 'missing supabase env' });
    return;
  }

  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  // A count with head:true returns no rows — just proof the database answered.
  // notification_reminders already has service_role grants (send-reminders).
  const { count, error } = await db
    .from('notification_reminders')
    .select('id', { count: 'exact', head: true });

  if (error) {
    console.error('keepalive: query failed', error.message);
    res.status(500).json({ ok: false, error: error.message });
    return;
  }
  res.status(200).json({ ok: true, at: new Date().toISOString(), rows: count ?? 0 });
}
