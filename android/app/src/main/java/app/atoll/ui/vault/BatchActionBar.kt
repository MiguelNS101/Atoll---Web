package app.atoll.ui.vault

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.Label
import androidx.compose.material.icons.outlined.SelectAll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.atoll.ui.theme.LocalAtollTokens

@Composable
fun BatchActionBar(
    selectedCount: Int,
    onSelectAll: () -> Unit,
    onMoveFolder: () -> Unit,
    onAddTags: () -> Unit,
    onDelete: () -> Unit,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = LocalAtollTokens.current

    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = tokens.cardShape,
        color = tokens.surfaceElevated,
        border = BorderStroke(tokens.borderWidth, tokens.borderFocus),
        shadowElevation = tokens.elevation,
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                IconButton(onClick = onClear, modifier = Modifier.size(32.dp)) {
                    Icon(
                        imageVector = Icons.Outlined.Close,
                        contentDescription = "Cancelar seleção",
                        tint = tokens.textMuted,
                        modifier = Modifier.size(18.dp),
                    )
                }
                Text(
                    text = tokens.formatLabel("$selectedCount selecionados"),
                    color = tokens.textPrimary,
                    fontFamily = tokens.fontFamily,
                    fontWeight = tokens.headingWeight,
                    fontSize = 12.sp,
                )
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                IconButton(onClick = onSelectAll, modifier = Modifier.size(34.dp)) {
                    Icon(
                        imageVector = Icons.Outlined.SelectAll,
                        contentDescription = "Selecionar todos",
                        tint = tokens.textPrimary,
                        modifier = Modifier.size(18.dp),
                    )
                }
                IconButton(onClick = onMoveFolder, modifier = Modifier.size(34.dp)) {
                    Icon(
                        imageVector = Icons.Outlined.DriveFileMove,
                        contentDescription = "Mover para pasta",
                        tint = tokens.primary,
                        modifier = Modifier.size(18.dp),
                    )
                }
                IconButton(onClick = onAddTags, modifier = Modifier.size(34.dp)) {
                    Icon(
                        imageVector = Icons.Outlined.Label,
                        contentDescription = "Adicionar tags",
                        tint = tokens.primary,
                        modifier = Modifier.size(18.dp),
                    )
                }
                IconButton(onClick = onDelete, modifier = Modifier.size(34.dp)) {
                    Icon(
                        imageVector = Icons.Outlined.DeleteOutline,
                        contentDescription = "Excluir selecionados",
                        tint = tokens.error,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }
    }
}
