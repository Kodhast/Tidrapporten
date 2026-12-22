package se.kodhast.tidrapporten

/**
 * The fragment that pairs the shell with the signed-in account (issue 169): the web app reads
 * `#android=<install id>.<token>`, saves the device and takes the fragment out of the address. A
 * fragment never reaches a server, so the token stays out of Pages' logs. The web app accepts the
 * same characters (src/firebase/android.ts); anything else gives no fragment rather than a broken one.
 */
object Pairing {
    private val INSTALL_ID = Regex("[A-Za-z0-9-]{1,64}")
    private val TOKEN = Regex("[A-Za-z0-9_:-]{1,4096}")

    private val VERSION = Regex("\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}")

    /**
     * The shell's version as the address's `skal` (issue 177), which the web app takes out of the
     * address and keeps; null for a malformed one, which is then left out.
     */
    fun version(versionName: String?): String? = versionName?.takeIf { VERSION.matches(it) }

    fun fragment(installId: String, token: String?): String? =
        if (token != null && INSTALL_ID.matches(installId) && TOKEN.matches(token)) {
            "android=$installId.$token"
        } else {
            null
        }
}
