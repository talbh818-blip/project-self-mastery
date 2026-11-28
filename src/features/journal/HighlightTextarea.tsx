// ============================================================================
// HighlightTextarea — a normal, fully editable textarea that can paint some of
// its own sentences (red = "check this", amber = "the recognizer wasn't sure").
// ----------------------------------------------------------------------------
// Technique: a "backdrop" div behind a transparent textarea, with the exact
// same font / padding / wrapping, renders the same text with <mark>s; the
// textarea on top keeps the caret, selection and typing. The textarea GROWS
// with its text (no inner scrollbar), so both layers always wrap identically;
// the surrounding sheet is what scrolls.
// A mark follows its text: once the user edits a flagged sentence, its exact
// text no longer exists and the colour simply disappears.
// ============================================================================
import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';

export type TextMark = { text: string; tone: 'flag' | 'unsure' };

export type HighlightTextareaHandle = {
  focus: () => void;
  /** Select the first occurrence of `text` (scrolls it into view). */
  selectText: (text: string) => boolean;
  textarea: () => HTMLTextAreaElement | null;
};

const BOX =
  'w-full min-h-[46vh] sm:min-h-[340px] px-4 py-3.5 text-[16px] leading-[1.9] whitespace-pre-wrap break-words font-[inherit]';

export const HighlightTextarea = forwardRef<
  HighlightTextareaHandle,
  {
    value: string;
    onChange: (v: string) => void;
    marks: TextMark[];
    placeholder?: string;
    onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  }
>(function HighlightTextarea({ value, onChange, marks, placeholder, onKeyDown }, ref) {
  const taRef = useRef<HTMLTextAreaElement>(null);

  // Auto-grow: height follows the content.
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight}px`;
  }, [value]);

  useImperativeHandle(ref, () => ({
    focus: () => taRef.current?.focus(),
    selectText: (text: string) => {
      const ta = taRef.current;
      if (!ta) return false;
      const at = ta.value.indexOf(text);
      if (at < 0) return false;
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(at, at + text.length);
      // Bring the sentence into view inside the scrolling sheet (rough line
      // estimate: ~30px per line of this box).
      const root = ta.closest('[data-scroll-root]');
      if (root) {
        const lines = ta.value.slice(0, at).split('\n').length;
        const rect = ta.getBoundingClientRect();
        const rootRect = root.getBoundingClientRect();
        const lineY = rect.top + Math.min(rect.height, lines * 30);
        root.scrollBy({ top: lineY - rootRect.top - rootRect.height / 3, behavior: 'smooth' });
      }
      return true;
    },
    textarea: () => taRef.current,
  }));

  // Build the backdrop: text with the marked ranges wrapped.
  const painted = useMemo(() => {
    type Range = { s: number; e: number; tone: TextMark['tone'] };
    const ranges: Range[] = [];
    for (const m of marks) {
      const needle = m.text.trim();
      if (needle.length < 2) continue;
      let from = 0;
      for (;;) {
        const at = value.indexOf(needle, from);
        if (at < 0) break;
        ranges.push({ s: at, e: at + needle.length, tone: m.tone });
        from = at + needle.length;
      }
    }
    ranges.sort((a, b) => a.s - b.s || (a.tone === 'flag' ? -1 : 1));
    const out: ReactNode[] = [];
    let pos = 0;
    ranges.forEach((r, i) => {
      if (r.s < pos) return; // overlapping — first (red) wins
      if (r.s > pos) out.push(value.slice(pos, r.s));
      out.push(
        <mark
          key={i}
          className={`rounded-[4px] text-transparent ${
            r.tone === 'flag' ? 'bg-red-500/30 shadow-[inset_0_-2px_0_rgba(239,68,68,0.9)]' : 'bg-amber-400/25'
          }`}
        >
          {value.slice(r.s, r.e)}
        </mark>,
      );
      pos = r.e;
    });
    out.push(value.slice(pos));
    // A trailing newline needs a character after it to keep the same height.
    out.push('​');
    return out;
  }, [value, marks]);

  return (
    <div className="relative rounded-2xl border border-surface-border bg-surface-base/60 focus-within:border-forest-700/60 transition-colors">
      <div
        aria-hidden
        dir="rtl"
        className={`${BOX} absolute inset-0 overflow-hidden text-transparent pointer-events-none select-none`}
      >
        {painted}
      </div>
      <textarea
        ref={taRef}
        dir="rtl"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        spellCheck={false}
        className={`${BOX} relative block resize-none overflow-hidden bg-transparent text-ink-100 placeholder:text-ink-500 caret-forest-500 focus:outline-none`}
      />
    </div>
  );
});
