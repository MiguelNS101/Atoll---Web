package app.atoll.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ShareIntentParserTest {
    private val trackingParams = SpecLocator.loadSmartRules().trackingParams

    @Test
    fun prioritizesExplicitSubjectOverResidualTextAndStripsTrackingParams() {
        val parsed = ShareIntentParser.parseSharedLink(
            sharedText = "Confira esse artigo https://developer.android.com/compose?utm_source=x&tab=ui!",
            sharedSubject = "Jetpack Compose Guide",
            trackingParams = trackingParams,
        )

        assertNotNull(parsed)
        assertEquals("Jetpack Compose Guide", parsed!!.title)
        assertFalse(parsed.titleWasInferred)
        assertEquals("https://developer.android.com/compose?tab=ui", parsed.normalized.canonicalUrl)
        assertEquals("android.com", parsed.normalized.domain)
    }

    @Test
    fun fallsBackToResidualTextWhenSubjectIsEmptyOrEqualsUrl() {
        val rawUrl = "https://kotlinlang.org/docs/coroutines-overview.html"
        val parsed = ShareIntentParser.parseSharedLink(
            sharedText = "Guia de Coroutines Kotlin: $rawUrl",
            sharedSubject = rawUrl,
            trackingParams = trackingParams,
        )

        assertNotNull(parsed)
        assertEquals("Guia de Coroutines Kotlin", parsed!!.title)
        assertFalse(parsed.titleWasInferred)
    }

    @Test
    fun infersTitleFromUrlWhenNoSubjectOrResidualTextExists() {
        val parsed = ShareIntentParser.parseSharedLink(
            sharedText = "https://github.com/atoll/android-client?fbclid=123",
            sharedSubject = null,
            trackingParams = trackingParams,
        )

        assertNotNull(parsed)
        assertTrue(parsed!!.titleWasInferred)
        assertEquals("Android client — github.com", parsed.title)
        assertEquals("https://github.com/atoll/android-client", parsed.normalized.canonicalUrl)
    }

    @Test
    fun returnsNullForTextWithoutValidHttpUrl() {
        assertNull(ShareIntentParser.parseSharedLink("Apenas texto sem link", "Assunto", trackingParams))
        assertNull(ShareIntentParser.parseSharedLink("chrome://settings/passwords", null, trackingParams))
        assertNull(ShareIntentParser.parseSharedLink(null, null, trackingParams))
    }
}
