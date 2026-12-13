package app.atoll.ui.settings

import android.content.ContentResolver
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import app.atoll.data.local.AtollDatabase
import app.atoll.data.repository.LocalSettingsRepository
import app.atoll.data.repository.MaintenanceUseCases
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.nio.charset.StandardCharsets

data class SettingsUiState(
    val selectedThemeId: String = LocalSettingsRepository.DEFAULT_THEME_ID,
    val totalBookmarksCount: Int = 0,
    val pendingCategorizationCount: Int = 0,
    val outboxCount: Int = 0,
    val isBusy: Boolean = false,
    val lastStatusSummary: String? = null,
)

class SettingsViewModel(
    database: AtollDatabase,
    private val settingsRepository: LocalSettingsRepository,
    private val maintenanceUseCases: MaintenanceUseCases,
) : ViewModel() {
    private val isBusyFlow = MutableStateFlow(false)
    private val lastStatusFlow = MutableStateFlow<String?>(null)

    val uiState: StateFlow<SettingsUiState> = combine(
        settingsRepository.selectedThemeId,
        database.bookmarkDao().observeActiveCount(),
        database.bookmarkDao().observePendingCategorizationCount(),
        database.syncOutboxDao().observeCount(),
        isBusyFlow,
        lastStatusFlow,
    ) { values ->
        SettingsUiState(
            selectedThemeId = values[0] as String,
            totalBookmarksCount = values[1] as Int,
            pendingCategorizationCount = values[2] as Int,
            outboxCount = values[3] as Int,
            isBusy = values[4] as Boolean,
            lastStatusSummary = values[5] as String?,
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5_000),
        initialValue = SettingsUiState(),
    )

    fun selectTheme(themeId: String) {
        viewModelScope.launch {
            settingsRepository.setSelectedThemeId(themeId)
        }
    }

    fun runSmartOrganizer(
        onlyPending: Boolean,
        onFeedback: (String) -> Unit,
    ) {
        if (isBusyFlow.value) return
        viewModelScope.launch {
            isBusyFlow.value = true
            runCatching {
                withContext(Dispatchers.IO) {
                    maintenanceUseCases.runSmartOrganizer(onlyPending = onlyPending)
                }
            }.onSuccess { result ->
                val summary = "Smart Organizer: ${result.analyzedCount} analisados, " +
                    "${result.updatedCount} atualizados, ${result.skippedCount} sem alterações."
                lastStatusFlow.value = summary
                onFeedback(summary)
            }.onFailure { err ->
                val msg = err.message ?: "Falha ao executar o Smart Organizer."
                lastStatusFlow.value = msg
                onFeedback(msg)
            }
            isBusyFlow.value = false
        }
    }

    fun importNetscapeHtmlFromUri(
        contentResolver: ContentResolver,
        uri: Uri,
        onFeedback: (String) -> Unit,
    ) {
        if (isBusyFlow.value) return
        viewModelScope.launch {
            isBusyFlow.value = true
            runCatching {
                withContext(Dispatchers.IO) {
                    val content = contentResolver.openInputStream(uri)?.bufferedReader(StandardCharsets.UTF_8)
                        ?.use { it.readText() }
                        ?: throw IllegalStateException("Não foi possível ler o arquivo HTML selecionado.")
                    maintenanceUseCases.importNetscapeHtml(content)
                }
            }.onSuccess { result ->
                val summary = "HTML importado: ${result.addedCount} novos, " +
                    "${result.updatedCount} mesclados, ${result.skippedCount} ignorados."
                lastStatusFlow.value = summary
                onFeedback(summary)
            }.onFailure { err ->
                val msg = err.message ?: "Erro ao importar favoritos HTML."
                lastStatusFlow.value = msg
                onFeedback(msg)
            }
            isBusyFlow.value = false
        }
    }

    fun exportNetscapeHtmlToUri(
        contentResolver: ContentResolver,
        uri: Uri,
        onFeedback: (String) -> Unit,
    ) {
        if (isBusyFlow.value) return
        viewModelScope.launch {
            isBusyFlow.value = true
            runCatching {
                withContext(Dispatchers.IO) {
                    val html = maintenanceUseCases.exportNetscapeHtml()
                    contentResolver.openOutputStream(uri)?.bufferedWriter(StandardCharsets.UTF_8)?.use {
                        it.write(html)
                    } ?: throw IllegalStateException("Não foi possível gravar o arquivo HTML.")
                }
            }.onSuccess {
                val summary = "Favoritos exportados em Netscape HTML."
                lastStatusFlow.value = summary
                onFeedback(summary)
            }.onFailure { err ->
                val msg = err.message ?: "Erro ao exportar Netscape HTML."
                lastStatusFlow.value = msg
                onFeedback(msg)
            }
            isBusyFlow.value = false
        }
    }

    fun importBackupJsonFromUri(
        contentResolver: ContentResolver,
        uri: Uri,
        onFeedback: (String) -> Unit,
    ) {
        if (isBusyFlow.value) return
        viewModelScope.launch {
            isBusyFlow.value = true
            runCatching {
                withContext(Dispatchers.IO) {
                    val rawJson = contentResolver.openInputStream(uri)?.bufferedReader(StandardCharsets.UTF_8)
                        ?.use { it.readText() }
                        ?: throw IllegalStateException("Não foi possível ler o arquivo JSON selecionado.")
                    maintenanceUseCases.importBackupJson(rawJson)
                }
            }.onSuccess { res ->
                val summary = "Backup v${res.sourceVersion} importado: " +
                    "${res.islandsAdded + res.islandsUpdated} ilhas, " +
                    "${res.tabsAdded + res.tabsUpdated} abas, " +
                    "${res.bookmarksAdded} novos / ${res.bookmarksUpdated} mesclados."
                lastStatusFlow.value = summary
                onFeedback(summary)
            }.onFailure { err ->
                val msg = err.message ?: "Erro ao importar Backup JSON."
                lastStatusFlow.value = msg
                onFeedback(msg)
            }
            isBusyFlow.value = false
        }
    }

    fun exportBackupJsonToUri(
        contentResolver: ContentResolver,
        uri: Uri,
        onFeedback: (String) -> Unit,
    ) {
        if (isBusyFlow.value) return
        viewModelScope.launch {
            isBusyFlow.value = true
            runCatching {
                withContext(Dispatchers.IO) {
                    val json = maintenanceUseCases.exportBackupJson()
                    contentResolver.openOutputStream(uri)?.bufferedWriter(StandardCharsets.UTF_8)?.use {
                        it.write(json)
                    } ?: throw IllegalStateException("Não foi possível gravar o arquivo de backup JSON.")
                }
            }.onSuccess {
                val summary = "Backup JSON v2 exportado com sucesso."
                lastStatusFlow.value = summary
                onFeedback(summary)
            }.onFailure { err ->
                val msg = err.message ?: "Erro ao exportar Backup JSON v2."
                lastStatusFlow.value = msg
                onFeedback(msg)
            }
            isBusyFlow.value = false
        }
    }

    companion object {
        fun factory(
            database: AtollDatabase,
            settingsRepository: LocalSettingsRepository,
            maintenanceUseCases: MaintenanceUseCases,
        ): ViewModelProvider.Factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T =
                SettingsViewModel(
                    database = database,
                    settingsRepository = settingsRepository,
                    maintenanceUseCases = maintenanceUseCases,
                ) as T
        }
    }
}
