package app.atoll.data.repository

import androidx.room.withTransaction
import app.atoll.core.ColorToken
import app.atoll.core.Island
import app.atoll.core.IslandStatus
import app.atoll.core.IslandTab
import app.atoll.core.SmartRulesConfig
import app.atoll.core.SyncEntityType
import app.atoll.core.UrlNormalizer
import app.atoll.core.UuidV7
import app.atoll.data.local.AtollDatabase
import app.atoll.data.local.SyncOutboxEntity
import app.atoll.data.local.toDomain
import app.atoll.data.local.toEntity

enum class AddTabStatus {
    CREATED,
    UPDATED,
}

data class AddTabToIslandResult(
    val tab: IslandTab,
    val status: AddTabStatus,
)

class IslandsUseCases(
    private val database: AtollDatabase,
    private val outboxRepository: OutboxRepository,
    private val rules: SmartRulesConfig,
) {
    private val islandDao = database.islandDao()
    private val syncOutboxDao = database.syncOutboxDao()

    suspend fun createIsland(
        name: String,
        colorToken: ColorToken = ColorToken.BLUE,
        icon: String = "layers",
        status: IslandStatus = IslandStatus.ACTIVE,
        nowMs: Long = System.currentTimeMillis(),
    ): Island {
        val cleanName = name.trim()
        require(cleanName.isNotEmpty()) { "O nome da ilha não pode ser vazio." }

        val nextOrder = islandDao.getMaxIslandSortOrder() + 1
        val island = Island(
            id = UuidV7.generateUuidV7(nowMs),
            name = cleanName,
            colorToken = colorToken,
            icon = icon.trim().ifEmpty { "layers" },
            status = status,
            sortOrder = nextOrder,
            isPinned = false,
            createdAt = nowMs,
            updatedAt = nowMs,
            deletedAt = null,
        )
        return outboxRepository.upsertIsland(island, nowMs)
    }

    suspend fun updateIsland(
        islandId: String,
        name: String? = null,
        colorToken: ColorToken? = null,
        icon: String? = null,
        nowMs: Long = System.currentTimeMillis(),
    ): Island {
        val existing = islandDao.getIslandById(islandId)?.toDomain()
            ?.takeIf { it.deletedAt == null }
            ?: throw IllegalArgumentException("Ilha não encontrada: $islandId")

        val resolvedName = name?.trim()?.also {
            require(it.isNotEmpty()) { "O nome da ilha não pode ser vazio." }
        } ?: existing.name

        val updated = existing.copy(
            name = resolvedName,
            colorToken = colorToken ?: existing.colorToken,
            icon = icon?.trim()?.ifEmpty { existing.icon } ?: existing.icon,
            updatedAt = nowMs,
        )
        return outboxRepository.upsertIsland(updated, nowMs)
    }

    suspend fun toggleIslandStatus(
        islandId: String,
        nowMs: Long = System.currentTimeMillis(),
    ): Island {
        val existing = islandDao.getIslandById(islandId)?.toDomain()
            ?.takeIf { it.deletedAt == null }
            ?: throw IllegalArgumentException("Ilha não encontrada: $islandId")

        val nextStatus = if (existing.status == IslandStatus.ACTIVE) {
            IslandStatus.PARKED
        } else {
            IslandStatus.ACTIVE
        }
        return outboxRepository.upsertIsland(existing.copy(status = nextStatus), nowMs)
    }

    suspend fun toggleIslandPinned(
        islandId: String,
        nowMs: Long = System.currentTimeMillis(),
    ): Island {
        val existing = islandDao.getIslandById(islandId)?.toDomain()
            ?.takeIf { it.deletedAt == null }
            ?: throw IllegalArgumentException("Ilha não encontrada: $islandId")

        return outboxRepository.upsertIsland(existing.copy(isPinned = !existing.isPinned), nowMs)
    }

    suspend fun deleteIsland(
        islandId: String,
        nowMs: Long = System.currentTimeMillis(),
    ) {
        outboxRepository.softDeleteEntity(SyncEntityType.ISLAND, islandId, nowMs)
    }

    suspend fun addTabToIsland(
        islandId: String,
        rawUrl: String,
        title: String? = null,
        faviconUrl: String? = null,
        sourceDevice: String = "android",
        isPinned: Boolean = false,
        nowMs: Long = System.currentTimeMillis(),
    ): AddTabToIslandResult {
        val island = islandDao.getIslandById(islandId)?.toDomain()
            ?.takeIf { it.deletedAt == null }
            ?: throw IllegalArgumentException("Ilha não encontrada: $islandId")

        val normalized = UrlNormalizer.normalizeUrl(rawUrl, rules.trackingParams)
        val explicitTitle = title.orEmpty().trim()
        val inferredTitle = UrlNormalizer.inferTitleFromUrl(normalized)
        val resolvedTitle = explicitTitle.ifEmpty { inferredTitle }

        return database.withTransaction {
            val existing = islandDao.findActiveTabByCanonicalUrl(island.id, normalized.canonicalUrl)?.toDomain()
            if (existing != null) {
                val mergedTitle = if (explicitTitle.isNotEmpty()) explicitTitle else existing.title
                val updated = existing.copy(
                    url = normalized.url,
                    canonicalUrl = normalized.canonicalUrl,
                    title = mergedTitle,
                    domain = normalized.domain,
                    faviconUrl = faviconUrl ?: existing.faviconUrl,
                    isPinned = existing.isPinned || isPinned,
                    updatedAt = nowMs,
                )
                islandDao.upsertIslandTab(updated.toEntity())
                syncOutboxDao.upsert(
                    SyncOutboxEntity(
                        entityType = SyncEntityType.ISLAND_TAB.wireValue,
                        entityId = updated.id,
                        updatedAt = nowMs,
                    ),
                )
                AddTabToIslandResult(tab = updated, status = AddTabStatus.UPDATED)
            } else {
                val nextOrder = islandDao.getMaxTabSortOrder(island.id) + 1
                val created = IslandTab(
                    id = UuidV7.generateUuidV7(nowMs),
                    islandId = island.id,
                    url = normalized.url,
                    canonicalUrl = normalized.canonicalUrl,
                    title = resolvedTitle,
                    domain = normalized.domain,
                    faviconUrl = faviconUrl,
                    sortOrder = nextOrder,
                    isPinned = isPinned,
                    sourceDevice = sourceDevice.ifBlank { "android" },
                    createdAt = nowMs,
                    updatedAt = nowMs,
                    deletedAt = null,
                )
                islandDao.upsertIslandTab(created.toEntity())
                syncOutboxDao.upsert(
                    SyncOutboxEntity(
                        entityType = SyncEntityType.ISLAND_TAB.wireValue,
                        entityId = created.id,
                        updatedAt = nowMs,
                    ),
                )
                AddTabToIslandResult(tab = created, status = AddTabStatus.CREATED)
            }
        }
    }

    suspend fun removeTabFromIsland(
        tabId: String,
        nowMs: Long = System.currentTimeMillis(),
    ) {
        outboxRepository.softDeleteEntity(SyncEntityType.ISLAND_TAB, tabId, nowMs)
    }

    suspend fun moveTabToIsland(
        tabId: String,
        targetIslandId: String,
        nowMs: Long = System.currentTimeMillis(),
    ): IslandTab = database.withTransaction {
        val tab = islandDao.getTabById(tabId)?.toDomain()
            ?.takeIf { it.deletedAt == null }
            ?: throw IllegalArgumentException("Aba não encontrada: $tabId")

        val targetIsland = islandDao.getIslandById(targetIslandId)?.toDomain()
            ?.takeIf { it.deletedAt == null }
            ?: throw IllegalArgumentException("Ilha de destino não encontrada: $targetIslandId")

        if (tab.islandId == targetIsland.id) {
            return@withTransaction tab
        }

        val duplicateInTarget = islandDao.findActiveTabByCanonicalUrl(
            islandId = targetIsland.id,
            canonicalUrl = tab.canonicalUrl,
        )?.toDomain()

        if (duplicateInTarget != null) {
            islandDao.softDeleteTab(tab.id, nowMs)
            syncOutboxDao.upsert(
                SyncOutboxEntity(
                    entityType = SyncEntityType.ISLAND_TAB.wireValue,
                    entityId = tab.id,
                    updatedAt = nowMs,
                ),
            )
            val mergedTarget = duplicateInTarget.copy(
                title = duplicateInTarget.title.ifBlank { tab.title },
                faviconUrl = duplicateInTarget.faviconUrl ?: tab.faviconUrl,
                isPinned = duplicateInTarget.isPinned || tab.isPinned,
                updatedAt = nowMs,
            )
            islandDao.upsertIslandTab(mergedTarget.toEntity())
            syncOutboxDao.upsert(
                SyncOutboxEntity(
                    entityType = SyncEntityType.ISLAND_TAB.wireValue,
                    entityId = mergedTarget.id,
                    updatedAt = nowMs,
                ),
            )
            mergedTarget
        } else {
            val nextOrder = islandDao.getMaxTabSortOrder(targetIsland.id) + 1
            val moved = tab.copy(
                islandId = targetIsland.id,
                sortOrder = nextOrder,
                updatedAt = nowMs,
            )
            islandDao.upsertIslandTab(moved.toEntity())
            syncOutboxDao.upsert(
                SyncOutboxEntity(
                    entityType = SyncEntityType.ISLAND_TAB.wireValue,
                    entityId = moved.id,
                    updatedAt = nowMs,
                ),
            )
            moved
        }
    }
}
