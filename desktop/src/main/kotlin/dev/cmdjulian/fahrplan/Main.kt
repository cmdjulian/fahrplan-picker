package dev.cmdjulian.fahrplan

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.rememberWindowState
import dev.nucleusframework.application.DecoratedWindow
import dev.nucleusframework.application.nucleusApplication
import dev.nucleusframework.webview.web.WebView
import dev.nucleusframework.webview.web.rememberWebViewNavigator
import dev.nucleusframework.webview.web.rememberWebViewState
import dev.nucleusframework.window.NucleusDecoratedWindowTheme
import dev.nucleusframework.window.TitleBar
import kotlinx.coroutines.delay
import java.io.File
import kotlin.system.exitProcess

/** The same page as in the browser and on the phone, in a window of its own. */
fun main(args: Array<String>) {
    val home = System.getProperty("fahrplan.home")?.let(::File) ?: File(System.getProperty("user.home"), "Library/Application Support/40C3 Talk Picker")
    val server = runCatching { Server(home) }.getOrElse {
        System.err.println("Could not start on port ${Server.PORT}. Is the app already running? ${it.message}")
        exitProcess(1)
    }
    nucleusApplication(args) {
        NucleusDecoratedWindowTheme(isDark = true) {
            DecoratedWindow(onCloseRequest = ::exitApplication, state = rememberWindowState(size = DpSize(1180.dp, 860.dp)), title = "40C3 Talk Picker") {
                Column(Modifier.fillMaxSize().background(Color(0xFF001300))) {
                    TitleBar {}
                    val page = rememberWebViewNavigator()
                    WebView(state = rememberWebViewState(server.address), modifier = Modifier.fillMaxSize(), navigator = page)
                    // Tells the page where the mouse is, see Mouse. The page fills the window down to its lower edge.
                    LaunchedEffect(page) {
                        var last: Pair<Double, Double>? = null
                        while (true) {
                            val at = Mouse.inWindow()
                            if (at != last) page.evaluateJavaScript(if (at == null) "window.hoverAt?.()" else "window.hoverAt?.(${at.first},innerHeight-${at.second})")
                            last = at
                            delay(if (at == null) 300 else 40)
                        }
                    }
                }
            }
        }
    }
    exitProcess(0)
}
