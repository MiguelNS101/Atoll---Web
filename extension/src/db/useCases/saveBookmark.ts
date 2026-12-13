import { mergeBookmarkDuplicate } from '../../core/bookmarkMerge';
import { categorizeBookmark } from '../../core/smartCategorizer';
import type { Bookmark } from '../../core/types';
import { inferTitleFromUrl, normalizeUrl } from '../../core/urlNormalizer';
import { generateUuidV7 } from '../../core/uuidv7';
import type { AtollDatabase } from '../atollDb';
import { upsertBookmark } from '../outboxRepository';

export interface SaveBookmarkInput {
  rawUrl: string;
  title?: string;
  folderPath?: string;
  tags?: string[];
  notes?: string;
  faviconUrl?: string | null;
  isFavorite?: boolean;
}

export interface SaveBookmarkResult {
  bookmark: Bookmark;
  status: 'created' | 'merged';
}

/**
 * Centralized offline-first use case to save a bookmark:
 * normalizes URL -> deduplicates active records by canonicalUrl -> merges or categorizes
 * -> atomically persists entity + syncOutbox entry.
 */
export async function saveBookmarkUseCase(
  db: AtollDatabase,
  input: SaveBookmarkInput,
  nowMs: number = Date.now(),
): Promise<SaveBookmarkResult> {
  const normalized = normalizeUrl(input.rawUrl);
  const explicitTitle = (input.title ?? '').trim();
  const titleWasInferred = explicitTitle.length === 0;
  const resolvedTitle = titleWasInferred ? inferTitleFromUrl(normalized) : explicitTitle;

  const candidates = await db.bookmarks
    .where('canonicalUrl')
    .equals(normalized.canonicalUrl)
    .toArray();
  const activeExisting = candidates.find((item) => item.deletedAt === null);

  if (activeExisting) {
    const categorized = categorizeBookmark({
      normalizedUrl: normalized,
      title: resolvedTitle,
      currentFolderPath: input.folderPath,
      existingTags: input.tags,
    });

    const existingTitleWasInferred =
      activeExisting.title === inferTitleFromUrl(normalized);

    const merged = mergeBookmarkDuplicate(
      {
        ...activeExisting,
        titleWasInferred: existingTitleWasInferred,
      },
      {
        url: normalized.url,
        canonicalUrl: normalized.canonicalUrl,
        title: resolvedTitle,
        domain: normalized.domain,
        subdomain: normalized.subdomain,
        folderPath: categorized.folderPath,
        tags: categorized.tags,
        notes: input.notes ?? '',
        faviconUrl: input.faviconUrl ?? null,
        isFavorite: Boolean(input.isFavorite),
        aiCategorized: categorized.matchedCategoryId !== null || categorized.tags.length > 0,
        titleWasInferred,
      },
      nowMs,
    );

    const saved = await upsertBookmark(db, merged, nowMs);
    return {
      bookmark: saved,
      status: 'merged',
    };
  }

  const categorized = categorizeBookmark({
    normalizedUrl: normalized,
    title: resolvedTitle,
    currentFolderPath: input.folderPath,
    existingTags: input.tags,
  });

  const created: Bookmark = {
    id: generateUuidV7(nowMs),
    url: normalized.url,
    canonicalUrl: normalized.canonicalUrl,
    title: resolvedTitle,
    domain: normalized.domain,
    subdomain: normalized.subdomain,
    folderPath: categorized.folderPath,
    tags: categorized.tags,
    notes: (input.notes ?? '').trim(),
    faviconUrl: input.faviconUrl ?? null,
    isFavorite: Boolean(input.isFavorite),
    aiCategorized: categorized.matchedCategoryId !== null || categorized.tags.length > 0,
    createdAt: nowMs,
    updatedAt: nowMs,
    deletedAt: null,
  };

  const saved = await upsertBookmark(db, created, nowMs);
  return {
    bookmark: saved,
    status: 'created',
  };
}
