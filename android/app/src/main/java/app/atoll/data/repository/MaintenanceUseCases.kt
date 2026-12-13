package app.atoll.data.repository

import androidx.room.withTransaction
import app.atoll.core.AtollJson
import app.atoll.core.BackupExportV2
import app.atoll.core.BackupJson
import app.atoll.core.CategorizeBookmarkInput
import app.atoll.core.ExportBackupV2Input
import app.atoll.core.NetscapeHtml
import app.atoll.core.SmartCategorizer
import app.atoll.core.SmartRulesConfig
import app.atoll.core.SyncEntityType
import app.atoll.core.UrlNormalizer
import app.atoll.data.local.AtollDatabase
import app.atoll.data.local.SyncOutboxEntity
import app.atoll.data.local.toDomain
import app.atoll.data.local.toEntity
import kotlinx.serialization.encodeToString

data class SmartOrganizerResult(
    val totalActive: Int,
    val analyzedCount: Int,
    val updatedCount: Int,
    val skippedCount: Int,
)

data class NetscapeImportResult(
    val parsedCount: Int,
    val addedCount: Int,
    val updatedCount: Int,
    val skippedCount: Int,
)

data class BackupJsonImportResult(
    val sourceVersion: Int,
    val islandsAdded: Int,
    val islandsUpdated: Int,
    val tabsAdded: Int,
    val tabsUpdated: Int,
    val bookmarksAdded: Int,
    val bookmarksUpdated: Int,
    val skippedCount: Int,
)

class MaintenanceUseCases(
    private val database: AtollDatabase,
    private val rules: SmartRulesConfig,
) {
    private val islandDao = database.islandDao()
    private val bookmarkDao = database.bookmarkDao()
    private val syncOutboxDao = database.syncOutboxDao()

    suspend fun runSmartOrganizer(
        onlyPending: Boolean = true,
        nowMs: Long = System.currentTimeMillis(),
    ): SmartOrganizerResult = database.withTransaction {
        val activeBookmarks = bookmarkDao.getActiveBookmarks().map { it.toDomain() }
        val targets = if (onlyPending) {
            activeBookmarks.filter { !it.aiCategorized || it.tags.isEmpty() }
        } else {
            activeBookmarks
        }

        var updatedCount = 0
        var skippedCount = 0

        for (bookmark in targets) {
            val normalized = try {
                UrlNormalizer.normalizeUrl(bookmark.url, rules.trackingParams)
            } catch (_: Exception) {
                skippedCount += 1
                continue
            }

            val categorized = SmartCategorizer.categorizeBookmark(
                input = CategorizeBookmarkInput(
                    normalizedUrl = normalized,
                    title = bookmark.title,
                    currentFolderPath = bookmark.folderPath,
                    existingTags = bookmark.tags,
                ),
                rules = rules,
            )

            val changed = !bookmark.aiCategorized ||
                categorized.folderPath != bookmark.folderPath ||
                categorized.tags != bookmark.tags ||
                normalized.domain != bookmark.domain ||
                normalized.subdomain != bookmark.subdomain

            if (changed) {
                val updated = bookmark.copy(
                    domain = normalized.domain,
                    subdomain = normalized.subdomain,
                    folderPath = categorized.folderPath,
                    tags = categorized.tags,
                    aiCategorized = true,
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
            } else {
                skippedCount += 1
            }
        }

        SmartOrganizerResult(
            totalActive = activeBookmarks.size,
            analyzedCount = targets.size,
            updatedCount = updatedCount,
            skippedCount = skippedCount,
        )
    }

    suspend fun importNetscapeHtml(
        htmlContent: String,
        nowMs: Long = System.currentTimeMillis(),
    ): NetscapeImportResult {
        val parsed = NetscapeHtml.parseNetscapeHtml(
            html = htmlContent,
            rules = rules,
            nowMs = nowMs,
        )

        return database.withTransaction {
            val existing = bookmarkDao.getAllBookmarks().map { it.toDomain() }
            val existingById = existing.associateBy { it.id }

            val mergeResult = BackupJson.mergeImportedBookmarks(
                existing = existing,
                incoming = parsed.bookmarks,
                nowMs = nowMs,
                rules = rules,
            )

            for (record in mergeResult.merged) {
                val prior = existingById[record.id]
                if (prior == null || prior != record) {
                    bookmarkDao.upsert(record.toEntity())
                    syncOutboxDao.upsert(
                        SyncOutboxEntity(
                            entityType = SyncEntityType.BOOKMARK.wireValue,
                            entityId = record.id,
                            updatedAt = record.updatedAt,
                        ),
                    )
                }
            }

            NetscapeImportResult(
                parsedCount = parsed.bookmarks.size,
                addedCount = mergeResult.addedCount,
                updatedCount = mergeResult.updatedCount,
                skippedCount = parsed.skipped,
            )
        }
    }

    suspend fun exportNetscapeHtml(): String {
        val activeBookmarks = bookmarkDao.getActiveBookmarks().map { it.toDomain() }
        return NetscapeHtml.exportNetscapeHtml(
            bookmarks = activeBookmarks,
            defaultFolder = rules.defaultFolder,
        )
    }

    suspend fun exportBackupJson(nowMs: Long = System.currentTimeMillis()): String {
        val islands = islandDao.getAllIslands().map { it.toDomain() }
        val tabs = islandDao.getAllTabs().map { it.toDomain() }
        val bookmarks = bookmarkDao.getAllBookmarks().map { it.toDomain() }

        val exportPayload: BackupExportV2 = BackupJson.exportBackupV2(
            ExportBackupV2Input(
                islands = islands,
                islandTabs = tabs,
                bookmarks = bookmarks,
                exportedAt = nowMs,
                includeDeleted = false,
            ),
        )
        return AtollJson.encodeToString(exportPayload)
    }

    suspend fun importBackupJson(
        rawJson: String,
        nowMs: Long = System.currentTimeMillis(),
    ): BackupJsonImportResult {
        val parsed = BackupJson.parseBackupJson(
            rawJson = rawJson,
            rules = rules,
            nowMs = nowMs,
        )

        return database.withTransaction {
            var islandsAdded = 0
            var islandsUpdated = 0
            var tabsAdded = 0
            var tabsUpdated = 0

            val existingIslandsById = islandDao.getAllIslands()
                .map { it.toDomain() }
                .associateBy { it.id }
                .toMutableMap()

            for (incomingIsland in parsed.islands) {
                if (incomingIsland.deletedAt != null) continue
                val existing = existingIslandsById[incomingIsland.id]
                if (existing == null) {
                    val toSave = incomingIsland.copy(updatedAt = maxOf(incomingIsland.updatedAt, nowMs))
                    islandDao.upsertIsland(toSave.toEntity())
                    syncOutboxDao.upsert(
                        SyncOutboxEntity(
                            entityType = SyncEntityType.ISLAND.wireValue,
                            entityId = toSave.id,
                            updatedAt = toSave.updatedAt,
                        ),
                    )
                    existingIslandsById[toSave.id] = toSave
                    islandsAdded += 1
                } else if (existing.deletedAt != null || incomingIsland.updatedAt > existing.updatedAt) {
                    val toSave = incomingIsland.copy(
                        deletedAt = null,
                        updatedAt = maxOf(incomingIsland.updatedAt, nowMs),
                    )
                    islandDao.upsertIsland(toSave.toEntity())
                    syncOutboxDao.upsert(
                        SyncOutboxEntity(
                            entityType = SyncEntityType.ISLAND.wireValue,
                            entityId = toSave.id,
                            updatedAt = toSave.updatedAt,
                        ),
                    )
                    existingIslandsById[toSave.id] = toSave
                    islandsUpdated += 1
                }
            }

            val validActiveIslandIds = existingIslandsById.values
                .filter { it.deletedAt == null }
                .map { it.id }
                .toSet()

            val existingTabsById = islandDao.getAllTabs()
                .map { it.toDomain() }
                .associateBy { it.id }
                .toMutableMap()

            for (incomingTab in parsed.islandTabs) {
                if (incomingTab.deletedAt != null) continue
                if (incomingTab.islandId !in validActiveIslandIds) continue

                val existingByCanonical = islandDao.findActiveTabByCanonicalUrl(
                    islandId = incomingTab.islandId,
                    canonicalUrl = incomingTab.canonicalUrl,
                )?.toDomain()

                if (existingByCanonical != null) {
                    if (incomingTab.updatedAt >= existingByCanonical.updatedAt) {
                        val merged = existingByCanonical.copy(
                            url = incomingTab.url,
                            title = incomingTab.title.ifBlank { existingByCanonical.title },
                            domain = incomingTab.domain,
                            faviconUrl = incomingTab.faviconUrl ?: existingByCanonical.faviconUrl,
                            isPinned = existingByCanonical.isPinned || incomingTab.isPinned,
                            updatedAt = maxOf(incomingTab.updatedAt, nowMs),
                        )
                        islandDao.upsertIslandTab(merged.toEntity())
                        syncOutboxDao.upsert(
                            SyncOutboxEntity(
                                entityType = SyncEntityType.ISLAND_TAB.wireValue,
                                entityId = merged.id,
                                updatedAt = merged.updatedAt,
                            ),
                        )
                        existingTabsById[merged.id] = merged
                        tabsUpdated += 1
                    }
                    continue
                }

                val existingById = existingTabsById[incomingTab.id]
                if (existingById == null) {
                    val toSave = incomingTab.copy(updatedAt = maxOf(incomingTab.updatedAt, nowMs))
                    islandDao.upsertIslandTab(toSave.toEntity())
                    syncOutboxDao.upsert(
                        SyncOutboxEntity(
                            entityType = SyncEntityType.ISLAND_TAB.wireValue,
                            entityId = toSave.id,
                            updatedAt = toSave.updatedAt,
                        ),
                    )
                    existingTabsById[toSave.id] = toSave
                    tabsAdded += 1
                } else if (existingById.deletedAt != null || incomingTab.updatedAt > existingById.updatedAt) {
                    val toSave = incomingTab.copy(
                        deletedAt = null,
                        updatedAt = maxOf(incomingTab.updatedAt, nowMs),
                    )
                    islandDao.upsertIslandTab(toSave.toEntity())
                    syncOutboxDao.upsert(
                        SyncOutboxEntity(
                            entityType = SyncEntityType.ISLAND_TAB.wireValue,
                            entityId = toSave.id,
                            updatedAt = toSave.updatedAt,
                        ),
                    )
                    existingTabsById[toSave.id] = toSave
                    tabsUpdated += 1
                }
            }

            val existingBookmarks = bookmarkDao.getAllBookmarks().map { it.toDomain() }
            val existingBookmarksById = existingBookmarks.associateBy { it.id }

            val mergeResult = BackupJson.mergeImportedBookmarks(
                existing = existingBookmarks,
                incoming = parsed.bookmarks,
                nowMs = nowMs,
                rules = rules,
            )

            for (record in mergeResult.merged) {
                val prior = existingBookmarksById[record.id]
                if (prior == null || prior != record) {
                    bookmarkDao.upsert(record.toEntity())
                    syncOutboxDao.upsert(
                        SyncOutboxEntity(
                            entityType = SyncEntityType.BOOKMARK.wireValue,
                            entityId = record.id,
                            updatedAt = record.updatedAt,
                        ),
                    )
                }
            }

            BackupJsonImportResult(
                sourceVersion = parsed.sourceVersion,
                islandsAdded = islandsAdded,
                islandsUpdated = islandsUpdated,
                tabsAdded = tabsAdded,
                tabsUpdated = tabsUpdated,
                bookmarksAdded = mergeResult.addedCount,
                bookmarksUpdated = mergeResult.updatedCount,
                skippedCount = parsed.skipped,
            )
        }
    }
}
