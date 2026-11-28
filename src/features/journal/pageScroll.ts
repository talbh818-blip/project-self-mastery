// ============================================================================
// The element that actually scrolls the page.
// ----------------------------------------------------------------------------
// The global CSS gives html/body/#root `height: 100%` plus `overflow-x: hidden`
// on both — which turns <body> itself into the scroll container (window.scrollY
// stays 0). Other browsers / future CSS may scroll the document instead, so ask
// rather than assume.
// ============================================================================
export function pageScroller(): HTMLElement {
  const b = document.body;
  const oy = getComputedStyle(b).overflowY;
  if ((oy === 'auto' || oy === 'scroll') && b.scrollHeight > b.clientHeight + 1) {
    return b;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** Listen to page scrolls wherever they happen (body or document). Inner
 *  scrollers (chip strips, sheets) are ignored. */
export function onPageScroll(handler: () => void): () => void {
  const h = (e: Event) => {
    const t = e.target;
    if (t === document || t === document.body || t === document.documentElement) handler();
  };
  document.addEventListener('scroll', h, { capture: true, passive: true });
  return () => document.removeEventListener('scroll', h, { capture: true });
}
