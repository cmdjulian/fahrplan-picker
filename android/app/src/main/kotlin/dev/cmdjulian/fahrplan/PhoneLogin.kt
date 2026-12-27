package dev.cmdjulian.fahrplan

import android.app.Activity
import android.content.Context
import android.content.Intent
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.ClearTokenRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope
import com.google.android.gms.tasks.Tasks
import java.util.concurrent.TimeUnit

/** Signs in with an account that is already on the phone. Google Play services keep the sign-in, the app stores no secret. */
class PhoneLogin(private val context: Context, private val settings: Settings) : GoogleLogin {
    private val client get() = Identity.getAuthorizationClient(context)

    override val signedIn get() = settings["google"] != null

    override fun token(rejected: String?): String {
        if (!signedIn) throw Drive.Problem("Please sign in with Google.")
        val result = try {
            if (rejected != null) Tasks.await(client.clearToken(ClearTokenRequest.builder().setToken(rejected).build()), 15, TimeUnit.SECONDS)
            Tasks.await(client.authorize(request().build()), 30, TimeUnit.SECONDS)
        } catch (_: Exception) {
            throw Drive.Problem("No connection to Google.")
        }
        result.accessToken?.takeIf { !result.hasResolution() }?.let { return it }
        settings.set("google" to null, "error" to "Your Google sign-in has ended. Please sign in again.")
        Drive.onAccount()
        throw Drive.Problem("Please sign in with Google again.")
    }

    fun start(activity: Activity, done: (String?) -> Unit) {
        client.authorize(request().setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT).build())
            .addOnSuccessListener(activity) { result ->
                val ask = result.pendingIntent
                if (ask == null) done(accept(result)) else activity.startIntentSenderForResult(ask.intentSender, REQUEST, null, 0, 0, 0)
            }
            .addOnFailureListener(activity) { done(explain(it)) }
    }

    /** Returns what went wrong, or null. */
    fun finish(data: Intent?): String? = try {
        accept(client.getAuthorizationResultFromIntent(data!!))
    } catch (e: Exception) {
        explain(e)
    }

    fun signOut() = settings.set("google" to null)

    private fun accept(result: AuthorizationResult): String? {
        if (result.accessToken == null || Drive.SCOPE !in result.grantedScopes) return "Google Drive was not allowed. Please sign in again and tick the box."
        settings.set("google" to "yes")
        return null
    }

    private fun explain(e: Exception) = when ((e as? ApiException)?.statusCode) {
        CommonStatusCodes.CANCELED -> "The sign-in was cancelled."
        CommonStatusCodes.NETWORK_ERROR -> "No connection to Google."
        null -> "The sign-in was cancelled."
        else -> "Google did not allow the sign-in (${e.statusCode})."
    }

    private fun request() = AuthorizationRequest.builder().setRequestedScopes(listOf(Scope(Drive.SCOPE)))

    companion object {
        const val REQUEST = 3
    }
}
