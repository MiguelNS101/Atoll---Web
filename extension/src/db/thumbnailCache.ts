import {
  getExtensionBrowserApi,
  isExtensionRuntime,
  type BrowserTabsAdapter,
} from '../browser/tabsAdapter';
import type { AtollDatabase } from './atollDb';

export const MAX_LOCAL_THUMBNAILS = 150;
export const THUMBNAIL_MAX_WIDTH = 320;
export const THUMBNAIL_WEBP_QUALITY = 0.6;
export const THUMBNAIL_JPEG_QUALITY = 0.6;

/**
 * Converts a `data:` image URL into a binary `Blob` without network calls.
 * Safe in Service Workers, browser windows, and Node/Vitest.
 */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  const trimmed = dataUrl.trim();
  if (!trimmed) {
    return null;
  }

  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(trimmed);
  if (!match) {
    return null;
  }

  const mimeType = match[1]?.trim() || 'image/webp';
  const isBase64 = Boolean(match[2]);
  const rawPayload = match[3] ?? '';

  try {
    if (isBase64) {
      if (typeof globalThis.atob === 'function') {
        const binary = globalThis.atob(rawPayload);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        return new Blob([bytes], { type: mimeType });
      }
    }
    const decoded = decodeURIComponent(rawPayload);
    return new Blob([decoded], { type: mimeType });
  } catch {
    return new Blob([rawPayload], { type: mimeType });
  }
}

/**
 * Stores a local tab thumbnail Blob in Dexie (`tabThumbnails`) with an automatic
 * LRU cap of 150 entries (evicting the oldest entries by `updatedAt`).
 *
 * Accepts either a `Blob` (preferred) or a legacy `dataUrl` string (converted to `Blob`).
 * SECURITY / SYNC GUARANTEE: This function NEVER writes to `syncOutbox`.
 */
export async function saveLocalThumbnail(
  db: AtollDatabase,
  canonicalUrl: string,
  image: Blob | string,
  nowMs: number = Date.now(),
): Promise<void> {
  const normalizedKey = canonicalUrl.trim();
  if (!normalizedKey) {
    return;
  }

  let blob: Blob | null = null;
  if (image instanceof Blob) {
    blob = image.size > 0 ? image : null;
  } else if (typeof image === 'string') {
    const trimmed = image.trim();
    if (!trimmed) {
      return;
    }
    blob = dataUrlToBlob(trimmed) ?? new Blob([trimmed], { type: 'image/webp' });
  }

  if (!blob) {
    return;
  }

  const blobToStore = blob;

  await db.transaction('rw', db.tabThumbnails, async () => {
    await db.tabThumbnails.put({
      canonicalUrl: normalizedKey,
      blob: blobToStore,
      updatedAt: Math.floor(nowMs),
    });

    const totalCount = await db.tabThumbnails.count();
    if (totalCount > MAX_LOCAL_THUMBNAILS) {
      const excess = totalCount - MAX_LOCAL_THUMBNAILS;
      const oldestKeys = await db.tabThumbnails
        .orderBy('updatedAt')
        .limit(excess)
        .primaryKeys();

      if (oldestKeys.length > 0) {
        await db.tabThumbnails.bulkDelete(oldestKeys);
      }
    }
  });
}

/**
 * Deletes all local tab thumbnails without touching islands, tabs, bookmarks, or syncOutbox.
 */
export async function clearLocalThumbnailCache(db: AtollDatabase): Promise<void> {
  await db.tabThumbnails.clear();
}

/**
 * Returns the number of locally cached tab preview images.
 */
export async function countLocalThumbnails(db: AtollDatabase): Promise<number> {
  return db.tabThumbnails.count();
}

/**
 * Compresses a captured image data URL down to `maxWidth` (320px) as a WebP `Blob`
 * (quality 0.60, with automatic JPEG fallback).
 *
 * Works both in MV3 Service Workers (`OffscreenCanvas` + `createImageBitmap`)
 * and in DOM contexts (`HTMLCanvasElement` + `toBlob`).
 */
export async function compressThumbnailToBlob(
  rawDataUrl: string,
  maxWidth: number = THUMBNAIL_MAX_WIDTH,
  quality: number = THUMBNAIL_WEBP_QUALITY,
): Promise<Blob | null> {
  if (!rawDataUrl || !rawDataUrl.startsWith('data:image/')) {
    return null;
  }

  // Path 1: Service Worker & modern browser OffscreenCanvas + createImageBitmap
  if (
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function'
  ) {
    try {
      const sourceBlob = dataUrlToBlob(rawDataUrl);
      if (!sourceBlob) {
        return null;
      }
      const bitmap = await createImageBitmap(sourceBlob);
      try {
        const naturalWidth = bitmap.width;
        const naturalHeight = bitmap.height;
        if (naturalWidth <= 0 || naturalHeight <= 0) {
          return null;
        }

        const scale = naturalWidth > maxWidth ? maxWidth / naturalWidth : 1;
        const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
        const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

        const canvas = new OffscreenCanvas(targetWidth, targetHeight);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          return null;
        }
        ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

        try {
          const webpBlob = await canvas.convertToBlob({
            type: 'image/webp',
            quality,
          });
          if (webpBlob && webpBlob.size > 0 && webpBlob.type === 'image/webp') {
            return webpBlob;
          }
        } catch {
          // Fallback to JPEG below
        }

        const jpegBlob = await canvas.convertToBlob({
          type: 'image/jpeg',
          quality: THUMBNAIL_JPEG_QUALITY,
        });
        return jpegBlob && jpegBlob.size > 0 ? jpegBlob : null;
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall through to DOM canvas path if available
    }
  }

  // Path 2: DOM HTMLCanvasElement fallback
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  return new Promise<Blob | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const naturalWidth = img.naturalWidth || img.width;
        const naturalHeight = img.naturalHeight || img.height;
        if (naturalWidth <= 0 || naturalHeight <= 0) {
          resolve(null);
          return;
        }

        const scale = naturalWidth > maxWidth ? maxWidth / naturalWidth : 1;
        const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
        const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }

        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

        canvas.toBlob(
          (webpBlob) => {
            if (webpBlob && webpBlob.size > 0 && webpBlob.type === 'image/webp') {
              resolve(webpBlob);
              return;
            }
            canvas.toBlob(
              (jpegBlob) => {
                resolve(jpegBlob && jpegBlob.size > 0 ? jpegBlob : null);
              },
              'image/jpeg',
              THUMBNAIL_JPEG_QUALITY,
            );
          },
          'image/webp',
          quality,
        );
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = rawDataUrl;
  });
}

/**
 * Captures the currently visible browser tab screenshot via `tabs.captureVisibleTab`
 * and compresses it locally to <=320px WebP/JPEG Blob.
 *
 * Silently returns `null` in Web Preview, Node/Vitest, or when the browser blocks capture.
 */
export async function captureCompressedActiveTabThumbnail(
  tabsAdapter?: BrowserTabsAdapter,
): Promise<Blob | null> {
  try {
    let rawDataUrl: string | null = null;

    if (typeof tabsAdapter?.captureVisibleTab === 'function') {
      rawDataUrl = await tabsAdapter.captureVisibleTab();
    } else {
      const api = getExtensionBrowserApi();
      if (api && typeof api.tabs?.captureVisibleTab === 'function') {
        const captured = await api.tabs.captureVisibleTab(undefined, {
          format: 'jpeg',
          quality: 60,
        });
        rawDataUrl =
          typeof captured === 'string' && captured.startsWith('data:image/')
            ? captured
            : null;
      }
    }

    if (!rawDataUrl) {
      return null;
    }

    return await compressThumbnailToBlob(rawDataUrl, THUMBNAIL_MAX_WIDTH, THUMBNAIL_WEBP_QUALITY);
  } catch {
    return null;
  }
}

/**
 * Captures a raw visible tab screenshot with a short timeout so tab-capture flows
 * are never stalled, then compresses to Blob and stores asynchronously in the background.
 */
export async function captureActiveTabThumbnailInBackground(
  db: AtollDatabase,
  canonicalUrl: string,
  tabsAdapter?: BrowserTabsAdapter,
): Promise<void> {
  if (!isExtensionRuntime()) {
    return;
  }

  let rawDataUrl: string | null = null;
  try {
    const capturePromise =
      typeof tabsAdapter?.captureVisibleTab === 'function'
        ? tabsAdapter.captureVisibleTab()
        : (async () => {
            const api = getExtensionBrowserApi();
            if (!api || typeof api.tabs?.captureVisibleTab !== 'function') {
              return null;
            }
            const res = await api.tabs.captureVisibleTab(undefined, {
              format: 'jpeg',
              quality: 60,
            });
            return typeof res === 'string' && res.startsWith('data:image/') ? res : null;
          })();

    rawDataUrl = await Promise.race<string | null>([
      capturePromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 150)),
    ]);
  } catch {
    return;
  }

  if (!rawDataUrl) {
    return;
  }

  const capturedFrame = rawDataUrl;
  void compressThumbnailToBlob(capturedFrame, THUMBNAIL_MAX_WIDTH, THUMBNAIL_WEBP_QUALITY)
    .then(async (compressedBlob) => {
      if (compressedBlob) {
        await saveLocalThumbnail(db, canonicalUrl, compressedBlob);
      }
    })
    .catch(() => {
      // Ignore background compression/storage failures silently
    });
}

/**
 * Returns the browser's high-resolution local `/_favicon/` URL when running inside
 * a Chromium extension runtime (with `favicon` permission), or `null` otherwise.
 */
export function getBrowserFaviconUrl(pageUrl: string, size: number = 64): string | null {
  if (!isExtensionRuntime()) {
    return null;
  }
  const api = getExtensionBrowserApi();
  // Only Chromium/Opera MV3 exposes chrome.runtime.getURL + /_favicon/
  const g = globalThis as unknown as {
    chrome?: { runtime?: { id?: string; getURL?: (p: string) => string } };
  };
  if (!g.chrome?.runtime?.id) {
    return null;
  }

  const relativePath = `/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=${size}`;
  if (typeof api?.runtime?.getURL === 'function') {
    return api.runtime.getURL(relativePath);
  }
  if (typeof g.chrome.runtime.getURL === 'function') {
    return g.chrome.runtime.getURL(relativePath);
  }
  return relativePath;
}
