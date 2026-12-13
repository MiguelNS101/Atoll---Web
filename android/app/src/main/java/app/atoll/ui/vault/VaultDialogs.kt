package app.atoll.ui.vault

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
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
import app.atoll.core.Bookmark
import app.atoll.core.Island
import app.atoll.ui.theme.LocalAtollTokens

@Composable
fun AddBookmarkDialog(
    onDismiss: () -> Unit,
    onConfirm: (url: String, title: String, folderPath: String, tagsRaw: String, notes: String) -> Unit,
) {
    val tokens = LocalAtollTokens.current
    var url by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var folderPath by remember { mutableStateOf("") }
    var tagsRaw by remember { mutableStateOf("") }
    var notes by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = tokens.surface,
        shape = tokens.cardShape,
        title = {
            Text(
                text = tokens.formatHeading("Novo Favorito"),
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontWeight = tokens.headingWeight,
                fontSize = 16.sp,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                VaultTextField(value = url, onValueChange = { url = it }, label = "URL", placeholder = "https://...")
                VaultTextField(value = title, onValueChange = { title = it }, label = "Título (opcional)")
                VaultTextField(
                    value = folderPath,
                    onValueChange = { folderPath = it },
                    label = "Pasta (vazio = auto)",
                    placeholder = "Ex.: Dev/Kotlin",
                )
                VaultTextField(
                    value = tagsRaw,
                    onValueChange = { tagsRaw = it },
                    label = "Tags (separadas por vírgula)",
                    placeholder = "android, compose",
                )
                VaultTextField(value = notes, onValueChange = { notes = it }, label = "Notas (opcional)", singleLine = false)
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirm(url.trim(), title.trim(), folderPath.trim(), tagsRaw.trim(), notes.trim()) },
                enabled = url.isNotBlank(),
                shape = tokens.buttonShape,
                colors = ButtonDefaults.buttonColors(
                    containerColor = tokens.primary,
                    contentColor = tokens.onPrimary,
                ),
            ) {
                Text(tokens.formatLabel("Salvar"), fontFamily = tokens.fontFamily)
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
fun EditBookmarkDialog(
    bookmark: Bookmark,
    onDismiss: () -> Unit,
    onConfirm: (title: String, folderPath: String, tagsRaw: String, notes: String, isFavorite: Boolean) -> Unit,
) {
    val tokens = LocalAtollTokens.current
    var title by remember(bookmark) { mutableStateOf(bookmark.title) }
    var folderPath by remember(bookmark) { mutableStateOf(bookmark.folderPath) }
    var tagsRaw by remember(bookmark) { mutableStateOf(bookmark.tags.joinToString(", ")) }
    var notes by remember(bookmark) { mutableStateOf(bookmark.notes) }
    var isFavorite by remember(bookmark) { mutableStateOf(bookmark.isFavorite) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = tokens.surface,
        shape = tokens.cardShape,
        title = {
            Text(
                text = tokens.formatHeading("Editar Favorito"),
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontWeight = tokens.headingWeight,
                fontSize = 16.sp,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                VaultTextField(value = title, onValueChange = { title = it }, label = "Título")
                VaultTextField(value = folderPath, onValueChange = { folderPath = it }, label = "Pasta (ex.: Dev/Android)")
                VaultTextField(value = tagsRaw, onValueChange = { tagsRaw = it }, label = "Tags (máx. 8, vírgula)")
                VaultTextField(value = notes, onValueChange = { notes = it }, label = "Notas", singleLine = false)
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.clickable { isFavorite = !isFavorite },
                ) {
                    Checkbox(checked = isFavorite, onCheckedChange = { isFavorite = it })
                    Text(
                        text = "Marcar como favorito",
                        color = tokens.textPrimary,
                        fontFamily = tokens.fontFamily,
                        fontSize = 13.sp,
                    )
                }
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirm(title.trim(), folderPath.trim(), tagsRaw.trim(), notes.trim(), isFavorite) },
                shape = tokens.buttonShape,
                colors = ButtonDefaults.buttonColors(
                    containerColor = tokens.primary,
                    contentColor = tokens.onPrimary,
                ),
            ) {
                Text(tokens.formatLabel("Salvar"), fontFamily = tokens.fontFamily)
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
fun SendBookmarkToIslandDialog(
    bookmark: Bookmark,
    islands: List<Island>,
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
                text = tokens.formatHeading("Enviar para Ilha"),
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontWeight = tokens.headingWeight,
                fontSize = 15.sp,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = bookmark.title,
                    color = tokens.textMuted,
                    fontFamily = tokens.fontFamily,
                    fontSize = 12.sp,
                    maxLines = 2,
                )
                if (islands.isEmpty()) {
                    Text(
                        text = "Nenhuma ilha ativa encontrada. Crie uma ilha na aba Ilhas primeiro.",
                        color = tokens.textMuted,
                        fontFamily = tokens.fontFamily,
                        fontSize = 12.sp,
                    )
                } else {
                    islands.forEach { island ->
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
fun BatchInputDialog(
    title: String,
    label: String,
    placeholder: String,
    confirmLabel: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    val tokens = LocalAtollTokens.current
    var value by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = tokens.surface,
        shape = tokens.cardShape,
        title = {
            Text(
                text = tokens.formatHeading(title),
                color = tokens.textPrimary,
                fontFamily = tokens.fontFamily,
                fontWeight = tokens.headingWeight,
                fontSize = 15.sp,
            )
        },
        text = {
            VaultTextField(
                value = value,
                onValueChange = { value = it },
                label = label,
                placeholder = placeholder,
            )
        },
        confirmButton = {
            Button(
                onClick = { onConfirm(value.trim()) },
                enabled = value.isNotBlank(),
                shape = tokens.buttonShape,
                colors = ButtonDefaults.buttonColors(
                    containerColor = tokens.primary,
                    contentColor = tokens.onPrimary,
                ),
            ) {
                Text(tokens.formatLabel(confirmLabel), fontFamily = tokens.fontFamily)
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
private fun VaultTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    placeholder: String = "",
    singleLine: Boolean = true,
) {
    val tokens = LocalAtollTokens.current
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = singleLine,
        label = { Text(label, fontFamily = tokens.fontFamily) },
        placeholder = if (placeholder.isNotEmpty()) {
            { Text(placeholder, fontFamily = tokens.fontFamily) }
        } else {
            null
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
}
