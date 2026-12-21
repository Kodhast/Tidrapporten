package se.kodhast.tidrapporten

import android.net.Uri
import android.os.Handler
import android.os.Looper
import com.google.androidbrowserhelper.trusted.LauncherActivity
import com.google.firebase.messaging.FirebaseMessaging
import java.util.UUID

/**
 * The Trusted Web Activity's launcher (decision 0023) that first asks Cloud Messaging for this
 * installation's token and hands it to the web app in the address's fragment (issue 169). The token
 * goes along at every start, so a new token or an emptied account is paired again. Without an
 * answer within [TOKEN_WAIT_MS] (no network on a first start) the app opens without it.
 */
class PairingLauncherActivity : LauncherActivity() {
    private val handler = Handler(Looper.getMainLooper())
    private var token: String? = null
    private var launched = false

    // Called by onCreate only when the library would launch now; it is told to wait for the token.
    // An activity destroyed while it waits (turned) launches nothing: the new one waits on its own.
    override fun shouldLaunchImmediately(): Boolean {
        val launchOnce = Runnable {
            if (!launched && !isFinishing && !isDestroyed) {
                launched = true
                launchTwa()
            }
        }
        handler.postDelayed(launchOnce, TOKEN_WAIT_MS)
        FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
            if (task.isSuccessful) token = task.result
            handler.removeCallbacks(launchOnce)
            launchOnce.run()
        }
        return false
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun getLaunchingUrl(): Uri {
        val url = super.getLaunchingUrl()
        // An address that already has a fragment is a view in the web app; it is left as it is.
        if (url.fragment != null) return url
        val fragment = Pairing.fragment(installId(), token) ?: return url
        return url.buildUpon().encodedFragment(fragment).build()
    }

    private fun installId(): String {
        val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        return prefs.getString(INSTALL_ID, null)
            ?: UUID.randomUUID().toString().also { prefs.edit().putString(INSTALL_ID, it).apply() }
    }

    private companion object {
        const val TOKEN_WAIT_MS = 3000L
        const val PREFS = "pairing"
        const val INSTALL_ID = "installId"
    }
}
