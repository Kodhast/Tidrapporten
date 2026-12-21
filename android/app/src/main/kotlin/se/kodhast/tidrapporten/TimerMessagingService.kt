package se.kodhast.tidrapporten

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Receives the timer's state from the function timerlage (issue 169). A new token reaches the web
 * app at the next start (PairingLauncherActivity); nothing is sent from here.
 */
class TimerMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        TimerNotices.onMessage(this, message.data)
    }
}

/** A pause with an end is over: the running timer's notice, with the whole day chosen. */
class PauseOverReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        TimerNotices.onPauseOver(context)
    }
}
