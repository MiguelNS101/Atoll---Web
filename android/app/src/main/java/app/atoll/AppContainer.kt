package app.atoll

import android.content.Context
import app.atoll.core.SmartRulesConfig
import app.atoll.data.local.AtollDatabase
import app.atoll.data.repository.BookmarksUseCases
import app.atoll.data.repository.IslandBookmarkBridgeUseCases
import app.atoll.data.repository.IslandsUseCases
import app.atoll.data.repository.LocalSettingsRepository
import app.atoll.data.repository.MaintenanceUseCases
import app.atoll.data.repository.OutboxRepository
import app.atoll.data.repository.SaveBookmarkUseCase
import app.atoll.ui.theme.ThemePackDto
import app.atoll.ui.theme.ThemeRegistry

class AppContainer(context: Context) {
    val appContext: Context = context.applicationContext
    val database: AtollDatabase = AtollDatabase.createPersistent(appContext)
    val settingsRepository: LocalSettingsRepository = LocalSettingsRepository(appContext)
    val smartRules: SmartRulesConfig = ThemeRegistry.getSmartRules(appContext)
    val themes: List<ThemePackDto> = ThemeRegistry.getThemes(appContext)

    val outboxRepository: OutboxRepository = OutboxRepository(database)
    val saveBookmarkUseCase: SaveBookmarkUseCase = SaveBookmarkUseCase(
        database = database,
        outboxRepository = outboxRepository,
        rules = smartRules,
    )
    val islandsUseCases: IslandsUseCases = IslandsUseCases(
        database = database,
        outboxRepository = outboxRepository,
        rules = smartRules,
    )
    val bookmarksUseCases: BookmarksUseCases = BookmarksUseCases(
        database = database,
        outboxRepository = outboxRepository,
        rules = smartRules,
    )
    val bridgeUseCases: IslandBookmarkBridgeUseCases = IslandBookmarkBridgeUseCases(
        database = database,
        saveBookmarkUseCase = saveBookmarkUseCase,
        islandsUseCases = islandsUseCases,
    )
    val maintenanceUseCases: MaintenanceUseCases = MaintenanceUseCases(
        database = database,
        rules = smartRules,
    )

    companion object {
        @Volatile
        private var instance: AppContainer? = null

        fun getInstance(context: Context): AppContainer =
            instance ?: synchronized(this) {
                instance ?: AppContainer(context).also { instance = it }
            }
    }
}
