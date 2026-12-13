package app.atoll.ui.islands

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Layers
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.atoll.core.Island
import app.atoll.core.IslandTab
import app.atoll.ui.theme.LocalAtollTokens
import app.atoll.ui.util.ExternalLinkOpener

@Composable
fun IslandsScreen(
    viewModel: IslandsViewModel,
    onFeedback: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = LocalAtollTokens.current
    val context = LocalContext.current
    val state by viewModel.uiState.collectAsStateWithLifecycle()

    var showCreateDialog by remember { mutableStateOf(false) }
    var editingIsland by remember { mutableStateOf<Island?>(null) }
    var addingTabForIsland by remember { mutableStateOf<Island?>(null) }
    var movingTab by remember { mutableStateOf<IslandTab?>(null) }
    var promotingIsland by remember { mutableStateOf<IslandWithTabs?>(null) }

    Column(
        modifier = modifier
            .fillMaxSize()
            .padding(horizontal = tokens.cardPadding),
        verticalArrangement = Arrangement.spacedBy(tokens.listGap),
    ) {
        // Filter strip + New Island button
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = tokens.cardPadding),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                IslandStatusFilter.entries.forEach { filter ->
                    val selected = state.filter == filter
                    val countSuffix = when (filter) {
                        IslandStatusFilter.ALL -> " (${state.allIslands.size})"
                        IslandStatusFilter.ACTIVE -> " (${state.activeCount})"
                        IslandStatusFilter.PARKED -> " (${state.parkedCount})"
                    }
                    Surface(
                        modifier = Modifier
                            .clip(tokens.chipShape)
                            .clickable { viewModel.setFilter(filter) },
                        shape = tokens.chipShape,
                        color = if (selected) tokens.primary else tokens.surface,
                        border = BorderStroke(
                            width = tokens.borderWidth,
                            color = if (selected) tokens.primary else tokens.border,
                        ),
                    ) {
                        Text(
                            text = tokens.formatLabel("${filter.label}$countSuffix"),
                            color = if (selected) tokens.onPrimary else tokens.textPrimary,
                            fontFamily = tokens.fontFamily,
                            fontSize = 11.sp,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                        )
                    }
                }
            }

            Button(
                onClick = { showCreateDialog = true },
                shape = tokens.buttonShape,
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = tokens.primary,
                    contentColor = tokens.onPrimary,
                ),
            ) {
                Icon(
                    imageVector = Icons.Outlined.Add,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp),
                )
                Text(
                    text = tokens.formatLabel("Nova"),
                    fontFamily = tokens.fontFamily,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(start = 4.dp),
                )
            }
        }

        if (state.visibleIslands.isEmpty()) {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = tokens.cardShape,
                color = tokens.surface,
                border = BorderStroke(tokens.borderWidth, tokens.border),
                shadowElevation = tokens.elevation,
            ) {
                Column(
                    modifier = Modifier.padding(tokens.cardPadding),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(tokens.buttonShape)
                            .background(tokens.surfaceElevated),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Layers,
                            contentDescription = null,
                            tint = tokens.primary,
                        )
                    }
                    Text(
                        text = tokens.formatHeading(
                            if (state.allIslands.isEmpty()) "Nenhuma ilha criada" else "Nenhuma ilha neste filtro",
                        ),
                        color = tokens.textPrimary,
                        fontFamily = tokens.fontFamily,
                        fontWeight = tokens.headingWeight,
                        fontSize = 15.sp,
                    )
                    Text(
                        text = if (state.allIslands.isEmpty()) {
                            "Organize suas sessões de estudo, trabalho ou pesquisa em Ilhas de Abas 100% offline-first."
                        } else {
                            "Altere o filtro acima ou crie uma nova ilha."
                        },
                        color = tokens.textMuted,
                        fontFamily = tokens.fontFamily,
                        fontSize = tokens.baseFontSize,
                    )
                    Button(
                        onClick = { showCreateDialog = true },
                        shape = tokens.buttonShape,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = tokens.primary,
                            contentColor = tokens.onPrimary,
                        ),
                    ) {
                        Text(tokens.formatLabel("Criar primeira ilha"), fontFamily = tokens.fontFamily)
                    }
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = 20.dp),
                verticalArrangement = Arrangement.spacedBy(tokens.listGap),
            ) {
                items(
                    items = state.visibleIslands,
                    key = { it.island.id },
                ) { item ->
                    IslandCard(
                        item = item,
                        expanded = item.island.id in state.expandedIslandIds,
                        onToggleExpand = { viewModel.toggleExpanded(item.island.id) },
                        onEditIsland = { editingIsland = item.island },
                        onAddTab = { addingTabForIsland = item.island },
                        onToggleStatus = { viewModel.toggleStatus(item.island.id, onFeedback) },
                        onTogglePin = { viewModel.togglePinned(item.island.id) },
                        onPromoteToBookmarks = { promotingIsland = item },
                        onDeleteIsland = { viewModel.deleteIsland(item.island.id, onFeedback) },
                        onOpenTab = { tab ->
                            ExternalLinkOpener.openUrl(
                                context = context,
                                url = tab.url,
                                toolbarColorArgb = tokens.surface.toArgb(),
                                isDarkTheme = tokens.isDark,
                            )
                        },
                        onSaveTabToBookmarks = { tab -> viewModel.saveTabToBookmarks(tab.id, onFeedback) },
                        onMoveTab = { tab -> movingTab = tab },
                        onRemoveTab = { tab -> viewModel.removeTab(tab.id, onFeedback) },
                    )
                }
            }
        }
    }

    if (showCreateDialog) {
        IslandEditorDialog(
            initialIsland = null,
            onDismiss = { showCreateDialog = false },
            onConfirm = { name, color ->
                showCreateDialog = false
                viewModel.createIsland(name, color, onFeedback)
            },
        )
    }

    editingIsland?.let { target ->
        IslandEditorDialog(
            initialIsland = target,
            onDismiss = { editingIsland = null },
            onConfirm = { name, color ->
                editingIsland = null
                viewModel.updateIsland(target.id, name, color, onFeedback)
            },
        )
    }

    addingTabForIsland?.let { target ->
        AddTabToIslandDialog(
            islandName = target.name,
            onDismiss = { addingTabForIsland = null },
            onConfirm = { url, title ->
                addingTabForIsland = null
                viewModel.addTab(target.id, url, title, onFeedback)
            },
        )
    }

    movingTab?.let { tab ->
        val candidates = state.allIslands.map { it.island }.filter { it.id != tab.islandId }
        MoveTabToIslandDialog(
            tab = tab,
            candidateIslands = candidates,
            onDismiss = { movingTab = null },
            onSelectIsland = { dest ->
                movingTab = null
                viewModel.moveTab(tab.id, dest.id, onFeedback)
            },
        )
    }

    promotingIsland?.let { target ->
        PromoteIslandDialog(
            island = target.island,
            tabCount = target.tabs.size,
            onDismiss = { promotingIsland = null },
            onConfirm = { folder ->
                promotingIsland = null
                viewModel.promoteIslandToBookmarks(target.island.id, folder, onFeedback)
            },
        )
    }
}
