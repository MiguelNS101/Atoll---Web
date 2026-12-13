package app.atoll.ui.util

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent

object ExternalLinkOpener {
    fun openUrl(
        context: Context,
        url: String,
        toolbarColorArgb: Int,
        isDarkTheme: Boolean,
    ) {
        val parsedUri = runCatching { Uri.parse(url) }.getOrNull()
        val scheme = parsedUri?.scheme?.lowercase()
        if (parsedUri == null || (scheme != "http" && scheme != "https")) {
            Toast.makeText(context, "Link inválido para abrir no navegador.", Toast.LENGTH_SHORT).show()
            return
        }

        val colorParams = CustomTabColorSchemeParams.Builder()
            .setToolbarColor(toolbarColorArgb)
            .build()

        val customTabsIntent = CustomTabsIntent.Builder()
            .setDefaultColorSchemeParams(colorParams)
            .setColorScheme(
                if (isDarkTheme) {
                    CustomTabsIntent.COLOR_SCHEME_DARK
                } else {
                    CustomTabsIntent.COLOR_SCHEME_LIGHT
                },
            )
            .setShowTitle(true)
            .build()

        try {
            customTabsIntent.launchUrl(context, parsedUri)
        } catch (_: ActivityNotFoundException) {
            openWithFallbackIntent(context, parsedUri)
        } catch (_: SecurityException) {
            openWithFallbackIntent(context, parsedUri)
        }
    }

    private fun openWithFallbackIntent(context: Context, uri: Uri) {
        val viewIntent = Intent(Intent.ACTION_VIEW, uri).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        try {
            context.startActivity(viewIntent)
        } catch (_: Exception) {
            Toast.makeText(context, "Nenhum navegador encontrado para abrir o link.", Toast.LENGTH_SHORT).show()
        }
    }
}
