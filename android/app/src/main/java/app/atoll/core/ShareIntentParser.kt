package app.atoll.core

data class ParsedShareLink(
    val rawUrl: String,
    val normalized: NormalizedUrl,
    val title: String,
    val titleWasInferred: Boolean,
)

/**
 * Pure Kotlin Share Intent parser (ZERO android.* imports), reusing UrlNormalizer from M3.1.
 */
object ShareIntentParser {
    fun parseSharedLink(
        sharedText: String?,
        sharedSubject: String?,
        trackingParams: List<String>,
    ): ParsedShareLink? {
        val extracted = UrlNormalizer.extractUrlFromText(sharedText.orEmpty())
        val rawUrl = extracted.url ?: return null

        val normalized = try {
            UrlNormalizer.normalizeUrl(rawUrl, trackingParams)
        } catch (_: Exception) {
            return null
        }

        val cleanSubject = sharedSubject?.trim().orEmpty()
        val subjectIsDifferentFromUrl = cleanSubject.isNotEmpty() &&
            !cleanSubject.equals(rawUrl, ignoreCase = true) &&
            !cleanSubject.equals(normalized.url, ignoreCase = true) &&
            !cleanSubject.equals(normalized.canonicalUrl, ignoreCase = true)

        return when {
            subjectIsDifferentFromUrl -> ParsedShareLink(
                rawUrl = rawUrl,
                normalized = normalized,
                title = cleanSubject,
                titleWasInferred = false,
            )

            extracted.residualText.isNotEmpty() -> ParsedShareLink(
                rawUrl = rawUrl,
                normalized = normalized,
                title = extracted.residualText,
                titleWasInferred = false,
            )

            else -> ParsedShareLink(
                rawUrl = rawUrl,
                normalized = normalized,
                title = UrlNormalizer.inferTitleFromUrl(normalized),
                titleWasInferred = true,
            )
        }
    }
}
