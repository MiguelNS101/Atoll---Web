package app.atoll.ui.islands

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.atoll.core.ColorToken
import app.atoll.core.Island
import app.atoll.core.IslandTab
import app.atoll.ui.theme.LocalAtollTokens

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun IslandEditorDialog(
    initialIsland: Island?,
    onDismiss: () -> Unit,
    onConfirm: (name: String, colorToken: ColorToken) -> Unit,
) {
    val tokens = LocalAtollTokens.current
    var name by remember(initialIsland) { mutableStateOf(initialIsland?.name.orEmpty()) }
    var selectedColor by remember(initialIsland) { mutableStateOf(initialIsland?.colorToken ?: ColorToken.BLUE) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = tokens.surface,
        shape = tokens.cardShape,
        title = {
            Text(
                text = tokens.formatHeading(if (initialIsland == null) "Nova Ilha" else "Editar Ilha"),
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontWeight = tokens.headingWeight,
                fontSize = 16.sp,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    singleLine = true,
                    label = { Text("Nome da ilha", fontFamily = tokens.fontFamily) },
                    placeholder = { Text("Ex.: Pesquisa Android", fontFamily = tokens.fontFamily) },
                    shape = tokens.inputShape,
                    modifier = Modifier.fillMaxWidth(),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = tokens.borderFocus,
                        unfocusedBorderColor = tokens.border,
                        focusedTextColor = tokens.textPrimary,
                        unfocusedTextColor = tokens.textPrimary,
                        focusedLabelColor = tokens.primary,
                        unfocusedLabelColor = tokens.textMuted,
                    ),
                )

                Text(
                    text = tokens.formatLabel("Cor da ilha"),
                    color = tokens.textMuted,
                    fontFamily = tokens.fontFamily,
                    fontSize = 12.sp,
                )

                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    ColorToken.entries.forEach { colorToken ->
                        val isSelected = selectedColor == colorToken
                        val swatchColor = tokens.islandColor(colorToken)
                        Box(
                            modifier = Modifier
                                .size(32.dp)
                                .clip(tokens.chipShape)
                                .background(swatchColor)
                                .border(
                                    width = if (isSelected) 2.5.dp else tokens.borderWidth,
                                    color = if (isSelected) tokens.textPrimary else tokens.border,
                                    shape = tokens.chipShape,
                                )
                                .clickable { selectedColor = colorToken },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (isSelected) {
                                Icon(
                                    imageVector = Icons.Outlined.Check,
                                    contentDescription = colorToken.wireValue,
                                    tint = tokens.onPrimary,
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirm(name.trim(), selectedColor) },
                enabled = name.isNotBlank(),
                shape = tokens.buttonShape,
                colors = ButtonDefaults.buttonColors(
                    containerColor = tokens.primary,
                    contentColor = tokens.onPrimary,
                ),
            ) {
                Text(
                    text = tokens.formatLabel(if (initialIsland == null) "Criar" else "Salvar"),
                    fontFamily = tokens.fontFamily,
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(tokens.formatLabel("Cancelar"), color = tokens.textMuted, fontFamily = tokens.fontFamily)
            }
        },
    )
}

@Composable
fun AddTabToIslandDialog(
    islandName: String,
    onDismiss: () -> Unit,
    onConfirm: (url: String, title: String) -> Unit,
) {
    val tokens = LocalAtollTokens.current
    var rawUrl by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = tokens.surface,
        shape = tokens.cardShape,
        title = {
            Text(
                text = tokens.formatHeading("Adicionar aba em $islandName"),
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontWeight = tokens.headingWeight,
                fontSize = 15.sp,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = rawUrl,
                    onValueChange = { rawUrl = it },
                    singleLine = true,
                    label = { Text("URL", fontFamily = tokens.fontFamily) },
                    placeholder = { Text("https://developer.android.com", fontFamily = tokens.fontFamily) },
                    shape = tokens.inputShape,
                    modifier = Modifier.fillMaxWidth(),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = tokens.borderFocus,
                        unfocusedBorderColor = tokens.border,
                        focusedTextColor = tokens.textPrimary,
                        unfocusedTextColor = tokens.textPrimary,
                    ),
                )
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    singleLine = true,
                    label = { Text("Título (opcional)", fontFamily = tokens.fontFamily) },
                    shape = tokens.inputShape,
                    modifier = Modifier.fillMaxWidth(),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = tokens.borderFocus,
                        unfocusedBorderColor = tokens.border,
                        focusedTextColor = tokens.textPrimary,
                        unfocusedTextColor = tokens.textPrimary,
                    ),
                )
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirm(rawUrl.trim(), title.trim()) },
                enabled = rawUrl.isNotBlank(),
                shape = tokens.buttonShape,
                colors = ButtonDefaults.buttonColors(
                    containerColor = tokens.primary,
                    contentColor = tokens.onPrimary,
                ),
            ) {
                Text(tokens.formatLabel("Adicionar"), fontFamily = tokens.fontFamily)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(tokens.formatLabel("Cancelar"), color = tokens.textMuted, fontFamily = tokens.fontFamily)
            }
        },
    )
}

@Composable
fun MoveTabToIslandDialog(
    tab: IslandTab,
    candidateIslands: List<Island>,
    onDismiss: () -> Unit,
    onSelectIsland: (Island) -> Unit,
) {
    val tokens = LocalAtollTokens.current

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = tokens.surface,
        shape = tokens.cardShape,
        title = {
            Text(
                text = tokens.formatHeading("Mover aba para outra ilha"),
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontWeight = tokens.headingWeight,
                fontSize = 15.sp,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = tab.title,
                    color = tokens.textMuted,
                    fontFamily = tokens.fontFamily,
                    fontSize = 12.sp,
                    maxLines = 2,
                )
                if (candidateIslands.isEmpty()) {
                    Text(
                        text = "Crie outra ilha antes de mover esta aba.",
                        color = tokens.textMuted,
                        fontFamily = tokens.fontFamily,
                        fontSize = 12.sp,
                    )
                } else {
                    candidateIslands.forEach { island ->
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(tokens.buttonShape)
                                .clickable { onSelectIsland(island) },
                            shape = tokens.buttonShape,
                            color = tokens.surfaceElevated,
                            border = BorderStroke(tokens.borderWidth, tokens.border),
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(10.dp)
                                        .clip(tokens.chipShape)
                                        .background(tokens.islandColor(island.colorToken)),
                                )
                                Text(
                                    text = island.name,
                                    color = tokens.textPrimary,
                                    fontFamily = tokens.fontFamily,
                                    fontSize = 13.sp,
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(tokens.formatLabel("Fechar"), color = tokens.textMuted, fontFamily = tokens.fontFamily)
            }
        },
    )
}

@Composable
fun PromoteIslandDialog(
    island: Island,
    tabCount: Int,
    onDismiss: () -> Unit,
    onConfirm: (targetFolder: String) -> Unit,
) {
    val tokens = LocalAtollTokens.current
    var targetFolder by remember(island) { mutableStateOf(island.name) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = tokens.surface,
        shape = tokens.cardShape,
        title = {
            Text(
                text = tokens.formatHeading("Promover Ilha para Favoritos"),
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontWeight = tokens.headingWeight,
                fontSize = 15.sp,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "As $tabCount abas desta ilha serão salvas na Biblioteca com deduplicação automática.",
                    color = tokens.textMuted,
                    fontFamily = tokens.fontFamily,
                    fontSize = 12.sp,
                )
                OutlinedTextField(
                    value = targetFolder,
                    onValueChange = { targetFolder = it },
                    singleLine = true,
                    label = { Text("Pasta de destino", fontFamily = tokens.fontFamily) },
                    shape = tokens.inputShape,
                    modifier = Modifier.fillMaxWidth(),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = tokens.borderFocus,
                        unfocusedBorderColor = tokens.border,
                        focusedTextColor = tokens.textPrimary,
                        unfocusedTextColor = tokens.textPrimary,
                    ),
                )
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirm(targetFolder.trim()) },
                shape = tokens.buttonShape,
                colors = ButtonDefaults.buttonColors(
                    containerColor = tokens.primary,
                    contentColor = tokens.onPrimary,
                ),
            ) {
                Text(tokens.formatLabel("Promover"), fontFamily = tokens.fontFamily)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(tokens.formatLabel("Cancelar"), color = tokens.textMuted, fontFamily = tokens.fontFamily)
            }
        },
    )
}
