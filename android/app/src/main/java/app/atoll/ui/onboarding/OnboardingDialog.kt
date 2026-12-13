package app.atoll.ui.onboarding

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Layers
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.atoll.ui.theme.LocalAtollTokens
import app.atoll.ui.theme.ThemePackDto
import app.atoll.ui.theme.parseHexColor

private data class OnboardingStepInfo(
    val icon: ImageVector,
    val title: String,
    val description: String,
)

private val ONBOARDING_STEPS = listOf(
    OnboardingStepInfo(
        icon = Icons.Outlined.Layers,
        title = "Bem-vindo ao Atoll",
        description = "Um gerenciador 100% offline-first de Ilhas de Abas e Favoritos. Sua base começa completamente limpa, sob seu controle total.",
    ),
    OnboardingStepInfo(
        icon = Icons.Outlined.Share,
        title = "Compartilhe de qualquer app",
        description = "Use \"Atoll · Salvar Favorito\" para salvar links instantaneamente no cofre ou \"Atoll · Enviar para Ilha\" para encaixá-los na sessão certa.",
    ),
    OnboardingStepInfo(
        icon = Icons.Outlined.AutoFixHigh,
        title = "Organização & Portabilidade",
        description = "Classifique tudo offline com o Smart Organizer e importe ou exporte em Netscape HTML e Backup JSON v2 a qualquer momento.",
    ),
    OnboardingStepInfo(
        icon = Icons.Outlined.Palette,
        title = "Escolha seu tema",
        description = "Os temas do Atoll alteram cores, tipografia, bordas e geometria instantaneamente. Você pode trocar quando quiser em Ajustes.",
    ),
)

@Composable
fun OnboardingDialog(
    themes: List<ThemePackDto>,
    selectedThemeId: String,
    onSelectTheme: (String) -> Unit,
    onComplete: () -> Unit,
) {
    val tokens = LocalAtollTokens.current
    var stepIndex by remember { mutableIntStateOf(0) }
    val step = ONBOARDING_STEPS[stepIndex]
    val isLastStep = stepIndex == ONBOARDING_STEPS.lastIndex

    AlertDialog(
        onDismissRequest = onComplete,
        containerColor = tokens.surface,
        shape = tokens.cardShape,
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(36.dp)
                            .clip(tokens.buttonShape)
                            .background(tokens.surfaceElevated),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = step.icon,
                            contentDescription = null,
                            tint = tokens.primary,
                            modifier = Modifier.size(20.dp),
                        )
                    }
                    Column {
                        Text(
                            text = tokens.formatLabel("Passo ${stepIndex + 1} de ${ONBOARDING_STEPS.size}"),
                            color = tokens.primary,
                            fontFamily = tokens.fontFamily,
                            fontSize = 11.sp,
                        )
                        Text(
                            text = tokens.formatHeading(step.title),
                            color = tokens.textPrimary,
                            fontFamily = tokens.fontFamily,
                            fontWeight = tokens.headingWeight,
                            fontSize = 16.sp,
                        )
                    }
                }
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = step.description,
                    color = tokens.textMuted,
                    fontFamily = tokens.fontFamily,
                    fontSize = tokens.baseFontSize,
                )

                if (isLastStep) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        themes.forEach { pack ->
                            val selected = pack.id == selectedThemeId
                            Surface(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(tokens.buttonShape)
                                    .clickable { onSelectTheme(pack.id) },
                                shape = tokens.buttonShape,
                                color = if (selected) tokens.surfaceElevated else tokens.surface,
                                border = BorderStroke(
                                    width = tokens.borderWidth,
                                    color = if (selected) tokens.borderFocus else tokens.border,
                                ),
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 10.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Text(
                                            text = pack.displayName,
                                            color = tokens.textPrimary,
                                            fontFamily = tokens.fontFamily,
                                            fontWeight = tokens.headingWeight,
                                            fontSize = 13.sp,
                                        )
                                        if (selected) {
                                            Icon(
                                                imageVector = Icons.Outlined.Check,
                                                contentDescription = null,
                                                tint = tokens.primary,
                                                modifier = Modifier.size(14.dp),
                                            )
                                        }
                                    }
                                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        listOf(pack.colors.background, pack.colors.primary).forEach { hex ->
                                            Box(
                                                modifier = Modifier
                                                    .size(14.dp)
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
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    if (isLastStep) {
                        onComplete()
                    } else {
                        stepIndex += 1
                    }
                },
                shape = tokens.buttonShape,
                colors = ButtonDefaults.buttonColors(
                    containerColor = tokens.primary,
                    contentColor = tokens.onPrimary,
                ),
            ) {
                Text(
                    text = tokens.formatLabel(if (isLastStep) "Começar" else "Próximo"),
                    fontFamily = tokens.fontFamily,
                )
            }
        },
        dismissButton = {
            if (stepIndex > 0) {
                TextButton(onClick = { stepIndex -= 1 }) {
                    Text(tokens.formatLabel("Voltar"), color = tokens.textMuted, fontFamily = tokens.fontFamily)
                }
            } else {
                TextButton(onClick = onComplete) {
                    Text(tokens.formatLabel("Pular"), color = tokens.textMuted, fontFamily = tokens.fontFamily)
                }
            }
        },
    )
}
