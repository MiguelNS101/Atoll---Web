package app.atoll.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class VaultQueriesTest {
    private fun makeBookmark(
        id: String,
        title: String,
        url: String,
        domain: String,
        folderPath: String,
        tags: List<String> = emptyList(),
        notes: String = "",
        isFavorite: Boolean = false,
        updatedAt: Long = 1_000L,
        deletedAt: Long? = null,
    ) = Bookmark(
        id = id,
        url = url,
        canonicalUrl = url,
        title = title,
        domain = domain,
        subdomain = "@",
        folderPath = folderPath,
        tags = tags,
        notes = notes,
        faviconUrl = null,
        isFavorite = isFavorite,
        aiCategorized = true,
        createdAt = updatedAt,
        updatedAt = updatedAt,
        deletedAt = deletedAt,
    )

    @Test
    fun buildFolderTreePreservesHomonymousSubfoldersAndIgnoresDeleted() {
        val bookmarks = listOf(
            makeBookmark("b1", "Work Docs", "https://a.com/1", "a.com", "Trabalho/Docs"),
            makeBookmark("b2", "Study Docs", "https://a.com/2", "a.com", "Estudos/Docs"),
            makeBookmark("b3", "Work Root", "https://a.com/3", "a.com", "Trabalho"),
            makeBookmark("b4", "Deleted", "https://a.com/4", "a.com", "Trabalho/Docs", deletedAt = 2_000L),
        )

        val tree = VaultQueries.buildFolderTree(bookmarks)
        assertEquals(listOf("Estudos", "Trabalho"), tree.map { it.name })

        val estudos = tree[0]
        assertEquals(0, estudos.directCount)
        assertEquals(1, estudos.totalCount)
        assertEquals(1, estudos.children.size)
        assertEquals("Estudos/Docs", estudos.children[0].fullPath)
        assertEquals(1, estudos.children[0].directCount)

        val trabalho = tree[1]
        assertEquals(1, trabalho.directCount)
        assertEquals(2, trabalho.totalCount)
        assertEquals(1, trabalho.children.size)
        assertEquals("Trabalho/Docs", trabalho.children[0].fullPath)
        assertEquals(1, trabalho.children[0].directCount)
    }

    @Test
    fun aggregateDomainsAndTagsSortCountDescThenKeyAsc() {
        val bookmarks = listOf(
            makeBookmark("b1", "One", "https://beta.com/1", "beta.com", "Geral", tags = listOf("kotlin", "android")),
            makeBookmark("b2", "Two", "https://alpha.com/1", "alpha.com", "Geral", tags = listOf("kotlin", "compose")),
            makeBookmark("b3", "Three", "https://beta.com/2", "beta.com", "Geral", tags = listOf("android")),
            makeBookmark("b4", "Four", "https://gamma.com/1", "gamma.com", "Geral", tags = listOf("compose"), deletedAt = 9L),
        )

        val domains = VaultQueries.aggregateDomains(bookmarks)
        assertEquals(
            listOf(FacetCount("beta.com", 2), FacetCount("alpha.com", 1)),
            domains,
        )

        val tags = VaultQueries.aggregateTags(bookmarks)
        assertEquals(
            listOf(
                FacetCount("android", 2),
                FacetCount("kotlin", 2),
                FacetCount("compose", 1),
            ),
            tags,
        )
    }

    @Test
    fun searchAllEntitiesIsAccentInsensitiveAndJoinsParentIslandMetadata() {
        val island = Island(
            id = "i1",
            name = "Pesquisa Educação",
            colorToken = ColorToken.PURPLE,
            icon = "layers",
            status = IslandStatus.ACTIVE,
            sortOrder = 0,
            isPinned = false,
            createdAt = 100L,
            updatedAt = 200L,
            deletedAt = null,
        )
        val deletedIsland = island.copy(id = "i2", name = "Educação Removida", deletedAt = 300L)

        val tab = IslandTab(
            id = "t1",
            islandId = "i1",
            url = "https://portal.gov.br/educacao",
            canonicalUrl = "https://portal.gov.br/educacao",
            title = "Plano de Educação Técnica",
            domain = "gov.br",
            faviconUrl = null,
            sortOrder = 0,
            isPinned = false,
            sourceDevice = "android",
            createdAt = 150L,
            updatedAt = 250L,
            deletedAt = null,
        )
        val orphanTab = tab.copy(id = "t2", islandId = "i2")

        val bookmark = makeBookmark(
            id = "b1",
            title = "Guia de Programação",
            url = "https://docs.kotlin.org/guide",
            domain = "kotlin.org",
            folderPath = "Educação/Dev",
            tags = listOf("educação", "kotlin"),
            notes = "Referência rápida",
            isFavorite = true,
        )

        val res = VaultQueries.searchAllEntities(
            query = "educacao",
            islands = listOf(island, deletedIsland),
            islandTabs = listOf(tab, orphanTab),
            bookmarks = listOf(bookmark),
        )

        assertEquals(1, res.islands.size)
        assertEquals("i1", res.islands[0].id)

        assertEquals(1, res.islandTabs.size)
        assertEquals("t1", res.islandTabs[0].tab.id)
        assertEquals("Pesquisa Educação", res.islandTabs[0].islandName)
        assertEquals(ColorToken.PURPLE, res.islandTabs[0].islandColorToken)

        assertEquals(1, res.bookmarks.size)
        assertEquals("b1", res.bookmarks[0].id)
        assertEquals(3, res.totalCount)

        val emptyRes = VaultQueries.searchAllEntities("   ", listOf(island), listOf(tab), listOf(bookmark))
        assertTrue(emptyRes.totalCount == 0)
    }
}
