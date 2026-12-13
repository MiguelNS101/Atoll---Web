package app.atoll.ui.islands

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import app.atoll.core.ColorToken
import app.atoll.core.Island
import app.atoll.core.IslandStatus
import app.atoll.core.IslandTab
import app.atoll.data.local.AtollDatabase
import app.atoll.data.local.toDomain
import app.atoll.data.repository.AddTabStatus
import app.atoll.data.repository.IslandBookmarkBridgeUseCases
import app.atoll.data.repository.IslandsUseCases
import app.atoll.data.repository.LocalSettingsRepository
import app.atoll.data.repository.SaveBookmarkStatus
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class IslandStatusFilter(val label: String) {
    ALL("Todas"),
    ACTIVE("Ativas"),
    PARKED("Estacionadas"),
}

data class IslandWithTabs(
    val island: Island,
    val tabs: List<IslandTab>,
)

data class IslandsUiState(
    val filter: IslandStatusFilter = IslandStatusFilter.ALL,
    val allIslands: List<IslandWithTabs> = emptyList(),
    val visibleIslands: List<IslandWithTabs> = emptyList(),
    val expandedIslandIds: Set<String> = emptySet(),
    val activeCount: Int = 0,
    val parkedCount: Int = 0,
)

class IslandsViewModel(
    database: AtollDatabase,
    private val islandsUseCases: IslandsUseCases,
    private val bridgeUseCases: IslandBookmarkBridgeUseCases,
    private val settingsRepository: LocalSettingsRepository,
) : ViewModel() {
    private val filterFlow = MutableStateFlow(IslandStatusFilter.ALL)
    private val expandedIdsFlow = MutableStateFlow<Set<String>>(emptySet())

    private val activeIslandsFlow = database.islandDao().observeActiveIslands().map { list ->
        list.map { it.toDomain() }
    }
    private val activeTabsFlow = database.islandDao().observeActiveTabs().map { list ->
        list.map { it.toDomain() }
    }

    val uiState: StateFlow<IslandsUiState> = combine(
        activeIslandsFlow,
        activeTabsFlow,
        filterFlow,
        expandedIdsFlow,
    ) { islands, tabs, filter, expandedIds ->
        val tabsByIsland = tabs.groupBy { it.islandId }
        val combined = islands.map { island ->
            IslandWithTabs(
                island = island,
                tabs = tabsByIsland[island.id].orEmpty(),
            )
        }
        val filtered = when (filter) {
            IslandStatusFilter.ALL -> combined
            IslandStatusFilter.ACTIVE -> combined.filter { it.island.status == IslandStatus.ACTIVE }
            IslandStatusFilter.PARKED -> combined.filter { it.island.status == IslandStatus.PARKED }
        }
        IslandsUiState(
            filter = filter,
            allIslands = combined,
            visibleIslands = filtered,
            expandedIslandIds = expandedIds,
            activeCount = combined.count { it.island.status == IslandStatus.ACTIVE },
            parkedCount = combined.count { it.island.status == IslandStatus.PARKED },
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5_000),
        initialValue = IslandsUiState(),
    )

    fun setFilter(filter: IslandStatusFilter) {
        filterFlow.value = filter
    }

    fun toggleExpanded(islandId: String) {
        expandedIdsFlow.update { current ->
            if (islandId in current) current - islandId else current + islandId
        }
    }

    fun focusIsland(islandId: String) {
        filterFlow.value = IslandStatusFilter.ALL
        expandedIdsFlow.update { it + islandId }
    }

    fun createIsland(name: String, colorToken: ColorToken, onFeedback: (String) -> Unit) {
        viewModelScope.launch {
            runCatching {
                val created = islandsUseCases.createIsland(name = name, colorToken = colorToken)
                settingsRepository.setLastUsedIslandId(created.id)
                expandedIdsFlow.update { it + created.id }
                created
            }.onSuccess { created ->
                onFeedback("Ilha \"${created.name}\" criada.")
            }.onFailure { err ->
                onFeedback(err.message ?: "Não foi possível criar a ilha.")
            }
        }
    }

    fun updateIsland(islandId: String, name: String, colorToken: ColorToken, onFeedback: (String) -> Unit) {
        viewModelScope.launch {
            runCatching {
                islandsUseCases.updateIsland(islandId = islandId, name = name, colorToken = colorToken)
            }.onSuccess { updated ->
                onFeedback("Ilha \"${updated.name}\" atualizada.")
            }.onFailure { err ->
                onFeedback(err.message ?: "Não foi possível atualizar a ilha.")
            }
        }
    }

    fun toggleStatus(islandId: String, onFeedback: (String) -> Unit) {
        viewModelScope.launch {
            runCatching {
                islandsUseCases.toggleIslandStatus(islandId)
            }.onSuccess { updated ->
                val stateLabel = if (updated.status == IslandStatus.PARKED) "estacionada" else "reativada"
                onFeedback("Ilha \"${updated.name}\" $stateLabel.")
            }.onFailure { err ->
                onFeedback(err.message ?: "Falha ao alterar status da ilha.")
            }
        }
    }

    fun togglePinned(islandId: String) {
        viewModelScope.launch {
            runCatching { islandsUseCases.toggleIslandPinned(islandId) }
        }
    }

    fun deleteIsland(islandId: String, onFeedback: (String) -> Unit) {
        viewModelScope.launch {
            runCatching {
                islandsUseCases.deleteIsland(islandId)
            }.onSuccess {
                expandedIdsFlow.update { it - islandId }
                onFeedback("Ilha removida.")
            }.onFailure { err ->
                onFeedback(err.message ?: "Falha ao remover a ilha.")
            }
        }
    }

    fun addTab(islandId: String, rawUrl: String, title: String, onFeedback: (String) -> Unit) {
        viewModelScope.launch {
            runCatching {
                val deviceId = settingsRepository.getOrCreateDeviceId()
                val res = islandsUseCases.addTabToIsland(
                    islandId = islandId,
                    rawUrl = rawUrl,
                    title = title.ifBlank { null },
                    sourceDevice = deviceId,
                )
                settingsRepository.setLastUsedIslandId(islandId)
                expandedIdsFlow.update { it + islandId }
                res
            }.onSuccess { res ->
                val msg = if (res.status == AddTabStatus.CREATED) {
                    "Aba adicionada à ilha."
                } else {
                    "Aba já existia e foi atualizada."
                }
                onFeedback(msg)
            }.onFailure { err ->
                onFeedback(err.message ?: "URL inválida para adicionar à ilha.")
            }
        }
    }

    fun removeTab(tabId: String, onFeedback: (String) -> Unit) {
        viewModelScope.launch {
            runCatching {
                islandsUseCases.removeTabFromIsland(tabId)
            }.onSuccess {
                onFeedback("Aba removida da ilha.")
            }.onFailure { err ->
                onFeedback(err.message ?: "Não foi possível remover a aba.")
            }
        }
    }

    fun moveTab(tabId: String, targetIslandId: String, onFeedback: (String) -> Unit) {
        viewModelScope.launch {
            runCatching {
                islandsUseCases.moveTabToIsland(tabId, targetIslandId)
                settingsRepository.setLastUsedIslandId(targetIslandId)
            }.onSuccess {
                onFeedback("Aba movida para a ilha selecionada.")
            }.onFailure { err ->
                onFeedback(err.message ?: "Não foi possível mover a aba.")
            }
        }
    }

    fun saveTabToBookmarks(tabId: String, onFeedback: (String) -> Unit) {
        viewModelScope.launch {
            runCatching {
                bridgeUseCases.saveIslandTabToBookmarks(tabId)
            }.onSuccess { res ->
                val msg = if (res.status == SaveBookmarkStatus.CREATED) {
                    "Salvo nos Favoritos (${res.bookmark.folderPath})."
                } else {
                    "Favorito mesclado em ${res.bookmark.folderPath}."
                }
                onFeedback(msg)
            }.onFailure { err ->
                onFeedback(err.message ?: "Não foi possível salvar a aba nos Favoritos.")
            }
        }
    }

    fun promoteIslandToBookmarks(islandId: String, targetFolder: String, onFeedback: (String) -> Unit) {
        viewModelScope.launch {
            runCatching {
                bridgeUseCases.promoteIslandToBookmarks(islandId, targetFolder.ifBlank { null })
            }.onSuccess { res ->
                onFeedback(
                    "Ilha promovida para \"${res.targetFolderPath}\": ${res.createdCount} novos, ${res.mergedCount} mesclados.",
                )
            }.onFailure { err ->
                onFeedback(err.message ?: "Não foi possível promover a ilha.")
            }
        }
    }

    companion object {
        fun factory(
            database: AtollDatabase,
            islandsUseCases: IslandsUseCases,
            bridgeUseCases: IslandBookmarkBridgeUseCases,
            settingsRepository: LocalSettingsRepository,
        ): ViewModelProvider.Factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T =
                IslandsViewModel(database, islandsUseCases, bridgeUseCases, settingsRepository) as T
        }
    }
}
