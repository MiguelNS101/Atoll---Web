import { inferTitleFromUrl, normalizeUrl } from '../core/urlNormalizer';
import type { AtollDatabase } from '../db/atollDb';
import { softDeleteEntity, upsertIslandTab } from '../db/outboxRepository';
import {
  findBindingByBrowserTabId,
  isTabMarkedAsParking,
  removeTabFromBinding,
} from './islandSessionStore';

const WEB_URL_REGEX = /^https?:\/\//i;

export interface LiveTabUpdateChangeInfo {
  status?: string;
  url?: string;
  title?: string;
  favIconUrl?: string;
}

export interface LiveTabSnapshot {
  url?: string;
  title?: string;
  favIconUrl?: string;
}

/**
 * Handles `tabs.onRemoved` for live-bound active islands:
 * - Ignores tabs temporarily locked by `markTabsAsParking` (Estacionar flow).
 * - Otherwise soft-deletes the corresponding `island_tab` in Dexie + `syncOutbox`
 *   and removes it from the local session binding.
 */
export async function handleBrowserTabRemoved(
  db: AtollDatabase,
  browserTabId: number,
  nowMs: number = Date.now(),
): Promise<boolean> {
  if (!Number.isInteger(browserTabId)) {
    return false;
  }

  if (await isTabMarkedAsParking(browserTabId)) {
    return false;
  }

  const found = await findBindingByBrowserTabId(browserTabId);
  if (!found) {
    return false;
  }

  const island = await db.islands.get(found.islandId);
  await removeTabFromBinding(found.islandId, found.islandTabId);

  if (!island || island.deletedAt !== null || island.status !== 'active') {
    return false;
  }

  const existingTab = await db.islandTabs.get(found.islandTabId);
  if (!existingTab || existingTab.deletedAt !== null) {
    return false;
  }

  await softDeleteEntity(db, 'island_tab', found.islandTabId, nowMs);
  return true;
}

/**
 * Handles `tabs.onUpdated` for live-bound active islands:
 * - When a bound tab finishes loading (`status === 'complete'`) on an `http(s)://` URL,
 *   updates `url`, `canonicalUrl`, `title`, `domain` (and `faviconUrl`) in Dexie + `syncOutbox`
 *   if anything changed.
 */
export async function handleBrowserTabUpdated(
  db: AtollDatabase,
  browserTabId: number,
  changeInfo: LiveTabUpdateChangeInfo,
  tab?: LiveTabSnapshot,
  nowMs: number = Date.now(),
): Promise<boolean> {
  if (!Number.isInteger(browserTabId)) {
    return false;
  }

  if (changeInfo.status !== 'complete') {
    return false;
  }

  const rawUrl = tab?.url ?? changeInfo.url;
  if (typeof rawUrl !== 'string' || !WEB_URL_REGEX.test(rawUrl)) {
    return false;
  }

  if (await isTabMarkedAsParking(browserTabId)) {
    return false;
  }

  const found = await findBindingByBrowserTabId(browserTabId);
  if (!found) {
    return false;
  }

  const island = await db.islands.get(found.islandId);
  if (!island || island.deletedAt !== null || island.status !== 'active') {
    return false;
  }

  const existingTab = await db.islandTabs.get(found.islandTabId);
  if (!existingTab || existingTab.deletedAt !== null) {
    return false;
  }

  let normalized;
  try {
    normalized = normalizeUrl(rawUrl);
  } catch {
    return false;
  }

  const rawTitle = (tab?.title ?? changeInfo.title ?? '').trim();
  const urlChanged = existingTab.canonicalUrl !== normalized.canonicalUrl;
  const nextTitle =
    rawTitle.length > 0
      ? rawTitle
      : urlChanged
        ? inferTitleFromUrl(normalized)
        : existingTab.title;
  const rawFavicon = (tab?.favIconUrl ?? changeInfo.favIconUrl ?? '').trim();
  const nextFaviconUrl = rawFavicon.length > 0 ? rawFavicon : existingTab.faviconUrl;

  const hasChanged =
    existingTab.url !== normalized.url ||
    existingTab.canonicalUrl !== normalized.canonicalUrl ||
    existingTab.title !== nextTitle ||
    existingTab.domain !== normalized.domain ||
    existingTab.faviconUrl !== nextFaviconUrl;

  if (!hasChanged) {
    return false;
  }

  await upsertIslandTab(
    db,
    {
      ...existingTab,
      url: normalized.url,
      canonicalUrl: normalized.canonicalUrl,
      title: nextTitle,
      domain: normalized.domain,
      faviconUrl: nextFaviconUrl,
      updatedAt: nowMs,
    },
    nowMs,
  );

  return true;
}
