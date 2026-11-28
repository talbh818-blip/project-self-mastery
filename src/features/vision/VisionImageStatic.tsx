// ============================================================================
// VisionImageStatic — show a stored vision image OUTSIDE the editor (journal
// cards, the journal reader). Resolves the private storage path to a signed
// URL through the same two-tier cache the editor uses, so an image that was
// seen once paints instantly afterwards.
// ============================================================================
import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { getCachedSignedUrl, signVisionImage } from './storage';

export function useSignedImageUrl(path: string | null): string | null | 'error' {
  const [url, setUrl] = useState<string | null | 'error'>(() =>
    path ? getCachedSignedUrl(path) : null,
  );
  useEffect(() => {
    if (!path) {
      setUrl(null);
      return;
    }
    const cached = getCachedSignedUrl(path);
    if (cached) {
      setUrl(cached);
      return;
    }
    let off = false;
    setUrl(null);
    signVisionImage(path)
      .then((u) => !off && setUrl(u))
      .catch(() => !off && setUrl('error'));
    return () => {
      off = true;
    };
  }, [path]);
  return url;
}

export function VisionImageStatic({
  path,
  className = '',
  alt = '',
}: {
  path: string;
  className?: string;
  alt?: string;
}) {
  const url = useSignedImageUrl(path);
  if (url === 'error') {
    return (
      <div className={`${className} flex items-center justify-center bg-surface-raised text-ink-500`}>
        <ImageOff size={20} />
      </div>
    );
  }
  if (!url) return <div className={`${className} bg-surface-raised animate-pulse`} />;
  return <img src={url} alt={alt} loading="lazy" draggable={false} className={className} />;
}
