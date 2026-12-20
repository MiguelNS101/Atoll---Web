import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { atollDb } from '../db/atollDb';

/**
 * Zero-RAM-leak hook for reading local tab preview thumbnails on demand.
 *
 * - When `enabled === false` (e.g., List view), performs ZERO Dexie queries and holds
 *   ZERO decoded images or Object URLs in memory.
 * - When `enabled === true` (Grid view), reads the local `Blob` from IndexedDB,
 *   creates an ephemeral `URL.createObjectURL(blob)`, and revokes it deterministically
 *   in `useEffect` cleanup.
 * - Supports legacy `dataUrl` records seamlessly for backward compatibility.
 */
export function useTabThumbnailUrl(
  canonicalUrl: string,
  enabled: boolean,
): string | null {
  const entry = useLiveQuery(
    async () => {
      if (!enabled || !canonicalUrl) {
        return undefined;
      }
      return atollDb.tabThumbnails.get(canonicalUrl);
    },
    [enabled, canonicalUrl],
    undefined,
  );

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !entry) {
      setResolvedUrl(null);
      return;
    }

    if (entry.blob instanceof Blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const objectUrl = URL.createObjectURL(entry.blob);
      setResolvedUrl(objectUrl);
      return () => {
        URL.revokeObjectURL(objectUrl);
      };
    }

    if (typeof entry.dataUrl === 'string' && entry.dataUrl.length > 0) {
      setResolvedUrl(entry.dataUrl);
      return;
    }

    setResolvedUrl(null);
  }, [enabled, entry]);

  return enabled ? resolvedUrl : null;
}
