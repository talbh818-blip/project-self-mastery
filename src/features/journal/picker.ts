// ============================================================================
// Google Picker — lets the user choose ONE existing Google Doc as the journal
// backup target (instead of the app creating a new one).
// ----------------------------------------------------------------------------
// Why the Picker and not "paste a link": the app only holds the `drive.file`
// scope, which reaches files the app created OR files the user explicitly
// picked in the Picker. `setAppId(<Cloud project number>)` is what grants the
// app access to the picked file — no wider Drive access is ever requested.
//
// Needs (public, browser-side):
//   • VITE_GOOGLE_PICKER_API_KEY — a Google Cloud API key restricted to the
//     Google Picker API + this site's URL. Without it the "choose an existing
//     doc" option is simply hidden (creating a new doc still works).
//   • The OAuth access token from the connect round-trip (drive.file).
// ============================================================================

const API_KEY = (import.meta.env.VITE_GOOGLE_PICKER_API_KEY ?? '').trim();
/** Google Cloud project number of the OAuth client (public, not a secret). */
const APP_ID = '750870513917';
const GDOC_MIME = 'application/vnd.google-apps.document';

/** False when the build has no Picker API key → only "new doc" is offered. */
export const pickerAvailable = API_KEY.length > 0;

export type PickedDoc = { id: string; name: string };

type PickerData = { action: string; docs?: { id: string; name?: string }[] };
type PickerInstance = { setVisible(v: boolean): void; dispose(): void };
type PickerBuilder = {
  addView(view: unknown): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setLocale(locale: string): PickerBuilder;
  setTitle(title: string): PickerBuilder;
  setCallback(cb: (data: PickerData) => void): PickerBuilder;
  build(): PickerInstance;
};
type DocsView = {
  setMimeTypes(mimeTypes: string): DocsView;
  setMode(mode: string): DocsView;
};
type PickerApi = {
  DocsView: new (viewId: string) => DocsView;
  PickerBuilder: new () => PickerBuilder;
  ViewId: { DOCUMENTS: string };
  DocsViewMode: { LIST: string };
  Action: { PICKED: string; CANCEL: string };
};

declare global {
  interface Window {
    gapi?: { load(name: string, cb: () => void): void };
    google?: { picker?: PickerApi };
  }
}

let loading: Promise<PickerApi> | null = null;

function loadPicker(): Promise<PickerApi> {
  if (window.google?.picker) return Promise.resolve(window.google.picker);
  if (loading) return loading;
  loading = new Promise<PickerApi>((resolve, reject) => {
    const fail = () => {
      loading = null;
      reject(new Error('לא הצלחנו לפתוח את רשימת המסמכים של Google'));
    };
    const init = () => {
      if (!window.gapi) return fail();
      window.gapi.load('picker', () => {
        if (window.google?.picker) resolve(window.google.picker);
        else fail();
      });
    };
    if (window.gapi) {
      init();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.onload = init;
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return loading;
}

/** Open the Picker on the user's Google Docs. Resolves with the chosen doc,
 *  or null if the user closed it without choosing. */
export async function openDocPicker(accessToken: string): Promise<PickedDoc | null> {
  if (!pickerAvailable) throw new Error('בחירת מסמך קיים עוד לא זמינה');
  const p = await loadPicker();
  return new Promise<PickedDoc | null>((resolve) => {
    const view = new p.DocsView(p.ViewId.DOCUMENTS)
      .setMimeTypes(GDOC_MIME)
      .setMode(p.DocsViewMode.LIST);
    const picker: PickerInstance = new p.PickerBuilder()
      .addView(view)
      .setOAuthToken(accessToken)
      .setDeveloperKey(API_KEY)
      .setAppId(APP_ID)
      .setLocale('iw')
      .setTitle('בחר את המסמך לגיבוי היומן')
      .setCallback((data) => {
        if (data.action === p.Action.PICKED) {
          const doc = data.docs?.[0];
          picker.dispose();
          resolve(doc ? { id: doc.id, name: doc.name || 'מסמך ללא שם' } : null);
        } else if (data.action === p.Action.CANCEL) {
          picker.dispose();
          resolve(null);
        }
      })
      .build();
    picker.setVisible(true);
  });
}
