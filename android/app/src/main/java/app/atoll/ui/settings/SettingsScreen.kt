package app.atoll.ui.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.School
import androidx.compose.material.icons.outlined.Upload
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.atoll.ui.theme.LocalAtollTokens
import app.atoll.ui.theme.ThemePackDto
import app.atoll.ui.theme.parseHexColor

@Composable
fun SettingsScreen(
    viewModel: SettingsViewModel,
    themes: List<ThemePackDto>,
    onReopenOnboarding: () -> Unit,
    onFeedback: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = LocalAtollTokens.current
    val context = LocalContext.current
    val state by viewModel.uiState.collectAsStateWithLifecycle()

    // 4 strictly independent Storage Access Framework (SAF) launchers
    val importHtmlLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri != null) {
            viewModel.importNetscapeHtmlFromUri(context.contentResolver, uri, onFeedback)
        }
    }

    val exportHtmlLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.CreateDocument("text/html"),
    ) { uri ->
        if (uri != null) {
            viewModel.exportNetscapeHtmlToUri(context.contentResolver, uri, onFeedback)
        }
    }

    val importJsonLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri != null) {
            viewModel.importBackupJsonFromUri(context.contentResolver, uri, onFeedback)
        }
    }

    val exportJsonLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.CreateDocument("application/json"),
    ) { uri ->
        if (uri != null) {
            viewModel.exportBackupJsonToUri(context.contentResolver, uri, onFeedback)
        }
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(tokens.cardPadding),
        verticalArrangement = Arrangement.spacedBy(tokens.listGap),
    ) {
        // Card 1: Aparência & Temas
        SettingsSectionCard(
            icon = Icons.Outlined.Palette,
            title = "Aparência & Temas",
            subtitle = "Tokens sincronizados de spec/themes/*.json sem cores hardcoded.",
        ) {
            themes.forEach { pack ->
                val isSelected = pack.id == state.selectedThemeId
                val cardTitle = if (pack.chrome.terminalChrome) {
                    "${pack.displayName} (TUI)"
                } else {
                    pack.displayName
                }

                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(tokens.buttonShape)
                        .clickable { viewModel.selectTheme(pack.id) },
                    shape = tokens.buttonShape,
                    color = if (isSelected) tokens.surfaceElevated else tokens.surface,
                    border = BorderStroke(
                        width = tokens.borderWidth,
                        color = if (isSelected) tokens.borderFocus else tokens.border,
                    ),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(
                                    text = cardTitle,
                                    color = tokens.textPrimary,
                                    fontFamily = tokens.fontFamily,
                                    fontWeight = tokens.headingWeight,
                                    fontSize = 13.sp,
                                )
                                if (isSelected) {
                                    Icon(
                                        imageVector = Icons.Outlined.Check,
                                        contentDescription = "Tema ativo",
                                        tint = tokens.primary,
                                        modifier = Modifier.size(15.dp),
                                    )
                                }
                            }
                            Text(
                                text = "${if (pack.mode == "light") "Claro" else "Escuro"} · ${pack.typography.family}",
                                color = tokens.textMuted,
                                fontFamily = tokens.fontFamily,
                                fontSize = 11.sp,
                            )
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            listOf(
                                pack.colors.background,
                                pack.colors.surface,
                                pack.colors.primary,
                                pack.colors.secondary,
                            ).forEach { hex ->
                                Box(
                                    modifier = Modifier
                                        .size(15.dp)
                                        .clip(tokens.chipShape)
                                        .background(parseHexColor(hex))
                                        .border(1.dp, tokens.border, tokens.chipShape),
                                )
                            }
                        }
                    }
                }
            }
        }

        // Card 2: Smart Organizer Offline
        SettingsSectionCard(
            icon = Icons.Outlined.AutoFixHigh,
            title = "Smart Organizer Offline",
            subtitle = "Classifica pastas e gera até 8 tags locais usando spec/smart-rules.json.",
        ) {
            Text(
                text = "Favoritos ativos: ${state.totalBookmarksCount} · Pendentes: ${state.pendingCategorizationCount}",
                color = tokens.textMuted,
                fontFamily = tokens.fontFamily,
                fontSize = 12.sp,
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Button(
                    onClick = { viewModel.runSmartOrganizer(onlyPending = true, onFeedback = onFeedback) },
                    enabled = !state.isBusy && state.totalBookmarksCount > 0,
                    shape = tokens.buttonShape,
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = tokens.primary,
                        contentColor = tokens.onPrimary,
                    ),
                ) {
                    Text(
                        text = tokens.formatLabel("Organizar pendentes"),
                        fontFamily = tokens.fontFamily,
                        fontSize = 11.sp,
                    )
                }

                OutlinedButton(
                    onClick = { viewModel.runSmartOrganizer(onlyPending = false, onFeedback = onFeedback) },
                    enabled = !state.isBusy && state.totalBookmarksCount > 0,
                    shape = tokens.buttonShape,
                    border = BorderStroke(tokens.borderWidth, tokens.border),
                    modifier = Modifier.weight(1f),
                ) {
                    Text(
                        text = tokens.formatLabel("Reanalisar todos"),
                        color = tokens.textPrimary,
                        fontFamily = tokens.fontFamily,
                        fontSize = 11.sp,
                    )
                }
            }
        }

        // Card 3: Backup & Migração (4 independent SAF launchers)
        SettingsSectionCard(
            icon = Icons.Outlined.Download,
            title = "Backup & Migração",
            subtitle = "Compatível com Netscape HTML (Chrome/Firefox/Edge) e Backup JSON v2 / legado v1.",
        ) {
            Text(
                text = tokens.formatLabel("Favoritos HTML (Netscape)"),
                color = tokens.textMuted,
                fontFamily = tokens.fontFamily,
                fontSize = 11.sp,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedButton(
                    onClick = { importHtmlLauncher.launch(arrayOf("text/html", "text/plain", "*/*")) },
                    enabled = !state.isBusy,
                    shape = tokens.buttonShape,
                    border = BorderStroke(tokens.borderWidth, tokens.border),
                    modifier = Modifier.weight(1f),
                ) {
                    Icon(Icons.Outlined.Upload, null, tint = tokens.primary, modifier = Modifier.size(15.dp))
                    Text(
                        text = tokens.formatLabel("Importar HTML"),
                        color = tokens.textPrimary,
                        fontFamily = tokens.fontFamily,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(start = 5.dp),
                    )
                }

                OutlinedButton(
                    onClick = { exportHtmlLauncher.launch("atoll-bookmarks.html") },
                    enabled = !state.isBusy,
                    shape = tokens.buttonShape,
                    border = BorderStroke(tokens.borderWidth, tokens.border),
                    modifier = Modifier.weight(1f),
                ) {
                    Icon(Icons.Outlined.Download, null, tint = tokens.primary, modifier = Modifier.size(15.dp))
                    Text(
                        text = tokens.formatLabel("Exportar HTML"),
                        color = tokens.textPrimary,
                        fontFamily = tokens.fontFamily,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(start = 5.dp),
                    )
                }
            }

            Text(
                text = tokens.formatLabel("Backup Completo JSON (v2 / v1)"),
                color = tokens.textMuted,
                fontFamily = tokens.fontFamily,
                fontSize = 11.sp,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedButton(
                    onClick = { importJsonLauncher.launch(arrayOf("application/json", "text/plain", "*/*")) },
                    enabled = !state.isBusy,
                    shape = tokens.buttonShape,
                    border = BorderStroke(tokens.borderWidth, tokens.border),
                    modifier = Modifier.weight(1f),
                ) {
                    Icon(Icons.Outlined.Upload, null, tint = tokens.primary, modifier = Modifier.size(15.dp))
                    Text(
                        text = tokens.formatLabel("Importar JSON"),
                        color = tokens.textPrimary,
                        fontFamily = tokens.fontFamily,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(start = 5.dp),
                    )
                }

                Button(
                    onClick = { exportJsonLauncher.launch("atoll-backup-v2.json") },
                    enabled = !state.isBusy,
                    shape = tokens.buttonShape,
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = tokens.primary,
                        contentColor = tokens.onPrimary,
                    ),
                ) {
                    Icon(Icons.Outlined.Download, null, modifier = Modifier.size(15.dp))
                    Text(
                        text = tokens.formatLabel("Exportar v2"),
                        fontFamily = tokens.fontFamily,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(start = 5.dp),
                    )
                }
            }

            state.lastStatusSummary?.let { summary ->
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = tokens.buttonShape,
                    color = tokens.surfaceElevated,
                    border = BorderStroke(tokens.borderWidth, tokens.border),
                ) {
                    Text(
                        text = summary,
                        color = tokens.textPrimary,
                        fontFamily = tokens.fontFamily,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(10.dp),
                    )
                }
            }
        }

        // Card 4: Sobre & Guia Rápido
        SettingsSectionCard(
            icon = Icons.Outlined.Info,
            title = "Sobre & Guia Rápido",
            subtitle = "Atoll v0.1.0 · Offline-first · Fila local de sincronização: ${state.outboxCount} alterações.",
        ) {
            OutlinedButton(
                onClick = onReopenOnboarding,
                shape = tokens.buttonShape,
                border = BorderStroke(tokens.borderWidth, tokens.border),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Icon(
                    imageVector = Icons.Outlined.School,
                    contentDescription = null,
                    tint = tokens.primary,
                    modifier = Modifier.size(16.dp),
                )
                Text(
                    text = tokens.formatLabel("Reabrir guia inicial (4 passos)"),
                    color = tokens.textPrimary,
                    fontFamily = tokens.fontFamily,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(start = 6.dp),
                )
            }
        }
    }
}

@Composable
private fun SettingsSectionCard(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    title: String,
    subtitle: String,
    content: @Composable () -> Unit,
) {
    val tokens = LocalAtollTokens.current
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = tokens.cardShape,
        color = tokens.surface,
        border = BorderStroke(tokens.borderWidth, tokens.border),
        shadowElevation = tokens.elevation,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(tokens.cardPadding),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = tokens.primary,
                    modifier = Modifier.size(18.dp),
                )
                Text(
                    text = tokens.formatHeading(title),
                    color = tokens.textPrimary,
                    fontFamily = tokens.fontFamily,
                    fontWeight = tokens.headingWeight,
                    fontSize = 14.sp,
                )
            }
            Text(
                text = subtitle,
                color = tokens.textMuted,
                fontFamily = tokens.fontFamily,
                fontSize = 12.sp,
            )
            content()
        }
    }
}
