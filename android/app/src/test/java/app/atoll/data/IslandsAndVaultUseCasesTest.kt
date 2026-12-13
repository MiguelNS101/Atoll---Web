package app.atoll.data

import androidx.test.core.app.ApplicationProvider
import app.atoll.core.ColorToken
import app.atoll.core.IslandStatus
import app.atoll.core.SpecLocator
import app.atoll.core.SyncEntityType
import app.atoll.data.local.AtollDatabase
import app.atoll.data.local.toDomain
import app.atoll.data.repository.AddTabStatus
import app.atoll.data.repository.BookmarkPatch
import app.atoll.data.repository.BookmarksUseCases
import app.atoll.data.repository.IslandBookmarkBridgeUseCases
import app.atoll.data.repository.IslandsUseCases
import app.atoll.data.repository.OutboxRepository
import app.atoll.data.repository.SaveBookmarkInput
import app.atoll.data.repository.SaveBookmarkStatus
import app.atoll.data.repository.SaveBookmarkUseCase
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class IslandsAndVaultUseCasesTest {
    private lateinit var database: AtollDatabase
    private lateinit var outboxRepository: OutboxRepository
    private lateinit var saveBookmarkUseCase: SaveBookmarkUseCase
    private lateinit var islandsUseCases: IslandsUseCases
    private lateinit var bookmarksUseCases: BookmarksUseCases
    private lateinit var bridgeUseCases: IslandBookmarkBridgeUseCases

    @Before
    fun setUp() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val rules = SpecLocator.loadSmartRules()
        database = AtollDatabase.createInMemory(context)
        outboxRepository = OutboxRepository(database)
        saveBookmarkUseCase = SaveBookmarkUseCase(database, outboxRepository, rules)
        islandsUseCases = IslandsUseCases(database, outboxRepository, rules)
        bookmarksUseCases = BookmarksUseCases(database, outboxRepository, rules)
        bridgeUseCases = IslandBookmarkBridgeUseCases(database, saveBookmarkUseCase, islandsUseCases)
    }

    @After
    fun tearDown() {
        database.close()
    }

    @Test
    fun islandsCrudDeduplicationAndMoveTabAcrossIslandsMaintainOutbox() = runTest {
        val islandA = islandsUseCases.createIsland("Pesquisa", ColorToken.BLUE, nowMs = 1_000L)
        val islandB = islandsUseCases.createIsland("Leitura", ColorToken.GREEN, nowMs = 1_100L)

        val parked = islandsUseCases.toggleIslandStatus(islandB.id, nowMs = 1_200L)
        assertEquals(IslandStatus.PARKED, parked.status)

        val firstAdd = islandsUseCases.addTabToIsland(
            islandId = islandA.id,
            rawUrl = "https://kotlinlang.org/docs/home.html?utm_source=share",
            title = "Kotlin Docs",
            nowMs = 1_300L,
        )
        assertEquals(AddTabStatus.CREATED, firstAdd.status)

        val dupAdd = islandsUseCases.addTabToIsland(
            islandId = islandA.id,
            rawUrl = "https://kotlinlang.org/docs/home.html",
            title = "Kotlin Docs Updated",
            nowMs = 1_400L,
        )
        assertEquals(AddTabStatus.UPDATED, dupAdd.status)
        assertEquals(firstAdd.tab.id, dupAdd.tab.id)
        assertEquals(1, database.islandDao().getActiveTabsForIsland(islandA.id).size)

        val moved = islandsUseCases.moveTabToIsland(firstAdd.tab.id, islandB.id, nowMs = 1_500L)
        assertEquals(islandB.id, moved.islandId)
        assertEquals(0, database.islandDao().getActiveTabsForIsland(islandA.id).size)
        assertEquals(1, database.islandDao().getActiveTabsForIsland(islandB.id).size)

        val outbox = database.syncOutboxDao().getAllOrdered()
        assertTrue(outbox.any { it.entityType == SyncEntityType.ISLAND.wireValue && it.entityId == islandA.id })
        assertTrue(outbox.any { it.entityType == SyncEntityType.ISLAND_TAB.wireValue && it.entityId == moved.id })
    }

    @Test
    fun bookmarksUpdateAndBatchOperationsEnforceTagLimitAndOutbox() = runTest {
        val b1 = saveBookmarkUseCase(
            SaveBookmarkInput("https://example.com/one", "One"),
            nowMs = 2_000L,
        ).bookmark
        val b2 = saveBookmarkUseCase(
            SaveBookmarkInput("https://example.com/two", "Two"),
            nowMs = 2_100L,
        ).bookmark

        val updated = bookmarksUseCases.updateBookmark(
            bookmarkId = b1.id,
            patch = BookmarkPatch(
                folderPath = " /Dev//Android/ ",
                tags = listOf("a", "b", "c", "d", "e", "f", "g", "h", "i", "A"),
                isFavorite = true,
            ),
            nowMs = 2_200L,
        )
        assertEquals("Dev/Android", updated.folderPath)
        assertEquals(8, updated.tags.size)
        assertTrue(updated.isFavorite)

        database.syncOutboxDao().clearAll()

        val movedCount = bookmarksUseCases.batchMoveBookmarks(listOf(b1.id, b2.id), "Trabalho/Sprint", nowMs = 2_300L)
        assertEquals(2, movedCount)

        val taggedCount = bookmarksUseCases.batchAddTagsBookmarks(listOf(b2.id), listOf("prioridade", "PRIORIDADE"), nowMs = 2_400L)
        assertEquals(1, taggedCount)
        assertTrue(database.bookmarkDao().getBookmarkById(b2.id)!!.toDomain().tags.contains("prioridade"))

        val deletedCount = bookmarksUseCases.batchDeleteBookmarks(listOf(b1.id, b2.id), nowMs = 2_500L)
        assertEquals(2, deletedCount)
        assertEquals(0, database.bookmarkDao().countActive())

        val outbox = database.syncOutboxDao().getAllOrdered()
        assertEquals(2, outbox.size)
        assertTrue(outbox.all { it.updatedAt == 2_500L })
    }

    @Test
    fun bidirectionalBridgePromotesIslandAndSendsBookmarkToIsland() = runTest {
        val island = islandsUseCases.createIsland("Compose Study", ColorToken.CYAN, nowMs = 3_000L)
        val tab1 = islandsUseCases.addTabToIsland(island.id, "https://developer.android.com/compose", "Compose", nowMs = 3_100L).tab
        islandsUseCases.addTabToIsland(island.id, "https://github.com/atoll/atoll", "Atoll Repo", nowMs = 3_200L)

        // Single tab -> bookmark
        val singleSave = bridgeUseCases.saveIslandTabToBookmarks(tab1.id, nowMs = 3_300L)
        assertEquals(SaveBookmarkStatus.CREATED, singleSave.status)

        // Promote entire island -> 1 merged + 1 created
        val promote = bridgeUseCases.promoteIslandToBookmarks(island.id, targetFolderPath = "Estudos/Compose", nowMs = 3_400L)
        assertEquals(2, promote.totalTabs)
        assertEquals(1, promote.createdCount)
        assertEquals(1, promote.mergedCount)
        assertEquals(2, database.bookmarkDao().countActive())

        // Send bookmark -> another island
        val targetIsland = islandsUseCases.createIsland("Reading List", ColorToken.ORANGE, nowMs = 3_500L)
        val sent = bridgeUseCases.sendBookmarkToIsland(singleSave.bookmark.id, targetIsland.id, nowMs = 3_600L)
        assertEquals(AddTabStatus.CREATED, sent.status)
        assertEquals(targetIsland.id, sent.tab.islandId)
        assertEquals(1, database.islandDao().getActiveTabsForIsland(targetIsland.id).size)
    }
}
