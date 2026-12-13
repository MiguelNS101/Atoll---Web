package app.atoll.ui.vault

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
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
import app.atoll.core.FacetCount
import app.atoll.core.FolderTreeNode
import app.atoll.ui.theme.LocalAtollTokens

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun VaultFacetsSheet(
    folderTree: List<FolderTreeNode>,
    domainFacets: List<FacetCount>,
    tagFacets: List<FacetCount>,
    selectedFolderPath: String?,
    selectedDomain: String?,
    selectedTag: String?,
    onSelectFolder: (String?) -> Unit,
    onSelectDomain: (String?) -> Unit,
    onSelectTag: (String?) -> Unit,
    onDismiss: () -> Unit,
) {
    val tokens = LocalAtollTokens.current
    var expandedPaths by remember { mutableStateOf<Set<String>>(emptySet()) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = tokens.surface,
        contentColor = tokens.textPrimary,
        shape = tokens.cardShape,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 520.dp)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = tokens.cardPadding)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text(
                text = tokens.formatHeading("Pastas, Domínios & Tags"),
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontWeight = tokens.headingWeight,
                fontSize = 16.sp,
            )

            // Hierarchical Folder Tree
            Text(
                text = tokens.formatLabel("Pastas"),
                color = tokens.textMuted,
                fontFamily = tokens.fontFamily,
                fontSize = 11.sp,
            )

            if (folderTree.isEmpty()) {
                Text(
                    text = "Nenhuma pasta disponível.",
                    color = tokens.textMuted,
                    fontFamily = tokens.fontFamily,
                    fontSize = 12.sp,
                )
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    folderTree.forEach { node ->
                        FolderTreeBranch(
                            node = node,
                            depth = 0,
                            selectedFolderPath = selectedFolderPath,
                            expandedPaths = expandedPaths,
                            onToggleExpand = { path ->
                                expandedPaths = if (path in expandedPaths) {
                                    expandedPaths - path
                                } else {
                                    expandedPaths + path
                                }
                            },
                            onSelectFolder = { path ->
                                onSelectFolder(path)
                                onDismiss()
                            },
                        )
                    }
                }
            }

            // Domains
            if (domainFacets.isNotEmpty()) {
                Text(
                    text = tokens.formatLabel("Domínios (${domainFacets.size})"),
                    color = tokens.textMuted,
                    fontFamily = tokens.fontFamily,
                    fontSize = 11.sp,
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    domainFacets.take(24).forEach { facet ->
                        val active = selectedDomain.equals(facet.key, ignoreCase = true)
                        FacetChip(
                            label = "${facet.key} (${facet.count})",
                            selected = active,
                            onClick = {
                                onSelectDomain(facet.key)
                                onDismiss()
                            },
                        )
                    }
                }
            }

            // Tags
            if (tagFacets.isNotEmpty()) {
                Text(
                    text = tokens.formatLabel("Tags (${tagFacets.size})"),
                    color = tokens.textMuted,
                    fontFamily = tokens.fontFamily,
                    fontSize = 11.sp,
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    tagFacets.take(30).forEach { facet ->
                        val active = selectedTag == facet.key
                        FacetChip(
                            label = "#${facet.key} (${facet.count})",
                            selected = active,
                            onClick = {
                                onSelectTag(facet.key)
                                onDismiss()
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun FolderTreeBranch(
    node: FolderTreeNode,
    depth: Int,
    selectedFolderPath: String?,
    expandedPaths: Set<String>,
    onToggleExpand: (String) -> Unit,
    onSelectFolder: (String) -> Unit,
) {
    val tokens = LocalAtollTokens.current
    val isSelected = selectedFolderPath == node.fullPath
    val hasChildren = node.children.isNotEmpty()
    val isExpanded = node.fullPath in expandedPaths

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = (depth * 14).dp)
            .clip(tokens.buttonShape)
            .clickable { onSelectFolder(node.fullPath) },
        shape = tokens.buttonShape,
        color = if (isSelected) tokens.surfaceElevated else tokens.surface,
        border = BorderStroke(
            width = tokens.borderWidth,
            color = if (isSelected) tokens.borderFocus else tokens.border.copy(alpha = 0.6f),
        ),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                imageVector = Icons.Outlined.Folder,
                contentDescription = null,
                tint = if (isSelected) tokens.primary else tokens.textMuted,
                modifier = Modifier.size(16.dp),
            )
            Text(
                text = node.name,
                color = if (isSelected) tokens.primary else tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontSize = 13.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Text(
                text = "${node.totalCount}",
                color = tokens.textMuted,
                fontFamily = tokens.fontFamily,
                fontSize = 11.sp,
            )
            if (hasChildren) {
                IconButton(
                    onClick = { onToggleExpand(node.fullPath) },
                    modifier = Modifier.size(24.dp),
                ) {
                    Icon(
                        imageVector = if (isExpanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                        contentDescription = if (isExpanded) "Recolher" else "Expandir",
                        tint = tokens.textMuted,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
        }
    }

    if (hasChildren && isExpanded) {
        node.children.forEach { child ->
            FolderTreeBranch(
                node = child,
                depth = depth + 1,
                selectedFolderPath = selectedFolderPath,
                expandedPaths = expandedPaths,
                onToggleExpand = onToggleExpand,
                onSelectFolder = onSelectFolder,
            )
        }
    }
}

@Composable
private fun FacetChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val tokens = LocalAtollTokens.current
    Surface(
        modifier = Modifier
            .clip(tokens.chipShape)
            .clickable { onClick() },
        shape = tokens.chipShape,
        color = if (selected) tokens.primary else tokens.surfaceElevated,
        border = BorderStroke(
            width = tokens.borderWidth,
            color = if (selected) tokens.primary else tokens.border,
        ),
    ) {
        Text(
            text = label,
            color = if (selected) tokens.onPrimary else tokens.textPrimary,
            fontFamily = tokens.fontFamily,
            fontSize = 11.sp,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
        )
    }
}
