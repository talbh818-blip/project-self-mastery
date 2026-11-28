// ============================================================================
// api/check-text — "did speech-to-text get this right?" (Vercel, Node runtime)
// ----------------------------------------------------------------------------
// While the user reads an old notebook aloud into the journal ("הוסף כתיבה"),
// every finished sentence is sent here. Claude flags sentences that look like a
// RECOGNITION error (a word that doesn't fit, a broken / meaningless phrase, a
// cut-off sentence) — not style, slang or missing punctuation — with a short
// Hebrew reason and, when it's confident, a corrected version. The app paints
// flagged sentences red in real time so the user can fix them on the spot.
//
// POST { sentences: [{ id, text }], context? }  +  Authorization: Bearer <JWT>
//   → { available: true, results: [{ id, flagged, reason, suggestion }] }
//   → { available: false }  when ANTHROPIC_API_KEY isn't configured (the app
//     then falls back to marking only words the recognizer was unsure of).
//
// Env: ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
// Only signed-in users of the app can call it (the JWT is verified).
// ============================================================================
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

const MAX_SENTENCES = 12;
const MAX_SENTENCE_CHARS = 500;
const MAX_CONTEXT_CHARS = 1500;

const SYSTEM = `You review Hebrew sentences produced by speech-to-text, in real time, while a person reads their old handwritten notebooks (personal journaling, reflections, visions) aloud into a journal app.

Flag a sentence ONLY when it very likely contains a recognition error:
- a word that sounds like a more likely word but makes no sense here
- a broken, garbled or meaningless phrase
- a sentence that is clearly cut off or merged with noise
Do NOT flag: style, slang, informal or personal phrasing, missing punctuation, spelling variants, short fragments that still make sense, or unusual-but-sensible content.

For each sentence return:
- flagged: true / false
- reason: when flagged, a very short Hebrew reason (up to 8 words), e.g. "המילה 'עכבר' לא מתאימה כאן"; otherwise ""
- suggestion: when flagged AND you are confident, the corrected full sentence in Hebrew; otherwise ""

Use the preceding text only as context; judge only the sentences given. When unsure, do not flag.`;

const ResultSchema = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      flagged: z.boolean(),
      reason: z.string(),
      suggestion: z.string(),
    }),
  ),
});

type Sentence = { id: string; text: string };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method not allowed' });
    return;
  }
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    res.status(500).json({ error: 'server not configured' });
    return;
  }

  // Only signed-in users of the app.
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  const jwt = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth, error: authErr } = await db.auth.getUser(jwt);
  if (authErr || !auth.user) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    res.status(200).json({ available: false });
    return;
  }

  const body = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}) as {
    sentences?: unknown;
    context?: unknown;
  };
  const sentences: Sentence[] = (Array.isArray(body.sentences) ? body.sentences : [])
    .filter(
      (s): s is Sentence =>
        !!s && typeof (s as Sentence).id === 'string' && typeof (s as Sentence).text === 'string',
    )
    .slice(0, MAX_SENTENCES)
    .map((s) => ({ id: s.id.slice(0, 64), text: s.text.slice(0, MAX_SENTENCE_CHARS) }))
    .filter((s) => s.text.trim().length > 0);
  if (sentences.length === 0) {
    res.status(200).json({ available: true, results: [] });
    return;
  }
  const context = typeof body.context === 'string' ? body.context.slice(-MAX_CONTEXT_CHARS) : '';

  const user =
    (context ? `Preceding text (context only):\n${context}\n\n` : '') +
    `Sentences to check (JSON):\n${JSON.stringify(sentences)}`;

  try {
    const client = new Anthropic();
    const response = await client.beta.messages.parse({
      model: 'claude-opus-5-5',
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: user }],
      // A quick, focused check — low effort keeps it fast enough to feel live.
      output_config: { effort: 'low', format: betaZodOutputFormat(ResultSchema) },
    });
    if (response.stop_reason === 'refusal' || !response.parsed_output) {
      res.status(200).json({ available: true, results: [] });
      return;
    }
    const ids = new Set(sentences.map((s) => s.id));
    const results = response.parsed_output.results
      .filter((r) => ids.has(r.id))
      .map((r) => ({
        id: r.id,
        flagged: r.flagged,
        reason: r.reason.slice(0, 120),
        suggestion: r.suggestion.slice(0, MAX_SENTENCE_CHARS),
      }));
    res.status(200).json({ available: true, results });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      res.status(429).json({ error: 'rate limited' });
      return;
    }
    if (err instanceof Anthropic.AuthenticationError) {
      console.error('[check-text] bad ANTHROPIC_API_KEY');
      res.status(200).json({ available: false });
      return;
    }
    console.error('[check-text]', err);
    res.status(502).json({ error: 'check failed' });
  }
}
