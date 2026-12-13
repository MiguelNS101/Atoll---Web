package app.atoll.ui.vault

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.FilterList
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import app.atoll.core.Bookmark
import app.atoll.ui.theme.LocalAtollTokens
import app.atoll.ui.util.ExternalLinkOpener

@Composable
fun VaultScreen(
    viewModel: VaultViewModel,
    onFeedback: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = LocalAtollTokens.current
    val context = LocalContext.current
    val state by viewModel.uiState.collectAsStateWithLifecycle()

    var showFacetsSheet by remember { mutableStateOf(false) }
    var showAddDialog by remember { mutableStateOf(false) }
    var editingBookmark by remember { mutableStateOf<Bookmark?>(null) }
    var sendingBookmark by remember { mutableStateOf<Bookmark?>(null) }
    var showBatchMoveDialog by remember { mutableStateOf(false) }
    var showBatchTagsDialog by remember { mutableStateOf(false) }

    Column(
        modifier = modifier
            .fillMaxSize()
            .padding(horizontal = tokens.cardPadding),
        verticalArrangement = Arrangement.spacedBy(tokens.listGap),
    ) {
        // Inline Search + Add button
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = tokens.cardPadding),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = state.filter.query,
                onValueChange = viewModel::setQuery,
                singleLine = true,
                placeholder = {
                    Text(
                        text = tokens.searchPlaceholder,
                        color = tokens.textMuted,
                        fontFamily = tokens.fontFamily,
                        fontSize = 12.sp,
                    )
                },
                leadingIcon = {
                    Icon(
                        imageVector = Icons.Outlined.Search,
                        contentDescription = null,
                        tint = tokens.primary,
                        modifier = Modifier.size(18.dp),
                    )
                },
                trailingIcon = {
                    if (state.filter.query.isNotEmpty()) {
                        IconButton(onClick = { viewModel.setQuery("") }) {
                            Icon(
                                imageVector = Icons.Outlined.Close,
                                contentDescription = "Limpar",
                                tint = tokens.textMuted,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                    }
                },
                shape = tokens.inputShape,
                modifier = Modifier.weight(1f),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = tokens.borderFocus,
                    unfocusedBorderColor = tokens.border,
                    focusedTextColor = tokens.textPrimary,
                    unfocusedTextColor = tokens.textPrimary,
                ),
            )

            Button(
                onClick = { showAddDialog = true },
                shape = tokens.buttonShape,
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = tokens.primary,
                    contentColor = tokens.onPrimary,
                ),
            ) {
                Icon(
                    imageVector = Icons.Outlined.Add,
                    contentDescription = "Novo favorito",
                    modifier = Modifier.size(18.dp),
                )
            }
        }

        // Filter Chips row
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FilterPill(
                label = "Pastas & Facetas",
                selected = state.filter.selectedFolderPath != null ||
                    state.filter.selectedDomain != null ||
                    state.filter.selectedTag != null,
                leadingIcon = {
                    Icon(
                        imageVector = Icons.Outlined.FilterList,
                        contentDescription = null,
                        modifier = Modifier.size(14.dp),
                    )
                },
                onClick = { showFacetsSheet = true },
            )

            FilterPill(
                label = "Favoritos",
                selected = state.filter.onlyFavorites,
                leadingIcon = {
                    Icon(
                        imageVector = Icons.Outlined.StarBorder,
                        contentDescription = null,
                        modifier = Modifier.size(14.dp),
                    )
                },
                onClick = viewModel::toggleOnlyFavorites,
            )

            state.filter.selectedFolderPath?.let { folder ->
                FilterPill(
                    label = "Pasta: $folder ×",
                    selected = true,
                    onClick = { viewModel.selectFolder(null) },
                )
            }
            state.filter.selectedDomain?.let { domain ->
                FilterPill(
                    label = "$domain ×",
                    selected = true,
                    onClick = { viewModel.selectDomain(null) },
                )
            }
            state.filter.selectedTag?.let { tag ->
                FilterPill(
                    label = "#$tag ×",
                    selected = true,
                    onClick = { viewModel.selectTag(null) },
                )
            }
            if (state.filter.hasActiveFilters) {
                FilterPill(
                    label = "Limpar filtros",
                    selected = false,
                    onClick = viewModel::clearFilters,
                )
            }
        }

        if (state.selectionMode) {
            BatchActionBar(
                selectedCount = state.selectedIds.size,
                onSelectAll = viewModel::selectAllVisible,
                onMoveFolder = { showBatchMoveDialog = true },
                onAddTags = { showBatchTagsDialog = true },
                onDelete = { viewModel.batchDeleteSelected(onFeedback) },
                onClear = viewModel::clearSelection,
            )
        }

        if (state.filteredBookmarks.isEmpty()) {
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
                            imageVector = Icons.Outlined.BookmarkBorder,
                            contentDescription = null,
                            tint = tokens.primary,
                        )
                    }
                    Text(
                        text = tokens.formatHeading(
                            if (state.allBookmarks.isEmpty()) {
                                "Biblioteca limpa (0 favoritos)"
                            } else {
                                "Nenhum favorito corresponde ao filtro"
                            },
                        ),
                        color = tokens.textPrimary,
                        fontFamily = tokens.fontFamily,
                        fontWeight = tokens.headingWeight,
                        fontSize = 15.sp,
                    )
                    Text(
                        text = if (state.allBookmarks.isEmpty()) {
                            "Compartilhe links de qualquer app para o Atoll ou importe seus favoritos em Ajustes."
                        } else {
                            "Ajuste os termos de busca ou limpe os filtros ativos."
                        },
                        color = tokens.textMuted,
                        fontFamily = tokens.fontFamily,
                        fontSize = tokens.baseFontSize,
                    )
                    if (state.allBookmarks.isEmpty()) {
                        Button(
                            onClick = { showAddDialog = true },
                            shape = tokens.buttonShape,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = tokens.primary,
                                contentColor = tokens.onPrimary,
                            ),
                        ) {
                            Text(tokens.formatLabel("Adicionar favorito"), fontFamily = tokens.fontFamily)
                        }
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
                    items = state.filteredBookmarks,
                    key = { it.id },
                ) { bookmark ->
                    val isSelected = bookmark.id in state.selectedIds
                    BookmarkCard(
                        bookmark = bookmark,
                        selectionMode = state.selectionMode,
                        selected = isSelected,
                        onClick = {
                            if (state.selectionMode) {
                                viewModel.toggleSelection(bookmark.id)
                            } else {
                                ExternalLinkOpener.openUrl(
                                    context = context,
                                    url = bookmark.url,
                                    toolbarColorArgb = tokens.surface.toArgb(),
                                    isDarkTheme = tokens.isDark,
                                )
                            }
                        },
                        onLongClick = { viewModel.startSelection(bookmark.id) },
                        onToggleFavorite = { viewModel.toggleFavorite(bookmark.id) },
                        onEdit = { editingBookmark = bookmark },
                        onSendToIsland = { sendingBookmark = bookmark },
                        onDelete = { viewModel.deleteBookmark(bookmark.id, onFeedback) },
                    )
                }
            }
        }
    }

    if (showFacetsSheet) {
        VaultFacetsSheet(
            folderTree = state.folderTree,
            domainFacets = state.domainFacets,
            tagFacets = state.tagFacets,
            selectedFolderPath = state.filter.selectedFolderPath,
            selectedDomain = state.filter.selectedDomain,
            selectedTag = state.filter.selectedTag,
            onSelectFolder = viewModel::selectFolder,
            onSelectDomain = viewModel::selectDomain,
            onSelectTag = viewModel::selectTag,
            onDismiss = { showFacetsSheet = false },
        )
    }

    if (showAddDialog) {
        AddBookmarkDialog(
            onDismiss = { showAddDialog = false },
            onConfirm = { url, title, folder, tags, notes ->
                showAddDialog = false
                viewModel.addBookmark(url, title, folder, tags, notes, onFeedback)
            },
        )
    }

    editingBookmark?.let { target ->
        EditBookmarkDialog(
            bookmark = target,
            onDismiss = { editingBookmark = null },
            onConfirm = { title, folder, tags, notes, fav ->
                editingBookmark = null
                viewModel.updateBookmark(target.id, title, folder, tags, notes, fav, onFeedback)
            },
        )
    }

    sendingBookmark?.let { target ->
        SendBookmarkToIslandDialog(
            bookmark = target,
            islands = state.activeIslands,
            onDismiss = { sendingBookmark = null },
            onSelectIsland = { island ->
                sendingBookmark = null
                viewModel.sendBookmarkToIsland(target.id, island.id, onFeedback)
            },
        )
    }

    if (showBatchMoveDialog) {
        BatchInputDialog(
            title = "Mover selecionados",
            label = "Pasta de destino",
            placeholder = "Ex.: Trabalho/Referências",
            confirmLabel = "Mover",
            onDismiss = { showBatchMoveDialog = false },
            onConfirm = { folder ->
                showBatchMoveDialog = false
                viewModel.batchMoveSelected(folder, onFeedback)
            },
        )
    }

    if (showBatchTagsDialog) {
        BatchInputDialog(
            title = "Adicionar tags em lote",
            label = "Tags separadas por vírgula",
            placeholder = "kotlin, estudo",
            confirmLabel = "Aplicar",
            onDismiss = { showBatchTagsDialog = false },
            onConfirm = { tagsRaw ->
                showBatchTagsDialog = false
                viewModel.batchAddTagsSelected(tagsRaw, onFeedback)
            },
        )
    }
}

@Composable
private fun FilterPill(
    label: String,
    selected: Boolean,
    leadingIcon: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
) {
    val tokens = LocalAtollTokens.current
    Surface(
        modifier = Modifier
            .clip(tokens.chipShape)
            .clickable { onClick() },
        shape = tokens.chipShape,
        color = if (selected) tokens.primary else tokens.surface,
        border = BorderStroke(
            width = tokens.borderWidth,
            color = if (selected) tokens.primary else tokens.border,
        ),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            if (leadingIcon != null) {
                leadingIcon()
            }
            Text(
                text = tokens.formatLabel(label),
                color = if (selected) tokens.onPrimary else tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontSize = 11.sp,
            )
        }
    }
}
