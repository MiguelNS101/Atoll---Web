package app.atoll.data.repository

import app.atoll.data.local.AtollDatabase
import app.atoll.data.local.toDomain

data class PromoteIslandResult(
    val islandName: String,
    val totalTabs: Int,
    val createdCount: Int,
    val mergedCount: Int,
    val targetFolderPath: String,
)

class IslandBookmarkBridgeUseCases(
    private val database: AtollDatabase,
    private val saveBookmarkUseCase: SaveBookmarkUseCase,
    private val islandsUseCases: IslandsUseCases,
) {
    private val islandDao = database.islandDao()
    private val bookmarkDao = database.bookmarkDao()

    suspend fun saveIslandTabToBookmarks(
        tabId: String,
        folderPath: String? = null,
        nowMs: Long = System.currentTimeMillis(),
    ): SaveBookmarkResult {
        val tab = islandDao.getTabById(tabId)?.toDomain()
            ?.takeIf { it.deletedAt == null }
            ?: throw IllegalArgumentException("Aba da ilha não encontrada: $tabId")

        return saveBookmarkUseCase(
            input = SaveBookmarkInput(
                rawUrl = tab.url,
                title = tab.title,
                folderPath = folderPath,
                faviconUrl = tab.faviconUrl,
            ),
            nowMs = nowMs,
        )
    }

    suspend fun promoteIslandToBookmarks(
        islandId: String,
        targetFolderPath: String? = null,
        nowMs: Long = System.currentTimeMillis(),
    ): PromoteIslandResult {
        val island = islandDao.getIslandById(islandId)?.toDomain()
            ?.takeIf { it.deletedAt == null }
            ?: throw IllegalArgumentException("Ilha não encontrada: $islandId")

        val resolvedFolder = targetFolderPath?.trim()?.takeIf { it.isNotEmpty() } ?: island.name
        val tabs = islandDao.getActiveTabsForIsland(island.id).map { it.toDomain() }

        var createdCount = 0
        var mergedCount = 0

        for (tab in tabs) {
            val result = saveBookmarkUseCase(
                input = SaveBookmarkInput(
                    rawUrl = tab.url,
                    title = tab.title,
                    folderPath = resolvedFolder,
                    faviconUrl = tab.faviconUrl,
                ),
                nowMs = nowMs,
            )
            when (result.status) {
                SaveBookmarkStatus.CREATED -> createdCount += 1
                SaveBookmarkStatus.MERGED -> mergedCount += 1
            }
        }

        return PromoteIslandResult(
            islandName = island.name,
            totalTabs = tabs.size,
            createdCount = createdCount,
            mergedCount = mergedCount,
            targetFolderPath = resolvedFolder,
        )
    }

    suspend fun sendBookmarkToIsland(
        bookmarkId: String,
        islandId: String,
        sourceDevice: String = "android",
        nowMs: Long = System.currentTimeMillis(),
    ): AddTabToIslandResult {
        val bookmark = bookmarkDao.getBookmarkById(bookmarkId)?.toDomain()
            ?.takeIf { it.deletedAt == null }
            ?: throw IllegalArgumentException("Favorito não encontrado: $bookmarkId")

        return islandsUseCases.addTabToIsland(
            islandId = islandId,
            rawUrl = bookmark.url,
            title = bookmark.title,
            faviconUrl = bookmark.faviconUrl,
            sourceDevice = sourceDevice,
            nowMs = nowMs,
        )
    }
}
