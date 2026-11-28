// ============================================================================
// Sentence check — client side of api/check-text (Claude flags dictation
// mistakes). Batches sentences so a fast reader doesn't fire one request per
// pause, and remembers whether the server has the feature at all.
// ============================================================================
import { supabase } from '../../lib/supabase';

export type CheckResult = { id: string; flagged: boolean; reason: string; suggestion: string };

/** null = not known yet; false = no ANTHROPIC_API_KEY on the server. */
let available: boolean | null = null;
export const smartCheckAvailable = () => available;

export async function checkSentences(
  sentences: { id: string; text: string }[],
  context: string,
): Promise<CheckResult[] | null> {
  if (available === false || sentences.length === 0) return null;
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return null;
  try {
    const res = await fetch('/api/check-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ sentences, context }),
    });
    if (!(res.headers.get('content-type') ?? '').includes('application/json')) {
      available = false; // no API behind the URL (local dev)
      return null;
    }
    const json = (await res.json()) as { available?: boolean; results?: CheckResult[] };
    if (json.available === false) {
      available = false;
      return null;
    }
    if (!res.ok) return null;
    available = true;
    return json.results ?? [];
  } catch {
    return null;
  }
}
