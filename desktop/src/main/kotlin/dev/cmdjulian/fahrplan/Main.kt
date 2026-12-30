package dev.cmdjulian.fahrplan

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.rememberWindowState
import dev.nucleusframework.application.DecoratedWindow
import dev.nucleusframework.application.nucleusApplication
import dev.nucleusframework.core.runtime.DeepLinkHandler
import dev.nucleusframework.webview.web.WebViewFactoryParam
import dev.nucleusframework.webview.web.defaultWebViewFactory
import dev.nucleusframework.webview.web.rememberWebViewState
import dev.nucleusframework.window.NucleusDecoratedWindowTheme
import dev.nucleusframework.window.TitleBar
import dev.nucleusframework.window.tao.NativeView
import kotlinx.coroutines.delay
import java.io.File
import kotlin.system.exitProcess

/** The same page as in the browser and on the phone, in a window of its own. */
fun main(args: Array<String>) {
    val home = System.getProperty("fahrplan.home")?.let(::File) ?: Computer.home()
    val server = runCatching { Server(home) }.getOrElse {
        // On Linux a link starts the app a second time. The one that is running shows the talk.
        if (args.any { link -> handOver(link, Server.PORT) }) exitProcess(0)
        System.err.println("Could not start on port ${Server.PORT}. Is the app already running? ${it.message}")
        exitProcess(1)
    }
    DeepLinkHandler.register(args) { uri -> if (uri.scheme == "talkpicker") server.open(uri.path) }
    nucleusApplication(args) {
        NucleusDecoratedWindowTheme(isDark = true) {
            DecoratedWindow(onCloseRequest = ::exitApplication, state = rememberWindowState(size = DpSize(1180.dp, 860.dp)), title = "${server.event.name} Talk Picker") {
                Column(Modifier.fillMaxSize().background(Color(0xFF001300))) {
                    TitleBar {}
                    // The library's own WebView lies below the window's surface, which takes the fingers of a touchscreen and hands
                    // the page only clicks. On top of it the page gets touch, trackpad and mouse straight from macOS, like in Safari.
                    val state = rememberWebViewState(server.address)
                    val page = remember { defaultWebViewFactory(WebViewFactoryParam(state)) }
                    val view = remember(page) { PageView.of(page).also(FullScreen::allow) }
                    // After a video filled the screen, macOS gives the page the size it had before, even if the window has another one by now.
                    // One point less for a moment makes the page take its place again.
                    var refit by remember { mutableStateOf(false) }
                    NativeView(factory = { view }, modifier = Modifier.fillMaxSize().padding(bottom = if (refit) 1.dp else 0.dp), placedAsOverlay = true)
                    if (!Computer.linux) {
                        LaunchedEffect(page) {
                            var before = FullScreen.window(view)
                            while (true) {
                                delay(250)
                                val now = FullScreen.window(view)
                                if (now != before && before != 0L) {
                                    repeat(3) {
                                        refit = true
                                        delay(80)
                                        refit = false
                                        delay(400)
                                    }
                                }
                                before = now
                            }
                        }
                    }
                    LaunchedEffect(page) {
                        page.loadUrl(server.address, emptyMap())
                        page.focus()
                    }
                    DisposableEffect(page) { onDispose { page.destroy() } }
                    // Tells the page where the mouse is, see Mouse. The page fills the window down to its lower edge.
                    if (!Computer.linux) {
                        LaunchedEffect(page) {
                            var last: Pair<Double, Double>? = null
                            while (true) {
                                val at = Mouse.inWindow()
                                if (at != last) page.evaluateJavaScript(if (at == null) "window.hoverAt?.()" else "window.hoverAt?.(${at.first},innerHeight-${at.second})") {}
                                last = at
                                delay(if (at == null) 300 else 40)
                            }
                        }
                    }
                }
            }
        }
    }
    exitProcess(0)
}
