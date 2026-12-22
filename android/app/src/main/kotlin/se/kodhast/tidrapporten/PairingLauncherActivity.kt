package se.kodhast.tidrapporten

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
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
 *
 * The timer notice is the shell's own, so the shell asks for leave to post notifications once,
 * before the first launch; without it Android drops the notice without a word.
 */
class PairingLauncherActivity : LauncherActivity() {
    private val handler = Handler(Looper.getMainLooper())
    private var token: String? = null
    private var launched = false
    private var waiting = false

    // Called by onCreate only when the library would launch now; it is told to wait for the
    // notification answer and the token.
    // An activity destroyed while it waits (turned) launches nothing: the new one waits on its own.
    override fun shouldLaunchImmediately(): Boolean {
        if (shouldAskForNotifications()) {
            prefs().edit().putBoolean(ASKED_NOTIFICATIONS, true).apply()
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICATIONS_REQUEST)
        } else {
            waitForToken()
        }
        return false
    }

    // Whatever the answer, the app opens; a no only means there is no timer notice.
    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == NOTIFICATIONS_REQUEST) waitForToken()
    }

    private fun shouldAskForNotifications(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            !prefs().getBoolean(ASKED_NOTIFICATIONS, false)

    private fun waitForToken() {
        if (waiting) return
        waiting = true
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
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun getLaunchingUrl(): Uri {
        // The shell's version goes along at every start, so that Om shows it and the web app
        // says when a newer shell is out (issue 177).
        val url = super.getLaunchingUrl().let { launching ->
            Pairing.version(shellVersion())?.let {
                launching.buildUpon().appendQueryParameter("skal", it).build()
            } ?: launching
        }
        // An address that already has a fragment is a view in the web app; it is left as it is.
        if (url.fragment != null) return url
        val fragment = Pairing.fragment(installId(), token) ?: return url
        return url.buildUpon().encodedFragment(fragment).build()
    }

    private fun shellVersion(): String? = packageManager.getPackageInfo(packageName, 0).versionName

    private fun installId(): String {
        val prefs = prefs()
        return prefs.getString(INSTALL_ID, null)
            ?: UUID.randomUUID().toString().also { prefs.edit().putString(INSTALL_ID, it).apply() }
    }

    private fun prefs() = getSharedPreferences(PREFS, MODE_PRIVATE)

    private companion object {
        const val TOKEN_WAIT_MS = 3000L
        const val PREFS = "pairing"
        const val INSTALL_ID = "installId"
        const val ASKED_NOTIFICATIONS = "askedNotifications"
        const val NOTIFICATIONS_REQUEST = 169
    }
}
