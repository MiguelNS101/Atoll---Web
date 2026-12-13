package app.atoll.ui.vault

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import app.atoll.core.Bookmark
import app.atoll.core.FacetCount
import app.atoll.core.FolderTreeNode
import app.atoll.core.Island
import app.atoll.core.VaultQueries
import app.atoll.data.local.AtollDatabase
import app.atoll.data.local.toDomain
import app.atoll.data.repository.AddTabStatus
import app.atoll.data.repository.BookmarkPatch
import app.atoll.data.repository.BookmarksUseCases
import app.atoll.data.repository.IslandBookmarkBridgeUseCases
import app.atoll.data.repository.LocalSettingsRepository
import app.atoll.data.repository.SaveBookmarkInput
import app.atoll.data.repository.SaveBookmarkStatus
import app.atoll.data.repository.SaveBookmarkUseCase
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class VaultFilterState(
    val query: String = "",
    val onlyFavorites: Boolean = false,
    val selectedFolderPath: String? = null,
    val selectedDomain: String? = null,
    val selectedTag: String? = null,
) {
    val hasActiveFilters: Boolean
        get() = query.isNotBlank() ||
            onlyFavorites ||
            selectedFolderPath != null ||
            selectedDomain != null ||
            selectedTag != null
}

data class VaultUiState(
    val allBookmarks: List<Bookmark> = emptyList(),
    val filteredBookmarks: List<Bookmark> = emptyList(),
    val folderTree: List<FolderTreeNode> = emptyList(),
    val domainFacets: List<FacetCount> = emptyList(),
    val tagFacets: List<FacetCount> = emptyList(),
    val activeIslands: List<Island> = emptyList(),
    val filter: VaultFilterState = VaultFilterState(),
    val selectionMode: Boolean = false,
    val selectedIds: Set<String> = emptySet(),
)

class VaultViewModel(
    database: AtollDatabase,
    private val saveBookmarkUseCase: SaveBookmarkUseCase,
    private val bookmarksUseCases: BookmarksUseCases,
    private val bridgeUseCases: IslandBookmarkBridgeUseCases,
    private val settingsRepository: LocalSettingsRepository,
) : ViewModel() {
    private val filterFlow = MutableStateFlow(VaultFilterState())
    private val selectionModeFlow = MutableStateFlow(false)
    private val selectedIdsFlow = MutableStateFlow<Set<String>>(emptySet())

    private val activeBookmarksFlow = database.bookmarkDao().observeActiveBookmarks().map { list ->
        list.map { it.toDomain() }
    }
    private val activeIslandsFlow = database.islandDao().observeActiveIslands().map { list ->
        list.map { it.toDomain() }
    }

    val uiState: StateFlow<VaultUiState> = combine(
        activeBookmarksFlow,
        activeIslandsFlow,
        filterFlow,
        selectionModeFlow,
        selectedIdsFlow,
    ) { bookmarks, islands, filter, selectionMode, selectedIds ->
        val folderTree = VaultQueries.buildFolderTree(bookmarks)
        val domains = VaultQueries.aggregateDomains(bookmarks)
        val tags = VaultQueries.aggregateTags(bookmarks)

        val normalizedQuery = VaultQueries.normalizeSearchText(filter.query).trim()
        val tokens = if (normalizedQuery.isEmpty()) emptyList() else normalizedQuery.split(Regex("\\s+"))

        val filtered = bookmarks.filter { bm ->
            if (filter.onlyFavorites && !bm.isFavorite) return@filter false
            if (filter.selectedFolderPath != null) {
                val target = filter.selectedFolderPath
                if (bm.folderPath != target && !bm.folderPath.startsWith("$target/")) {
                    return@filter false
                }
            }
            if (filter.selectedDomain != null && !bm.domain.equals(filter.selectedDomain, ignoreCase = true)) {
                return@filter false
            }
            if (filter.selectedTag != null && filter.selectedTag !in bm.tags) {
                return@filter false
            }
            if (tokens.isNotEmpty()) {
                val haystack = VaultQueries.normalizeSearchText(
                    "${bm.title} ${bm.url} ${bm.domain} ${bm.folderPath} ${bm.tags.joinToString(" ")} ${bm.notes}",
                )
                if (!tokens.all { haystack.contains(it) }) return@filter false
            }
            true
        }

        val activeBookmarkIds = bookmarks.map { it.id }.toSet()
        val sanitizedSelection = selectedIds.filter { it in activeBookmarkIds }.toSet()

        VaultUiState(
            allBookmarks = bookmarks,
            filteredBookmarks = filtered,
            folderTree = folderTree,
            domainFacets = domains,
            tagFacets = tags,
            activeIslands = islands,
            filter = filter,
            selectionMode = selectionMode && sanitizedSelection.isNotEmpty(),
            selectedIds = sanitizedSelection,
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5_000),
        initialValue = VaultUiState(),
    )

    fun setQuery(query: String) {
        filterFlow.update { it.copy(query = query) }
    }

    fun toggleOnlyFavorites() {
        filterFlow.update { it.copy(onlyFavorites = !it.onlyFavorites) }
    }

    fun selectFolder(folderPath: String?) {
        filterFlow.update { current ->
            val next = if (current.selectedFolderPath == folderPath) null else folderPath
            current.copy(selectedFolderPath = next)
        }
    }

    fun selectDomain(domain: String?) {
        filterFlow.update { current ->
            val next = if (current.selectedDomain == domain) null else domain
            current.copy(selectedDomain = next)
        }
    }

    fun selectTag(tag: String?) {
        filterFlow.update { current ->
            val next = if (current.selectedTag == tag) null else tag
            current.copy(selectedTag = next)
        }
    }

    fun clearFilters() {
        filterFlow.value = VaultFilterState()
    }

    fun startSelection(bookmarkId: String) {
        selectionModeFlow.value = true
        selectedIdsFlow.update { it + bookmarkId }
    }

    fun toggleSelection(bookmarkId: String) {
        selectedIdsFlow.update { current ->
            val next = if (bookmarkId in current) current - bookmarkId else current + bookmarkId
            if (next.isEmpty()) {
                selectionModeFlow.value = false
            }
            next
        }
    }

    fun selectAllVisible() {
        val visibleIds = uiState.value.filteredBookmarks.map { it.id }.toSet()
        if (visibleIds.isNotEmpty()) {
            selectionModeFlow.value = true
            selectedIdsFlow.value = visibleIds
        }
    }

    fun clearSelection() {
        selectionModeFlow.value = false
        selectedIdsFlow.value = emptySet()
    }

    fun addBookmark(
        rawUrl: String,
        title: String,
        folderPath: String,
        tagsRaw: String,
        notes: String,
        onFeedback: (String) -> Unit,
    ) {
        viewModelScope.launch {
            runCatching {
                val parsedTags = tagsRaw.split(',').map { it.trim() }.filter { it.isNotEmpty() }
                saveBookmarkUseCase(
                    SaveBookmarkInput(
                        rawUrl = rawUrl,
                        title = title.ifBlank { null },
                        folderPath = folderPath.ifBlank { null },
                        tags = parsedTags,
                        notes = notes,
                    ),
                )
            }.onSuccess { res ->
                val msg = if (res.status == SaveBookmarkStatus.CREATED) {
                    "Favorito salvo em \"${res.bookmark.folderPath}\"."
                } else {
                    "Link já existia e foi mesclado em \"${res.bookmark.folderPath}\"."
                }
                onFeedback(msg)
            }.onFailure { err ->
                onFeedback(err.message ?: "URL inválida para salvar favorito.")
            }
        }
    }

    fun updateBookmark(
        bookmarkId: String,
        title: String,
        folderPath: String,
        tagsRaw: String,
        notes: String,
        isFavorite: Boolean,
        onFeedback: (String) -> Unit,
    ) {
        viewModelScope.launch {
            runCatching {
                val parsedTags = tagsRaw.split(',').map { it.trim() }.filter { it.isNotEmpty() }
                bookmarksUseCases.updateBookmark(
                    bookmarkId = bookmarkId,
                    patch = BookmarkPatch(
                        title = title,
                        folderPath = folderPath,
                        tags = parsedTags,
                        notes = notes,
                        isFavorite = isFavorite,
                    ),
                )
            }.onSuccess {
                onFeedback("Favorito atualizado.")
            }.onFailure { err ->
                onFeedback(err.message ?: "Não foi possível atualizar o favorito.")
            }
        }
    }

    fun toggleFavorite(bookmarkId: String) {
        viewModelScope.launch {
            runCatching {
                bookmarksUseCases.toggleFavorite(bookmarkId)
            }
        }
    }

    fun deleteBookmark(bookmarkId: String, onFeedback: (String) -> Unit) {
        viewModelScope.launch {
            runCatching {
                bookmarksUseCases.deleteBookmark(bookmarkId)
            }.onSuccess {
                selectedIdsFlow.update { it - bookmarkId }
                onFeedback("Favorito removido.")
            }.onFailure { err ->
                onFeedback(err.message ?: "Falha ao remover favorito.")
            }
        }
    }

    fun sendBookmarkToIsland(
        bookmarkId: String,
        islandId: String,
        onFeedback: (String) -> Unit,
    ) {
        viewModelScope.launch {
            runCatching {
                val deviceId = settingsRepository.getOrCreateDeviceId()
                val res = bridgeUseCases.sendBookmarkToIsland(
                    bookmarkId = bookmarkId,
                    islandId = islandId,
                    sourceDevice = deviceId,
                )
                settingsRepository.setLastUsedIslandId(islandId)
                res
            }.onSuccess { res ->
                val msg = if (res.status == AddTabStatus.CREATED) {
                    "Favorito enviado para a ilha."
                } else {
                    "Link já estava na ilha e foi atualizado."
                }
                onFeedback(msg)
            }.onFailure { err ->
                onFeedback(err.message ?: "Não foi possível enviar para a ilha.")
            }
        }
    }

    fun batchMoveSelected(targetFolder: String, onFeedback: (String) -> Unit) {
        val ids = selectedIdsFlow.value.toList()
        if (ids.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                bookmarksUseCases.batchMoveBookmarks(ids, targetFolder)
            }.onSuccess { count ->
                clearSelection()
                onFeedback("$count favoritos movidos para \"$targetFolder\".")
            }.onFailure { err ->
                onFeedback(err.message ?: "Falha ao mover favoritos.")
            }
        }
    }

    fun batchAddTagsSelected(tagsRaw: String, onFeedback: (String) -> Unit) {
        val ids = selectedIdsFlow.value.toList()
        val parsedTags = tagsRaw.split(',').map { it.trim() }.filter { it.isNotEmpty() }
        if (ids.isEmpty() || parsedTags.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                bookmarksUseCases.batchAddTagsBookmarks(ids, parsedTags)
            }.onSuccess { count ->
                clearSelection()
                onFeedback("Tags adicionadas em $count favoritos.")
            }.onFailure { err ->
                onFeedback(err.message ?: "Falha ao adicionar tags.")
            }
        }
    }

    fun batchDeleteSelected(onFeedback: (String) -> Unit) {
        val ids = selectedIdsFlow.value.toList()
        if (ids.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                bookmarksUseCases.batchDeleteBookmarks(ids)
            }.onSuccess { count ->
                clearSelection()
                onFeedback("$count favoritos removidos.")
            }.onFailure { err ->
                onFeedback(err.message ?: "Falha ao remover favoritos.")
            }
        }
    }

    companion object {
        fun factory(
            database: AtollDatabase,
            saveBookmarkUseCase: SaveBookmarkUseCase,
            bookmarksUseCases: BookmarksUseCases,
            bridgeUseCases: IslandBookmarkBridgeUseCases,
            settingsRepository: LocalSettingsRepository,
        ): ViewModelProvider.Factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T =
                VaultViewModel(
                    database = database,
                    saveBookmarkUseCase = saveBookmarkUseCase,
                    bookmarksUseCases = bookmarksUseCases,
                    bridgeUseCases = bridgeUseCases,
                    settingsRepository = settingsRepository,
                ) as T
        }
    }
}
