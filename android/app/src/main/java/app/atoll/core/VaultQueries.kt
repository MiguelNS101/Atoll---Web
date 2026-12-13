package app.atoll.core

import java.text.Normalizer
import java.util.Locale

data class FolderTreeNode(
    val name: String,
    val fullPath: String,
    val directCount: Int,
    val totalCount: Int,
    val children: List<FolderTreeNode>,
)

data class FacetCount(
    val key: String,
    val count: Int,
)

data class IslandTabSearchMatch(
    val tab: IslandTab,
    val islandName: String,
    val islandColorToken: ColorToken,
    val islandStatus: IslandStatus,
)

data class GlobalSearchResult(
    val islands: List<Island>,
    val islandTabs: List<IslandTabSearchMatch>,
    val bookmarks: List<Bookmark>,
) {
    val totalCount: Int
        get() = islands.size + islandTabs.size + bookmarks.size
}

/**
 * Pure Kotlin aggregations & unified accent-insensitive search (ZERO android.* imports),
 * mirroring extension/src/core/vaultQueries.ts 1:1.
 */
object VaultQueries {
    private val COMBINING_DIACRITICS_REGEX = Regex("\\p{Mn}+")
    private val WHITESPACE_REGEX = Regex("\\s+")

    fun normalizeSearchText(text: String): String =
        Normalizer.normalize(text, Normalizer.Form.NFD)
            .replace(COMBINING_DIACRITICS_REGEX, "")
            .lowercase(Locale.ROOT)

    private class MutableFolderNode(
        val name: String,
        val fullPath: String,
    ) {
        var directCount: Int = 0
        val children = LinkedHashMap<String, MutableFolderNode>()
    }

    private fun finalizeNode(node: MutableFolderNode): FolderTreeNode {
        val finalizedChildren = node.children.values
            .map(::finalizeNode)
            .sortedWith(compareBy<FolderTreeNode> { it.name.lowercase(Locale.ROOT) }.thenBy { it.name })
        val childrenTotal = finalizedChildren.sumOf { it.totalCount }
        return FolderTreeNode(
            name = node.name,
            fullPath = node.fullPath,
            directCount = node.directCount,
            totalCount = node.directCount + childrenTotal,
            children = finalizedChildren,
        )
    }

    fun buildFolderTree(
        bookmarks: List<Bookmark>,
        defaultFolder: String = "Geral",
    ): List<FolderTreeNode> {
        val roots = LinkedHashMap<String, MutableFolderNode>()

        for (bookmark in bookmarks) {
            if (bookmark.deletedAt != null) continue

            val segments = bookmark.folderPath
                .split('/')
                .map { it.trim() }
                .filter { it.isNotEmpty() }

            val effectiveSegments = if (segments.isNotEmpty()) segments else listOf(defaultFolder)

            var currentMap = roots
            var currentNode: MutableFolderNode? = null
            var currentFullPath = ""

            for (segment in effectiveSegments) {
                currentFullPath = if (currentFullPath.isEmpty()) segment else "$currentFullPath/$segment"
                val node = currentMap.getOrPut(segment) {
                    MutableFolderNode(name = segment, fullPath = currentFullPath)
                }
                currentNode = node
                currentMap = node.children
            }

            if (currentNode != null) {
                currentNode.directCount += 1
            }
        }

        return roots.values
            .map(::finalizeNode)
            .sortedWith(compareBy<FolderTreeNode> { it.name.lowercase(Locale.ROOT) }.thenBy { it.name })
    }

    fun flattenFolderPaths(nodes: List<FolderTreeNode>): List<String> {
        val paths = ArrayList<String>()
        fun walk(list: List<FolderTreeNode>) {
            for (node in list) {
                paths.add(node.fullPath)
                if (node.children.isNotEmpty()) {
                    walk(node.children)
                }
            }
        }
        walk(nodes)
        return paths
    }

    fun aggregateDomains(bookmarks: List<Bookmark>): List<FacetCount> {
        val counts = HashMap<String, Int>()
        for (bookmark in bookmarks) {
            if (bookmark.deletedAt != null) continue
            val domain = bookmark.domain.lowercase(Locale.ROOT)
            counts[domain] = (counts[domain] ?: 0) + 1
        }
        return counts.entries
            .map { (key, count) -> FacetCount(key = key, count = count) }
            .sortedWith(compareByDescending<FacetCount> { it.count }.thenBy { it.key })
    }

    fun aggregateTags(bookmarks: List<Bookmark>): List<FacetCount> {
        val counts = HashMap<String, Int>()
        for (bookmark in bookmarks) {
            if (bookmark.deletedAt != null) continue
            for (tag in bookmark.tags) {
                counts[tag] = (counts[tag] ?: 0) + 1
            }
        }
        return counts.entries
            .map { (key, count) -> FacetCount(key = key, count = count) }
            .sortedWith(compareByDescending<FacetCount> { it.count }.thenBy { it.key })
    }

    private fun matchesAllTokens(haystack: String, tokens: List<String>): Boolean {
        val normalized = normalizeSearchText(haystack)
        return tokens.all { token -> normalized.contains(token) }
    }

    fun searchAllEntities(
        query: String,
        islands: List<Island>,
        islandTabs: List<IslandTab>,
        bookmarks: List<Bookmark>,
    ): GlobalSearchResult {
        val normalizedQuery = normalizeSearchText(query).trim()
        if (normalizedQuery.isEmpty()) {
            return GlobalSearchResult(emptyList(), emptyList(), emptyList())
        }

        val tokens = normalizedQuery.split(WHITESPACE_REGEX).filter { it.isNotEmpty() }
        if (tokens.isEmpty()) {
            return GlobalSearchResult(emptyList(), emptyList(), emptyList())
        }

        val activeIslands = islands.filter { it.deletedAt == null }
        val activeIslandMap = activeIslands.associateBy { it.id }

        val matchedIslands = activeIslands
            .filter { island -> matchesAllTokens(island.name, tokens) }
            .sortedByDescending { it.updatedAt }

        val matchedTabs = ArrayList<IslandTabSearchMatch>()
        for (tab in islandTabs) {
            if (tab.deletedAt != null) continue
            val parent = activeIslandMap[tab.islandId] ?: continue
            val haystack = "${tab.title} ${tab.url} ${tab.domain}"
            if (matchesAllTokens(haystack, tokens)) {
                matchedTabs.add(
                    IslandTabSearchMatch(
                        tab = tab,
                        islandName = parent.name,
                        islandColorToken = parent.colorToken,
                        islandStatus = parent.status,
                    ),
                )
            }
        }
        matchedTabs.sortByDescending { it.tab.updatedAt }

        val matchedBookmarks = bookmarks
            .filter { bookmark ->
                if (bookmark.deletedAt != null) return@filter false
                val haystack = buildString {
                    append(bookmark.title)
                    append(' ')
                    append(bookmark.url)
                    append(' ')
                    append(bookmark.domain)
                    append(' ')
                    append(bookmark.folderPath)
                    append(' ')
                    append(bookmark.tags.joinToString(" "))
                    append(' ')
                    append(bookmark.notes)
                }
                matchesAllTokens(haystack, tokens)
            }
            .sortedWith(
                compareByDescending<Bookmark> { it.isFavorite }
                    .thenByDescending { it.updatedAt },
            )

        return GlobalSearchResult(
            islands = matchedIslands,
            islandTabs = matchedTabs,
            bookmarks = matchedBookmarks,
        )
    }
}
