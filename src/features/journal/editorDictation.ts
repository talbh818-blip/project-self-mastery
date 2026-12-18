// ============================================================================
// editorDictation — read-aloud straight into a Tiptap editor.
// ----------------------------------------------------------------------------
// Shared by "+ כתיבה" (AddWritingSheet) and the mic button in the Vision
// toolbar (Vision page + the journal entry popup):
//   • the words being heard RIGHT NOW are drawn live at the caret (a
//     decoration — never saved, never in undo);
//   • every pause "finalizes" a chunk, which is typed in at the caret as real
//     text ("פסקה חדשה" → a new paragraph), so the normal autosave picks it up;
//   • while listening the editor gets the `is-dictating` class, which hides an
//     empty page's placeholder so the live words don't sit on top of it.
// ============================================================================
import { useCallback, useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { useDictation } from './dictation';

type InterimState = { text: string; on: boolean };

const interimKey = new PluginKey<InterimState>('dictationInterim');
const interimPlugin = new Plugin<InterimState>({
  key: interimKey,
  state: {
    init: () => ({ text: '', on: false }),
    apply: (tr, prev) => (tr.getMeta(interimKey) as InterimState | undefined) ?? prev,
  },
  props: {
    attributes(state): Record<string, string> {
      return interimKey.getState(state)?.on ? { class: 'is-dictating' } : {};
    },
    decorations(state) {
      const text = interimKey.getState(state)?.text;
      if (!text) return null;
      const pos = state.selection.head;
      const before = pos > 1 ? state.doc.textBetween(pos - 1, pos, '\n', '\n') : '';
      const shown = (before && !/\s$/.test(before) ? ' ' : '') + text;
      return DecorationSet.create(state.doc, [
        Decoration.widget(
          pos,
          () => {
            const span = document.createElement('span');
            span.className = 'dictation-interim';
            span.textContent = shown;
            return span;
          },
          { side: 1, key: `interim:${shown}` },
        ),
      ]);
    },
  },
});

/** Types a finished chunk at the caret — a space before it when needed, and
 *  "\n" (from "פסקה חדשה" / "שורה חדשה") as a new paragraph. */
function insertAtCaret(ed: Editor, chunk: string) {
  const { from } = ed.state.selection;
  const before = from > 1 ? ed.state.doc.textBetween(from - 1, from, '\n', '\n') : '';
  const glue = before && !/\s$/.test(before) && !/^[.,!?:\n]/.test(chunk) ? ' ' : '';
  const chain = ed.chain();
  (glue + chunk).split('\n').forEach((part, i) => {
    if (i > 0) chain.splitBlock();
    if (part) chain.insertContent({ type: 'text', text: part });
  });
  chain.scrollIntoView().run();
}

/**
 * Hebrew dictation wired into `editor` (it may change — e.g. the Vision
 * toolbar follows focus between the weekly and the daily editor; the text goes
 * to whichever is current). `onChunk` runs after each chunk is typed in.
 */
export function useEditorDictation(
  editor: Editor | null,
  onChunk?: (chunk: string, confidence: number) => void,
) {
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const onChunkRef = useRef(onChunk);
  onChunkRef.current = onChunk;

  const onFinal = useCallback((chunk: string, confidence: number) => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed || !ed.isEditable) return;
    insertAtCaret(ed, chunk);
    onChunkRef.current?.(chunk, confidence);
  }, []);
  const dictation = useDictation(onFinal);

  // The live-words plugin lives on the current editor only.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.registerPlugin(interimPlugin);
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(interimKey);
    };
  }, [editor]);

  // Feed it what's being heard right now.
  const on = dictation.listening || !!dictation.interim;
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const meta: InterimState = { text: dictation.interim, on };
    editor.view.dispatch(editor.state.tr.setMeta(interimKey, meta).setMeta('addToHistory', false));
    if (dictation.interim) {
      // Keep the words being spoken in view.
      editor.view.dom.querySelector('.dictation-interim')?.scrollIntoView({ block: 'nearest' });
    }
  }, [editor, dictation.interim, on]);

  return dictation;
}
