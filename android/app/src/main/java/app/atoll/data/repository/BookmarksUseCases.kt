package app.atoll.data.repository

import androidx.room.withTransaction
import app.atoll.core.Bookmark
import app.atoll.core.SmartCategorizer
import app.atoll.core.SmartRulesConfig
import app.atoll.core.SyncEntityType
import app.atoll.data.local.AtollDatabase
import app.atoll.data.local.SyncOutboxEntity
import app.atoll.data.local.toDomain
import app.atoll.data.local.toEntity

data class BookmarkPatch(
    val title: String? = null,
    val folderPath: String? = null,
    val tags: List<String>? = null,
    val notes: String? = null,
    val isFavorite: Boolean? = null,
)

class BookmarksUseCases(
    private val database: AtollDatabase,
    private val outboxRepository: OutboxRepository,
    private val rules: SmartRulesConfig,
) {
    private val bookmarkDao = database.bookmarkDao()
    private val syncOutboxDao = database.syncOutboxDao()

    fun sanitizeFolderPath(rawFolderPath: String?): String {
        val segments = rawFolderPath.orEmpty()
            .split('/')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        return if (segments.isEmpty()) rules.defaultFolder else segments.joinToString("/")
    }

    fun normalizeTags(rawTags: List<String>): List<String> {
        val maxTags = rules.limits.maxTagsPerBookmark
        val result = ArrayList<String>()
        val seen = HashSet<String>()
        for (raw in rawTags) {
            if (result.size >= maxTags) break
            val normalized = SmartCategorizer.normalizeTag(raw)
            if (normalized.isEmpty() || !seen.add(normalized)) continue
            result.add(normalized)
        }
        return result
    }

    suspend fun updateBookmark(
        bookmarkId: String,
        patch: BookmarkPatch,
        nowMs: Long = System.currentTimeMillis(),
    ): Bookmark {
        val existing = bookmarkDao.getBookmarkById(bookmarkId)?.toDomain()
            ?.takeIf { it.deletedAt == null }
            ?: throw IllegalArgumentException("Favorito não encontrado: $bookmarkId")

        val resolvedTitle = patch.title?.trim()?.ifEmpty { existing.title } ?: existing.title
        val resolvedFolder = if (patch.folderPath != null) {
            sanitizeFolderPath(patch.folderPath)
        } else {
            existing.folderPath
        }
        val resolvedTags = if (patch.tags != null) {
            normalizeTags(patch.tags)
        } else {
            existing.tags
        }
        val resolvedNotes = patch.notes?.trim() ?: existing.notes
        val resolvedFavorite = patch.isFavorite ?: existing.isFavorite

        val updated = existing.copy(
            title = resolvedTitle,
            folderPath = resolvedFolder,
            tags = resolvedTags,
            notes = resolvedNotes,
            isFavorite = resolvedFavorite,
            updatedAt = nowMs,
        )
        return outboxRepository.upsertBookmark(updated, nowMs)
    }

    suspend fun toggleFavorite(
        bookmarkId: String,
        nowMs: Long = System.currentTimeMillis(),
    ): Bookmark {
        val existing = bookmarkDao.getBookmarkById(bookmarkId)?.toDomain()
            ?.takeIf { it.deletedAt == null }
            ?: throw IllegalArgumentException("Favorito não encontrado: $bookmarkId")

        return outboxRepository.upsertBookmark(
            existing.copy(isFavorite = !existing.isFavorite),
            nowMs,
        )
    }

    suspend fun deleteBookmark(
        bookmarkId: String,
        nowMs: Long = System.currentTimeMillis(),
    ) {
        outboxRepository.softDeleteEntity(SyncEntityType.BOOKMARK, bookmarkId, nowMs)
    }

    suspend fun batchDeleteBookmarks(
        bookmarkIds: List<String>,
        nowMs: Long = System.currentTimeMillis(),
    ): Int {
        val uniqueIds = bookmarkIds.distinct()
        if (uniqueIds.isEmpty()) return 0

        return database.withTransaction {
            val activeItems = bookmarkDao.getActiveBookmarksByIds(uniqueIds)
            for (entity in activeItems) {
                bookmarkDao.softDelete(entity.id, nowMs)
                syncOutboxDao.upsert(
                    SyncOutboxEntity(
                        entityType = SyncEntityType.BOOKMARK.wireValue,
                        entityId = entity.id,
                        updatedAt = nowMs,
                    ),
                )
            }
            activeItems.size
        }
    }

    suspend fun batchMoveBookmarks(
        bookmarkIds: List<String>,
        targetFolderPath: String,
        nowMs: Long = System.currentTimeMillis(),
    ): Int {
        val uniqueIds = bookmarkIds.distinct()
        if (uniqueIds.isEmpty()) return 0

        val sanitizedFolder = sanitizeFolderPath(targetFolderPath)
        return database.withTransaction {
            val activeItems = bookmarkDao.getActiveBookmarksByIds(uniqueIds)
            var updatedCount = 0
            for (entity in activeItems) {
                val domain = entity.toDomain()
                if (domain.folderPath == sanitizedFolder) continue
                val updated = domain.copy(
                    folderPath = sanitizedFolder,
                    updatedAt = nowMs,
                )
                bookmarkDao.upsert(updated.toEntity())
                syncOutboxDao.upsert(
                    SyncOutboxEntity(
                        entityType = SyncEntityType.BOOKMARK.wireValue,
                        entityId = updated.id,
                        updatedAt = nowMs,
                    ),
                )
                updatedCount += 1
            }
            updatedCount
        }
    }

    suspend fun batchAddTagsBookmarks(
        bookmarkIds: List<String>,
        tagsToAdd: List<String>,
        nowMs: Long = System.currentTimeMillis(),
    ): Int {
        val uniqueIds = bookmarkIds.distinct()
        val cleanedAdd = normalizeTags(tagsToAdd)
        if (uniqueIds.isEmpty() || cleanedAdd.isEmpty()) return 0

        return database.withTransaction {
            val activeItems = bookmarkDao.getActiveBookmarksByIds(uniqueIds)
            var updatedCount = 0
            for (entity in activeItems) {
                val domain = entity.toDomain()
                val mergedTags = normalizeTags(domain.tags + cleanedAdd)
                if (mergedTags == domain.tags) continue
                val updated = domain.copy(
                    tags = mergedTags,
                    updatedAt = nowMs,
                )
                bookmarkDao.upsert(updated.toEntity())
                syncOutboxDao.upsert(
                    SyncOutboxEntity(
                        entityType = SyncEntityType.BOOKMARK.wireValue,
                        entityId = updated.id,
                        updatedAt = nowMs,
                    ),
                )
                updatedCount += 1
            }
            updatedCount
        }
    }
}
