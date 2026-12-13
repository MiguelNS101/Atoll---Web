import smartRules from '../../../spec/smart-rules.json';
import { normalizeTag } from './smartCategorizer';
import type { Bookmark } from './types';

export type { Bookmark };

export interface BookmarkRecord extends Bookmark {
  titleWasInferred?: boolean;
}

export interface IncomingBookmark {
  url: string;
  canonicalUrl: string;
  title: string;
  domain: string;
  subdomain: string;
  folderPath: string;
  tags: string[];
  notes?: string;
  faviconUrl?: string | null;
  isFavorite?: boolean;
  aiCategorized?: boolean;
  titleWasInferred?: boolean;
}

/**
 * Deterministic deduplication & merge policy when saving a bookmark whose canonicalUrl
 * already exists locally.
 */
export function mergeBookmarkDuplicate(
  existing: BookmarkRecord,
  incoming: IncomingBookmark,
  nowMs: number,
): BookmarkRecord {
  // Deterministic tag union capped at maxTagsPerBookmark (8), preserving first occurrence
  const mergedTags: string[] = [];
  const seenTags = new Set<string>();

  for (const rawTag of [...existing.tags, ...incoming.tags]) {
    if (mergedTags.length >= smartRules.limits.maxTagsPerBookmark) {
      break;
    }
    const normalized = normalizeTag(rawTag);
    if (normalized.length === 0 || seenTags.has(normalized)) {
      continue;
    }
    seenTags.add(normalized);
    mergedTags.push(normalized);
  }

  // Preserve custom folderPath on existing; otherwise adopt incoming folderPath
  const existingFolder = existing.folderPath.trim();
  const incomingFolder = incoming.folderPath.trim();
  const hasCustomExistingFolder =
    existingFolder.length > 0 && existingFolder !== smartRules.defaultFolder;

  const folderPath = hasCustomExistingFolder
    ? existingFolder
    : (incomingFolder.length > 0 ? incomingFolder : smartRules.defaultFolder);

  // Update title only when existing title is empty OR replacing an inferred title with an explicit one
  const shouldUpdateTitle =
    existing.title.trim().length === 0 ||
    (incoming.titleWasInferred === false && existing.titleWasInferred === true);

  const title = shouldUpdateTitle ? incoming.title : existing.title;
  const titleWasInferred = shouldUpdateTitle
    ? (incoming.titleWasInferred ?? false)
    : existing.titleWasInferred;

  // Preserve existing notes; append incoming notes with '\n' only if non-empty and not already contained
  const existingNotes = existing.notes;
  const incomingNotes = (incoming.notes ?? '').trim();
  let notes = existingNotes;

  if (incomingNotes.length > 0) {
    if (existingNotes.trim().length === 0) {
      notes = incomingNotes;
    } else if (!existingNotes.includes(incomingNotes)) {
      notes = `${existingNotes}\n${incomingNotes}`;
    }
  }

  const merged: BookmarkRecord = {
    id: existing.id,
    url: existing.url,
    canonicalUrl: existing.canonicalUrl,
    title,
    domain: existing.domain,
    subdomain: existing.subdomain,
    folderPath,
    tags: mergedTags,
    notes,
    faviconUrl: existing.faviconUrl ?? incoming.faviconUrl ?? null,
    isFavorite: existing.isFavorite || Boolean(incoming.isFavorite),
    aiCategorized: existing.aiCategorized || Boolean(incoming.aiCategorized),
    createdAt: existing.createdAt,
    updatedAt: nowMs,
    deletedAt: null,
  };

  if (titleWasInferred !== undefined) {
    merged.titleWasInferred = titleWasInferred;
  }

  return merged;
}
