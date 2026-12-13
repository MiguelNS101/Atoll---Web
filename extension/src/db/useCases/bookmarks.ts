import smartRules from '../../../../spec/smart-rules.json';
import { normalizeTag } from '../../core/smartCategorizer';
import type { Bookmark } from '../../core/types';
import type { AtollDatabase } from '../atollDb';
import { softDeleteEntity, upsertBookmark } from '../outboxRepository';

export type UpdateBookmarkPatch = Partial<
  Pick<Bookmark, 'title' | 'folderPath' | 'tags' | 'notes' | 'isFavorite'>
>;

export function sanitizeFolderPath(rawFolderPath: string): string {
  const segments = rawFolderPath
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);

  if (segments.length === 0) {
    return smartRules.defaultFolder;
  }
  return segments.join('/');
}

export function normalizeBookmarkTags(tags: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const raw of tags) {
    if (result.length >= smartRules.limits.maxTagsPerBookmark) {
      break;
    }
    const normalized = normalizeTag(raw);
    if (normalized.length === 0 || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }

  return result;
}

export async function updateBookmarkUseCase(
  db: AtollDatabase,
  bookmarkId: string,
  patch: UpdateBookmarkPatch,
  nowMs: number = Date.now(),
): Promise<Bookmark> {
  const existing = await db.bookmarks.get(bookmarkId);
  if (!existing || existing.deletedAt !== null) {
    throw new Error(`Bookmark not found: ${bookmarkId}`);
  }

  const nextTitle =
    patch.title !== undefined && patch.title.trim().length > 0
      ? patch.title.trim()
      : existing.title;

  const nextFolderPath =
    patch.folderPath !== undefined
      ? sanitizeFolderPath(patch.folderPath)
      : existing.folderPath;

  const nextTags =
    patch.tags !== undefined ? normalizeBookmarkTags(patch.tags) : existing.tags;

  const updated: Bookmark = {
    ...existing,
    title: nextTitle,
    folderPath: nextFolderPath,
    tags: nextTags,
    notes: patch.notes !== undefined ? patch.notes : existing.notes,
    isFavorite: patch.isFavorite !== undefined ? patch.isFavorite : existing.isFavorite,
    updatedAt: nowMs,
  };

  return upsertBookmark(db, updated, nowMs);
}

export async function toggleBookmarkFavoriteUseCase(
  db: AtollDatabase,
  bookmarkId: string,
  nowMs: number = Date.now(),
): Promise<Bookmark> {
  const existing = await db.bookmarks.get(bookmarkId);
  if (!existing || existing.deletedAt !== null) {
    throw new Error(`Bookmark not found: ${bookmarkId}`);
  }

  return upsertBookmark(
    db,
    {
      ...existing,
      isFavorite: !existing.isFavorite,
      updatedAt: nowMs,
    },
    nowMs,
  );
}

export async function deleteBookmarkUseCase(
  db: AtollDatabase,
  bookmarkId: string,
  nowMs: number = Date.now(),
): Promise<void> {
  await softDeleteEntity(db, 'bookmark', bookmarkId, nowMs);
}

export async function batchDeleteBookmarksUseCase(
  db: AtollDatabase,
  bookmarkIds: string[],
  nowMs: number = Date.now(),
): Promise<number> {
  const uniqueIds = Array.from(new Set(bookmarkIds));
  if (uniqueIds.length === 0) {
    return 0;
  }

  let deletedCount = 0;

  await db.transaction('rw', db.bookmarks, db.syncOutbox, async () => {
    for (const id of uniqueIds) {
      const existing = await db.bookmarks.get(id);
      if (!existing || existing.deletedAt !== null) {
        continue;
      }

      const deleted: Bookmark = {
        ...existing,
        updatedAt: nowMs,
        deletedAt: nowMs,
      };
      await db.bookmarks.put(deleted);
      await db.syncOutbox.put({
        entityType: 'bookmark',
        entityId: id,
        operation: 'delete',
        updatedAt: nowMs,
      });
      deletedCount += 1;
    }
  });

  return deletedCount;
}

export async function batchMoveBookmarksUseCase(
  db: AtollDatabase,
  bookmarkIds: string[],
  targetFolderPath: string,
  nowMs: number = Date.now(),
): Promise<number> {
  const uniqueIds = Array.from(new Set(bookmarkIds));
  if (uniqueIds.length === 0) {
    return 0;
  }

  const sanitizedFolder = sanitizeFolderPath(targetFolderPath);
  let movedCount = 0;

  await db.transaction('rw', db.bookmarks, db.syncOutbox, async () => {
    for (const id of uniqueIds) {
      const existing = await db.bookmarks.get(id);
      if (!existing || existing.deletedAt !== null) {
        continue;
      }

      const updated: Bookmark = {
        ...existing,
        folderPath: sanitizedFolder,
        updatedAt: nowMs,
      };
      await db.bookmarks.put(updated);
      await db.syncOutbox.put({
        entityType: 'bookmark',
        entityId: id,
        operation: 'upsert',
        updatedAt: nowMs,
      });
      movedCount += 1;
    }
  });

  return movedCount;
}

export async function batchAddTagsToBookmarksUseCase(
  db: AtollDatabase,
  bookmarkIds: string[],
  extraTags: string[],
  nowMs: number = Date.now(),
): Promise<number> {
  const uniqueIds = Array.from(new Set(bookmarkIds));
  const normalizedExtra = normalizeBookmarkTags(extraTags);
  if (uniqueIds.length === 0 || normalizedExtra.length === 0) {
    return 0;
  }

  let updatedCount = 0;

  await db.transaction('rw', db.bookmarks, db.syncOutbox, async () => {
    for (const id of uniqueIds) {
      const existing = await db.bookmarks.get(id);
      if (!existing || existing.deletedAt !== null) {
        continue;
      }

      const mergedTags = normalizeBookmarkTags([...existing.tags, ...normalizedExtra]);
      const updated: Bookmark = {
        ...existing,
        tags: mergedTags,
        updatedAt: nowMs,
      };
      await db.bookmarks.put(updated);
      await db.syncOutbox.put({
        entityType: 'bookmark',
        entityId: id,
        operation: 'upsert',
        updatedAt: nowMs,
      });
      updatedCount += 1;
    }
  });

  return updatedCount;
}
