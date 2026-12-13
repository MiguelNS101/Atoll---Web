package app.atoll.data

import androidx.test.core.app.ApplicationProvider
import app.atoll.core.Bookmark
import app.atoll.core.ColorToken
import app.atoll.core.ShareIntentParser
import app.atoll.core.SpecLocator
import app.atoll.core.SyncEntityType
import app.atoll.core.UuidV7
import app.atoll.data.local.AtollDatabase
import app.atoll.data.local.toDomain
import app.atoll.data.local.toEntity
import app.atoll.data.repository.AddTabStatus
import app.atoll.data.repository.IslandsUseCases
import app.atoll.data.repository.MaintenanceUseCases
import app.atoll.data.repository.OutboxRepository
import app.atoll.data.repository.SaveBookmarkInput
import app.atoll.data.repository.SaveBookmarkStatus
import app.atoll.data.repository.SaveBookmarkUseCase
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MaintenanceAndShareTest {
    private lateinit var database: AtollDatabase
    private lateinit var outboxRepository: OutboxRepository
    private lateinit var saveBookmarkUseCase: SaveBookmarkUseCase
    private lateinit var islandsUseCases: IslandsUseCases
    private lateinit var maintenanceUseCases: MaintenanceUseCases
    private val rules = SpecLocator.loadSmartRules()

    @Before
    fun setUp() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        database = AtollDatabase.createInMemory(context)
        outboxRepository = OutboxRepository(database)
        saveBookmarkUseCase = SaveBookmarkUseCase(database, outboxRepository, rules)
        islandsUseCases = IslandsUseCases(database, outboxRepository, rules)
        maintenanceUseCases = MaintenanceUseCases(database, rules)
    }

    @After
    fun tearDown() {
        database.close()
    }

    @Test
    fun smartOrganizerCategorizesPendingAndPreservesCustomFolders() = runTest {
        val rawPendingDefault = Bookmark(
            id = UuidV7.generateUuidV7(1_000L),
            url = "https://github.com/atoll/android",
            canonicalUrl = "https://github.com/atoll/android",
            title = "Atoll Android",
            domain = "github.com",
            subdomain = "@",
            folderPath = "Geral",
            tags = emptyList(),
            notes = "",
            faviconUrl = null,
            isFavorite = false,
            aiCategorized = false,
            createdAt = 1_000L,
            updatedAt = 1_000L,
            deletedAt = null,
        )
        val rawPendingCustom = Bookmark(
            id = UuidV7.generateUuidV7(1_001L),
            url = "https://github.com/atoll/spec",
            canonicalUrl = "https://github.com/atoll/spec",
            title = "Atoll Spec",
            domain = "github.com",
            subdomain = "@",
            folderPath = "Projetos/Atoll",
            tags = emptyList(),
            notes = "",
            faviconUrl = null,
            isFavorite = false,
            aiCategorized = false,
            createdAt = 1_001L,
            updatedAt = 1_001L,
            deletedAt = null,
        )

        database.bookmarkDao().upsert(rawPendingDefault.toEntity())
        database.bookmarkDao().upsert(rawPendingCustom.toEntity())

        val result = maintenanceUseCases.runSmartOrganizer(onlyPending = true, nowMs = 2_000L)
        assertEquals(2, result.totalActive)
        assertEquals(2, result.analyzedCount)
        assertEquals(2, result.updatedCount)

        val updatedDefault = database.bookmarkDao().getBookmarkById(rawPendingDefault.id)!!.toDomain()
        val updatedCustom = database.bookmarkDao().getBookmarkById(rawPendingCustom.id)!!.toDomain()

        assertEquals("Dev & Tech", updatedDefault.folderPath)
        assertTrue(updatedDefault.aiCategorized)
        assertTrue(updatedDefault.tags.contains("github"))

        assertEquals("Projetos/Atoll", updatedCustom.folderPath)
        assertTrue(updatedCustom.aiCategorized)
        assertTrue(updatedCustom.tags.contains("atoll"))

        val outbox = database.syncOutboxDao().getAllOrdered()
        assertEquals(2, outbox.size)
        assertTrue(outbox.all { it.entityType == SyncEntityType.BOOKMARK.wireValue })
    }

    @Test
    fun netscapeHtmlImportIsIdempotentAndRoundTrips() = runTest {
        val html = """
            <!DOCTYPE NETSCAPE-Bookmark-file-1>
            <DL><p>
              <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks Bar</H3>
              <DL><p>
                <DT><H3>Trabalho</H3>
                <DL><p>
                  <DT><A HREF="https://github.com/atoll/core?utm_source=export" ADD_DATE="1700000000">Atoll Core</A>
                </DL><p>
                <DT><A HREF="javascript:void(0)">Bookmarklet</A>
              </DL><p>
            </DL><p>
        """.trimIndent()

        val firstImport = maintenanceUseCases.importNetscapeHtml(html, nowMs = 3_000L)
        assertEquals(1, firstImport.addedCount)
        assertEquals(0, firstImport.updatedCount)
        assertEquals(1, firstImport.skippedCount)

        val secondImport = maintenanceUseCases.importNetscapeHtml(html, nowMs = 3_500L)
        assertEquals(0, secondImport.addedCount)
        assertEquals(1, secondImport.updatedCount)
        assertEquals(1, database.bookmarkDao().countActive())

        val exportedHtml = maintenanceUseCases.exportNetscapeHtml()
        assertTrue(exportedHtml.contains("https://github.com/atoll/core"))
        assertTrue(exportedHtml.contains("<H3>Trabalho</H3>"))
    }

    @Test
    fun backupJsonV2ExportImportAndLegacyV1MigrationPreserveEntitiesAndOutbox() = runTest {
        val island = islandsUseCases.createIsland("Backup Island", ColorToken.BLUE, nowMs = 4_000L)
        islandsUseCases.addTabToIsland(island.id, "https://kotlinlang.org", "Kotlin", nowMs = 4_100L)
        saveBookmarkUseCase(SaveBookmarkInput("https://developer.android.com", "Android Developers"), nowMs = 4_200L)

        val exportedV2 = maintenanceUseCases.exportBackupJson(nowMs = 4_300L)
        assertTrue(exportedV2.contains("\"schemaVersion\":2"))

        // Import into fresh in-memory database
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val targetDb = AtollDatabase.createInMemory(context)
        try {
            val targetMaintenance = MaintenanceUseCases(targetDb, rules)
            val v2Import = targetMaintenance.importBackupJson(exportedV2, nowMs = 5_000L)
            assertEquals(2, v2Import.sourceVersion)
            assertEquals(1, v2Import.islandsAdded)
            assertEquals(1, v2Import.tabsAdded)
            assertEquals(1, v2Import.bookmarksAdded)

            val legacyV1 = """
                {
                  "version": 1,
                  "bookmarks": [
                    {
                      "url": "https://example.org/legacy?utm_medium=email",
                      "title": "Legacy Item",
                      "folderPath": "Arquivo",
                      "tags": "legacy, migracao",
                      "isFavorite": true
                    }
                  ]
                }
            """.trimIndent()
            val v1Import = targetMaintenance.importBackupJson(legacyV1, nowMs = 5_500L)
            assertEquals(1, v1Import.sourceVersion)
            assertEquals(1, v1Import.bookmarksAdded)
            assertEquals(2, targetDb.bookmarkDao().countActive())
            assertTrue(targetDb.syncOutboxDao().getAllOrdered().size >= 4)
        } finally {
            targetDb.close()
        }
    }

    @Test
    fun shareIntentFlowPersistsToBookmarksAndIslandsEndToEnd() = runTest {
        val parsed = ShareIntentParser.parseSharedLink(
            sharedText = "Veja isso https://github.com/atoll/atoll?utm_source=android_share",
            sharedSubject = "Atoll Monorepo",
            trackingParams = rules.trackingParams,
        )
        assertNotNull(parsed)

        val savedBookmark = saveBookmarkUseCase(
            SaveBookmarkInput(
                rawUrl = parsed!!.rawUrl,
                title = if (parsed.titleWasInferred) null else parsed.title,
            ),
            nowMs = 6_000L,
        )
        assertEquals(SaveBookmarkStatus.CREATED, savedBookmark.status)
        assertEquals("Atoll Monorepo", savedBookmark.bookmark.title)

        val island = islandsUseCases.createIsland("Shared Session", ColorToken.PURPLE, nowMs = 6_100L)
        val addedTab = islandsUseCases.addTabToIsland(
            islandId = island.id,
            rawUrl = parsed.rawUrl,
            title = parsed.title,
            nowMs = 6_200L,
        )
        assertEquals(AddTabStatus.CREATED, addedTab.status)
        assertEquals("https://github.com/atoll/atoll", addedTab.tab.canonicalUrl)
    }
}
