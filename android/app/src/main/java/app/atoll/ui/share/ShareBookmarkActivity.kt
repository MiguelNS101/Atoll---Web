package app.atoll.ui.share

import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import app.atoll.AppContainer
import app.atoll.core.ShareIntentParser
import app.atoll.data.repository.SaveBookmarkInput
import app.atoll.data.repository.SaveBookmarkStatus
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Invisible Direct Share target: extracts shared URL, normalizes, deduplicates/categorizes
 * via SaveBookmarkUseCase, displays a concise Toast, and finishes immediately.
 */
class ShareBookmarkActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val incomingIntent = intent
        if (incomingIntent?.action != Intent.ACTION_SEND || incomingIntent.type != "text/plain") {
            finish()
            return
        }

        val sharedText = incomingIntent.getStringExtra(Intent.EXTRA_TEXT)
        val sharedSubject = incomingIntent.getStringExtra(Intent.EXTRA_SUBJECT)
        val container = AppContainer.getInstance(applicationContext)

        lifecycleScope.launch {
            val message = withContext(Dispatchers.IO) {
                val parsed = ShareIntentParser.parseSharedLink(
                    sharedText = sharedText,
                    sharedSubject = sharedSubject,
                    trackingParams = container.smartRules.trackingParams,
                )
                if (parsed == null) {
                    "Nenhum link web válido encontrado."
                } else {
                    runCatching {
                        val result = container.saveBookmarkUseCase(
                            SaveBookmarkInput(
                                rawUrl = parsed.rawUrl,
                                title = if (parsed.titleWasInferred) null else parsed.title,
                            ),
                        )
                        when (result.status) {
                            SaveBookmarkStatus.CREATED ->
                                "Salvo no Atoll · ${result.bookmark.folderPath}"
                            SaveBookmarkStatus.MERGED ->
                                "Atualizado no Atoll · ${result.bookmark.folderPath}"
                        }
                    }.getOrElse {
                        "Não foi possível salvar o link."
                    }
                }
            }

            Toast.makeText(applicationContext, message, Toast.LENGTH_SHORT).show()
            finish()
        }
    }
}
