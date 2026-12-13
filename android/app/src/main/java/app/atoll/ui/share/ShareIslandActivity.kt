package app.atoll.ui.share

import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.History
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.atoll.AppContainer
import app.atoll.core.ColorToken
import app.atoll.core.Island
import app.atoll.core.ParsedShareLink
import app.atoll.core.ShareIntentParser
import app.atoll.data.local.toDomain
import app.atoll.data.repository.AddTabStatus
import app.atoll.data.repository.LocalSettingsRepository
import app.atoll.ui.theme.AtollTheme
import app.atoll.ui.theme.LocalAtollTokens
import app.atoll.ui.theme.ThemeRegistry
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Transparent overlay Share Target showing a fast ModalBottomSheet to add a shared link
 * into an existing Island (with lastUsedIslandId pinned at top) or create a new Island inline.
 */
class ShareIslandActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val incomingIntent = intent
        if (incomingIntent?.action != Intent.ACTION_SEND || incomingIntent.type != "text/plain") {
            finish()
            return
        }

        val container = AppContainer.getInstance(applicationContext)
        val parsed = ShareIntentParser.parseSharedLink(
            sharedText = incomingIntent.getStringExtra(Intent.EXTRA_TEXT),
            sharedSubject = incomingIntent.getStringExtra(Intent.EXTRA_SUBJECT),
            trackingParams = container.smartRules.trackingParams,
        )

        if (parsed == null) {
            Toast.makeText(applicationContext, "Nenhum link web válido encontrado.", Toast.LENGTH_SHORT).show()
            finish()
            return
        }

        setContent {
            val selectedThemeId by container.settingsRepository.selectedThemeId.collectAsStateWithLifecycle(
                initialValue = LocalSettingsRepository.DEFAULT_THEME_ID,
            )
            val themePack = remember(selectedThemeId) {
                ThemeRegistry.getThemeById(applicationContext, selectedThemeId)
            }
            val lastUsedIslandId by container.settingsRepository.lastUsedIslandId.collectAsStateWithLifecycle(
                initialValue = null,
            )
            val islands by remember {
                container.database.islandDao().observeActiveIslands().map { list ->
                    list.map { it.toDomain() }
                }
            }.collectAsStateWithLifecycle(initialValue = emptyList())

            val sortedIslands = remember(islands, lastUsedIslandId) {
                if (lastUsedIslandId == null) {
                    islands
                } else {
                    val pinnedLast = islands.firstOrNull { it.id == lastUsedIslandId }
                    if (pinnedLast != null) {
                        listOf(pinnedLast) + islands.filterNot { it.id == lastUsedIslandId }
                    } else {
                        islands
                    }
                }
            }

            val scope = rememberCoroutineScope()

            AtollTheme(themePack = themePack) {
                ShareToIslandSheet(
                    parsed = parsed,
                    islands = sortedIslands,
                    lastUsedIslandId = lastUsedIslandId,
                    onDismiss = { finish() },
                    onSelectIsland = { island ->
                        scope.launch {
                            val msg = withContext(Dispatchers.IO) {
                                runCatching {
                                    val deviceId = container.settingsRepository.getOrCreateDeviceId()
                                    val res = container.islandsUseCases.addTabToIsland(
                                        islandId = island.id,
                                        rawUrl = parsed.rawUrl,
                                        title = parsed.title,
                                        sourceDevice = deviceId,
                                    )
                                    container.settingsRepository.setLastUsedIslandId(island.id)
                                    if (res.status == AddTabStatus.CREATED) {
                                        "Enviado para a ilha \"${island.name}\""
                                    } else {
                                        "Link atualizado na ilha \"${island.name}\""
                                    }
                                }.getOrElse {
                                    "Não foi possível enviar para a ilha."
                                }
                            }
                            Toast.makeText(applicationContext, msg, Toast.LENGTH_SHORT).show()
                            finish()
                        }
                    },
                    onCreateAndAdd = { newName, colorToken ->
                        scope.launch {
                            val msg = withContext(Dispatchers.IO) {
                                runCatching {
                                    val deviceId = container.settingsRepository.getOrCreateDeviceId()
                                    val created = container.islandsUseCases.createIsland(
                                        name = newName,
                                        colorToken = colorToken,
                                    )
                                    container.islandsUseCases.addTabToIsland(
                                        islandId = created.id,
                                        rawUrl = parsed.rawUrl,
                                        title = parsed.title,
                                        sourceDevice = deviceId,
                                    )
                                    container.settingsRepository.setLastUsedIslandId(created.id)
                                    "Nova ilha \"${created.name}\" criada com o link!"
                                }.getOrElse { err ->
                                    err.message ?: "Não foi possível criar a ilha."
                                }
                            }
                            Toast.makeText(applicationContext, msg, Toast.LENGTH_SHORT).show()
                            finish()
                        }
                    },
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun ShareToIslandSheet(
    parsed: ParsedShareLink,
    islands: List<Island>,
    lastUsedIslandId: String?,
    onDismiss: () -> Unit,
    onSelectIsland: (Island) -> Unit,
    onCreateAndAdd: (name: String, colorToken: ColorToken) -> Unit,
) {
    val tokens = LocalAtollTokens.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var showCreateInline by remember(islands.isEmpty()) { mutableStateOf(islands.isEmpty()) }
    var newIslandName by remember { mutableStateOf("") }
    var selectedColor by remember { mutableStateOf(ColorToken.BLUE) }
    var isSaving by remember { mutableStateOf(false) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = tokens.surface,
        contentColor = tokens.textPrimary,
        shape = tokens.cardShape,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = tokens.cardPadding)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = tokens.formatHeading("Enviar para Ilha"),
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontWeight = tokens.headingWeight,
                fontSize = 16.sp,
            )

            // Link preview card
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = tokens.buttonShape,
                color = tokens.surfaceElevated,
                border = BorderStroke(tokens.borderWidth, tokens.border),
            ) {
                Column(
                    modifier = Modifier.padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = parsed.title,
                        color = tokens.textPrimary,
                        fontFamily = tokens.fontFamily,
                        fontWeight = tokens.headingWeight,
                        fontSize = 13.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = parsed.normalized.domain,
                        color = tokens.textMuted,
                        fontFamily = tokens.fontFamily,
                        fontSize = 11.sp,
                    )
                }
            }

            if (islands.isNotEmpty()) {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 260.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(islands, key = { it.id }) { island ->
                        val isLastUsed = island.id == lastUsedIslandId
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(tokens.buttonShape)
                                .clickable(enabled = !isSaving) {
                                    isSaving = true
                                    onSelectIsland(island)
                                },
                            shape = tokens.buttonShape,
                            color = if (isLastUsed) tokens.surfaceElevated else tokens.surface,
                            border = BorderStroke(
                                width = tokens.borderWidth,
                                color = if (isLastUsed) tokens.borderFocus else tokens.border,
                            ),
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 11.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(12.dp)
                                        .clip(tokens.chipShape)
                                        .background(tokens.islandColor(island.colorToken)),
                                )
                                Text(
                                    text = island.name,
                                    color = tokens.textPrimary,
                                    fontFamily = tokens.fontFamily,
                                    fontWeight = tokens.headingWeight,
                                    fontSize = 14.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                if (isLastUsed) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Outlined.History,
                                            contentDescription = null,
                                            tint = tokens.primary,
                                            modifier = Modifier.size(14.dp),
                                        )
                                        Text(
                                            text = tokens.formatLabel("Última usada"),
                                            color = tokens.primary,
                                            fontFamily = tokens.fontFamily,
                                            fontSize = 10.sp,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if (!showCreateInline) {
                OutlinedButton(
                    onClick = { showCreateInline = true },
                    shape = tokens.buttonShape,
                    border = BorderStroke(tokens.borderWidth, tokens.border),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Add,
                        contentDescription = null,
                        tint = tokens.primary,
                        modifier = Modifier.size(16.dp),
                    )
                    Text(
                        text = tokens.formatLabel("Nova ilha"),
                        color = tokens.primary,
                        fontFamily = tokens.fontFamily,
                        modifier = Modifier.padding(start = 6.dp),
                    )
                }
            } else {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = tokens.cardShape,
                    color = tokens.surfaceElevated,
                    border = BorderStroke(tokens.borderWidth, tokens.borderFocus),
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(
                            text = tokens.formatLabel("Criar nova ilha e salvar link"),
                            color = tokens.textPrimary,
                            fontFamily = tokens.fontFamily,
                            fontWeight = tokens.headingWeight,
                            fontSize = 12.sp,
                        )
                        OutlinedTextField(
                            value = newIslandName,
                            onValueChange = { newIslandName = it },
                            singleLine = true,
                            placeholder = { Text("Nome da ilha", fontFamily = tokens.fontFamily) },
                            shape = tokens.inputShape,
                            modifier = Modifier.fillMaxWidth(),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = tokens.borderFocus,
                                unfocusedBorderColor = tokens.border,
                                focusedTextColor = tokens.textPrimary,
                                unfocusedTextColor = tokens.textPrimary,
                            ),
                        )
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            ColorToken.entries.forEach { token ->
                                val selected = selectedColor == token
                                Box(
                                    modifier = Modifier
                                        .size(28.dp)
                                        .clip(tokens.chipShape)
                                        .background(tokens.islandColor(token))
                                        .clickable { selectedColor = token },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    if (selected) {
                                        Icon(
                                            imageVector = Icons.Outlined.Check,
                                            contentDescription = null,
                                            tint = tokens.onPrimary,
                                            modifier = Modifier.size(14.dp),
                                        )
                                    }
                                }
                            }
                        }
                        Button(
                            onClick = {
                                isSaving = true
                                onCreateAndAdd(newIslandName.trim(), selectedColor)
                            },
                            enabled = !isSaving && newIslandName.isNotBlank(),
                            shape = tokens.buttonShape,
                            modifier = Modifier.fillMaxWidth(),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = tokens.primary,
                                contentColor = tokens.onPrimary,
                            ),
                        ) {
                            Text(
                                text = tokens.formatLabel("Criar e enviar"),
                                fontFamily = tokens.fontFamily,
                            )
                        }
                    }
                }
            }
        }
    }
}
