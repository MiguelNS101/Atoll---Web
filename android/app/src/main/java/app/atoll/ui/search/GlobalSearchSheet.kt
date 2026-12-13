package app.atoll.ui.search

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Layers
import androidx.compose.material.icons.outlined.OpenInBrowser
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.atoll.core.Bookmark
import app.atoll.core.Island
import app.atoll.core.IslandTab
import app.atoll.core.VaultQueries
import app.atoll.ui.theme.LocalAtollTokens

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GlobalSearchSheet(
    islands: List<Island>,
    islandTabs: List<IslandTab>,
    bookmarks: List<Bookmark>,
    onDismiss: () -> Unit,
    onSelectIsland: (Island) -> Unit,
    onOpenUrl: (String) -> Unit,
) {
    val tokens = LocalAtollTokens.current
    var query by remember { mutableStateOf("") }

    val result = remember(query, islands, islandTabs, bookmarks) {
        VaultQueries.searchAllEntities(
            query = query,
            islands = islands,
            islandTabs = islandTabs,
            bookmarks = bookmarks,
        )
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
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
                text = tokens.formatHeading("Busca Unificada"),
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontWeight = tokens.headingWeight,
                fontSize = 16.sp,
            )

            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                singleLine = true,
                placeholder = {
                    Text(
                        text = tokens.searchPlaceholder,
                        color = tokens.textMuted,
                        fontFamily = tokens.fontFamily,
                        fontSize = 13.sp,
                    )
                },
                leadingIcon = {
                    Icon(
                        imageVector = Icons.Outlined.Search,
                        contentDescription = null,
                        tint = tokens.primary,
                    )
                },
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        IconButton(onClick = { query = "" }) {
                            Icon(
                                imageVector = Icons.Outlined.Close,
                                contentDescription = "Limpar busca",
                                tint = tokens.textMuted,
                            )
                        }
                    }
                },
                shape = tokens.inputShape,
                modifier = Modifier.fillMaxWidth(),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = tokens.borderFocus,
                    unfocusedBorderColor = tokens.border,
                    focusedTextColor = tokens.textPrimary,
                    unfocusedTextColor = tokens.textPrimary,
                ),
            )

            if (query.isBlank()) {
                Text(
                    text = "Pesquise em Ilhas, Abas das Ilhas e Favoritos (sem acentos e instantâneo).",
                    color = tokens.textMuted,
                    fontFamily = tokens.fontFamily,
                    fontSize = 12.sp,
                )
            } else if (result.totalCount == 0) {
                Text(
                    text = "Nenhum resultado encontrado para \"$query\".",
                    color = tokens.textMuted,
                    fontFamily = tokens.fontFamily,
                    fontSize = 13.sp,
                )
            } else {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 420.dp),
                    contentPadding = PaddingValues(bottom = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (result.islands.isNotEmpty()) {
                        item {
                            SearchSectionHeader("Ilhas (${result.islands.size})")
                        }
                        items(result.islands, key = { "island_${it.id}" }) { island ->
                            Surface(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(tokens.buttonShape)
                                    .clickable {
                                        onDismiss()
                                        onSelectIsland(island)
                                    },
                                shape = tokens.buttonShape,
                                color = tokens.surfaceElevated,
                                border = BorderStroke(tokens.borderWidth, tokens.border),
                            ) {
                                Row(
                                    modifier = Modifier.padding(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(10.dp)
                                            .clip(tokens.chipShape)
                                            .background(tokens.islandColor(island.colorToken)),
                                    )
                                    Icon(
                                        imageVector = Icons.Outlined.Layers,
                                        contentDescription = null,
                                        tint = tokens.primary,
                                        modifier = Modifier.size(16.dp),
                                    )
                                    Text(
                                        text = island.name,
                                        color = tokens.textPrimary,
                                        fontFamily = tokens.fontFamily,
                                        fontWeight = tokens.headingWeight,
                                        fontSize = 13.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }

                    if (result.islandTabs.isNotEmpty()) {
                        item {
                            SearchSectionHeader("Abas em Ilhas (${result.islandTabs.size})")
                        }
                        items(result.islandTabs, key = { "tab_${it.tab.id}" }) { match ->
                            Surface(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(tokens.buttonShape)
                                    .clickable {
                                        onDismiss()
                                        onOpenUrl(match.tab.url)
                                    },
                                shape = tokens.buttonShape,
                                color = tokens.surfaceElevated,
                                border = BorderStroke(tokens.borderWidth, tokens.border),
                            ) {
                                Row(
                                    modifier = Modifier.padding(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(10.dp)
                                            .clip(tokens.chipShape)
                                            .background(tokens.islandColor(match.islandColorToken)),
                                    )
                                    Column(
                                        modifier = Modifier.weight(1f),
                                        verticalArrangement = Arrangement.spacedBy(2.dp),
                                    ) {
                                        Text(
                                            text = match.tab.title,
                                            color = tokens.textPrimary,
                                            fontFamily = tokens.fontFamily,
                                            fontSize = 13.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Text(
                                            text = "${match.islandName} · ${match.tab.domain}",
                                            color = tokens.textMuted,
                                            fontFamily = tokens.fontFamily,
                                            fontSize = 11.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    Icon(
                                        imageVector = Icons.Outlined.OpenInBrowser,
                                        contentDescription = null,
                                        tint = tokens.primary,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            }
                        }
                    }

                    if (result.bookmarks.isNotEmpty()) {
                        item {
                            SearchSectionHeader("Favoritos (${result.bookmarks.size})")
                        }
                        items(result.bookmarks, key = { "bm_${it.id}" }) { bookmark ->
                            Surface(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(tokens.buttonShape)
                                    .clickable {
                                        onDismiss()
                                        onOpenUrl(bookmark.url)
                                    },
                                shape = tokens.buttonShape,
                                color = tokens.surfaceElevated,
                                border = BorderStroke(tokens.borderWidth, tokens.border),
                            ) {
                                Row(
                                    modifier = Modifier.padding(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.BookmarkBorder,
                                        contentDescription = null,
                                        tint = tokens.primary,
                                        modifier = Modifier.size(16.dp),
                                    )
                                    Column(
                                        modifier = Modifier.weight(1f),
                                        verticalArrangement = Arrangement.spacedBy(2.dp),
                                    ) {
                                        Text(
                                            text = bookmark.title,
                                            color = tokens.textPrimary,
                                            fontFamily = tokens.fontFamily,
                                            fontSize = 13.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Text(
                                            text = "${bookmark.folderPath} · ${bookmark.domain}",
                                            color = tokens.textMuted,
                                            fontFamily = tokens.fontFamily,
                                            fontSize = 11.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    Icon(
                                        imageVector = Icons.Outlined.OpenInBrowser,
                                        contentDescription = null,
                                        tint = tokens.primary,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchSectionHeader(label: String) {
    val tokens = LocalAtollTokens.current
    Text(
        text = tokens.formatLabel(label),
        color = tokens.textMuted,
        fontFamily = tokens.fontFamily,
        fontWeight = tokens.headingWeight,
        fontSize = 11.sp,
        modifier = Modifier.padding(top = 4.dp),
    )
}
