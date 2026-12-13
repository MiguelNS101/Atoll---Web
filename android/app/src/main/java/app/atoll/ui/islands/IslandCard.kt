package app.atoll.ui.islands

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.BookmarkAdd
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.OpenInBrowser
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.Unarchive
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.atoll.core.Island
import app.atoll.core.IslandStatus
import app.atoll.core.IslandTab
import app.atoll.ui.theme.LocalAtollTokens

@Composable
fun IslandCard(
    item: IslandWithTabs,
    expanded: Boolean,
    onToggleExpand: () -> Unit,
    onEditIsland: () -> Unit,
    onAddTab: () -> Unit,
    onToggleStatus: () -> Unit,
    onTogglePin: () -> Unit,
    onPromoteToBookmarks: () -> Unit,
    onDeleteIsland: () -> Unit,
    onOpenTab: (IslandTab) -> Unit,
    onSaveTabToBookmarks: (IslandTab) -> Unit,
    onMoveTab: (IslandTab) -> Unit,
    onRemoveTab: (IslandTab) -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = LocalAtollTokens.current
    val island = item.island
    val accentColor = tokens.islandColor(island.colorToken)
    var islandMenuExpanded by remember { mutableStateOf(false) }

    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = tokens.cardShape,
        color = tokens.surface,
        border = BorderStroke(
            width = tokens.borderWidth,
            color = if (expanded) tokens.borderFocus else tokens.border,
        ),
        shadowElevation = tokens.elevation,
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            // Top accent strip
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(3.dp)
                    .background(accentColor),
            )

            // Header Row
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { onToggleExpand() }
                    .padding(horizontal = tokens.cardPadding, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(12.dp)
                        .clip(tokens.chipShape)
                        .background(accentColor),
                )

                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            text = tokens.formatHeading(island.name),
                            color = tokens.textPrimary,
                            fontFamily = tokens.fontFamily,
                            fontWeight = tokens.headingWeight,
                            fontSize = 15.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        if (island.isPinned) {
                            Icon(
                                imageVector = Icons.Outlined.PushPin,
                                contentDescription = "Fixada",
                                tint = tokens.primary,
                                modifier = Modifier.size(14.dp),
                            )
                        }
                    }

                    val statusLabel = if (island.status == IslandStatus.PARKED) "Estacionada" else "Ativa"
                    val tabWord = if (item.tabs.size == 1) "aba" else "abas"
                    Text(
                        text = "${item.tabs.size} $tabWord · ${tokens.formatLabel(statusLabel)}",
                        color = tokens.textMuted,
                        fontFamily = tokens.fontFamily,
                        fontSize = 11.sp,
                    )
                }

                IconButton(
                    onClick = onAddTab,
                    modifier = Modifier.size(34.dp),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Add,
                        contentDescription = "Adicionar aba",
                        tint = tokens.primary,
                        modifier = Modifier.size(18.dp),
                    )
                }

                Box {
                    IconButton(
                        onClick = { islandMenuExpanded = true },
                        modifier = Modifier.size(34.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.MoreVert,
                            contentDescription = "Ações da ilha",
                            tint = tokens.textMuted,
                            modifier = Modifier.size(18.dp),
                        )
                    }

                    DropdownMenu(
                        expanded = islandMenuExpanded,
                        onDismissRequest = { islandMenuExpanded = false },
                        containerColor = tokens.surfaceElevated,
                    ) {
                        DropdownMenuItem(
                            text = { Text("Editar ilha", color = tokens.textPrimary, fontFamily = tokens.fontFamily) },
                            leadingIcon = { Icon(Icons.Outlined.Edit, null, tint = tokens.textMuted) },
                            onClick = {
                                islandMenuExpanded = false
                                onEditIsland()
                            },
                        )
                        DropdownMenuItem(
                            text = {
                                Text(
                                    if (island.isPinned) "Desafixar" else "Fixar no topo",
                                    color = tokens.textPrimary,
                                    fontFamily = tokens.fontFamily,
                                )
                            },
                            leadingIcon = { Icon(Icons.Outlined.PushPin, null, tint = tokens.textMuted) },
                            onClick = {
                                islandMenuExpanded = false
                                onTogglePin()
                            },
                        )
                        DropdownMenuItem(
                            text = {
                                Text(
                                    if (island.status == IslandStatus.ACTIVE) "Estacionar ilha" else "Reativar ilha",
                                    color = tokens.textPrimary,
                                    fontFamily = tokens.fontFamily,
                                )
                            },
                            leadingIcon = {
                                Icon(
                                    if (island.status == IslandStatus.ACTIVE) Icons.Outlined.Archive else Icons.Outlined.Unarchive,
                                    null,
                                    tint = tokens.textMuted,
                                )
                            },
                            onClick = {
                                islandMenuExpanded = false
                                onToggleStatus()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text("Promover para Favoritos", color = tokens.textPrimary, fontFamily = tokens.fontFamily) },
                            leadingIcon = { Icon(Icons.Outlined.BookmarkAdd, null, tint = tokens.primary) },
                            onClick = {
                                islandMenuExpanded = false
                                onPromoteToBookmarks()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text("Remover ilha", color = tokens.error, fontFamily = tokens.fontFamily) },
                            leadingIcon = { Icon(Icons.Outlined.DeleteOutline, null, tint = tokens.error) },
                            onClick = {
                                islandMenuExpanded = false
                                onDeleteIsland()
                            },
                        )
                    }
                }

                Icon(
                    imageVector = if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                    contentDescription = if (expanded) "Recolher" else "Expandir",
                    tint = tokens.textMuted,
                    modifier = Modifier.size(20.dp),
                )
            }

            if (expanded) {
                HorizontalDivider(color = tokens.border, thickness = tokens.borderWidth)

                if (item.tabs.isEmpty()) {
                    Text(
                        text = "Nenhuma aba nesta ilha. Toque em + ou compartilhe links do navegador.",
                        color = tokens.textMuted,
                        fontFamily = tokens.fontFamily,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(tokens.cardPadding),
                    )
                } else {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        item.tabs.forEachIndexed { idx, tab ->
                            IslandTabRow(
                                tab = tab,
                                accentColor = accentColor,
                                onOpen = { onOpenTab(tab) },
                                onSaveToBookmarks = { onSaveTabToBookmarks(tab) },
                                onMove = { onMoveTab(tab) },
                                onRemove = { onRemoveTab(tab) },
                            )
                            if (idx < item.tabs.lastIndex) {
                                HorizontalDivider(
                                    color = tokens.border.copy(alpha = 0.5f),
                                    thickness = tokens.borderWidth,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun IslandTabRow(
    tab: IslandTab,
    accentColor: androidx.compose.ui.graphics.Color,
    onOpen: () -> Unit,
    onSaveToBookmarks: () -> Unit,
    onMove: () -> Unit,
    onRemove: () -> Unit,
) {
    val tokens = LocalAtollTokens.current
    var menuExpanded by remember { mutableStateOf(false) }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onOpen() }
            .padding(horizontal = tokens.cardPadding, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier
                .width(3.dp)
                .height(28.dp)
                .clip(tokens.chipShape)
                .background(accentColor.copy(alpha = 0.7f)),
        )

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                text = tab.title,
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontSize = 13.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = tab.domain,
                color = tokens.textMuted,
                fontFamily = tokens.fontFamily,
                fontSize = 11.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }

        IconButton(
            onClick = onOpen,
            modifier = Modifier.size(32.dp),
        ) {
            Icon(
                imageVector = Icons.Outlined.OpenInBrowser,
                contentDescription = "Abrir aba",
                tint = tokens.primary,
                modifier = Modifier.size(16.dp),
            )
        }

        Box {
            IconButton(
                onClick = { menuExpanded = true },
                modifier = Modifier.size(32.dp),
            ) {
                Icon(
                    imageVector = Icons.Outlined.MoreVert,
                    contentDescription = "Mais opções da aba",
                    tint = tokens.textMuted,
                    modifier = Modifier.size(16.dp),
                )
            }
            DropdownMenu(
                expanded = menuExpanded,
                onDismissRequest = { menuExpanded = false },
                containerColor = tokens.surfaceElevated,
            ) {
                DropdownMenuItem(
                    text = { Text("Salvar nos Favoritos", color = tokens.textPrimary, fontFamily = tokens.fontFamily) },
                    leadingIcon = { Icon(Icons.Outlined.BookmarkAdd, null, tint = tokens.primary) },
                    onClick = {
                        menuExpanded = false
                        onSaveToBookmarks()
                    },
                )
                DropdownMenuItem(
                    text = { Text("Mover para outra ilha", color = tokens.textPrimary, fontFamily = tokens.fontFamily) },
                    leadingIcon = { Icon(Icons.Outlined.DriveFileMove, null, tint = tokens.textMuted) },
                    onClick = {
                        menuExpanded = false
                        onMove()
                    },
                )
                DropdownMenuItem(
                    text = { Text("Remover aba", color = tokens.error, fontFamily = tokens.fontFamily) },
                    leadingIcon = { Icon(Icons.Outlined.DeleteOutline, null, tint = tokens.error) },
                    onClick = {
                        menuExpanded = false
                        onRemove()
                    },
                )
            }
        }
    }
}
