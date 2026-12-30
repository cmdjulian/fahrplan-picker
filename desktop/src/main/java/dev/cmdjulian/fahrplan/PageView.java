package dev.cmdjulian.fahrplan;

import dev.nucleusframework.webview.web.NativeWebView;
import dev.nucleusframework.webview.web.linux.LinuxWebKitNativeWebView;
import dev.nucleusframework.webview.web.macos.MacOsWebKitNativeWebView;
import dev.nucleusframework.window.tao.NucleusPlatformView;

/** In Java because Kotlin does not see these classes of the library. */
final class PageView {
    private PageView() {
    }

    /** The web view as a plain view of the system, to place it in the window ourselves. */
    static NucleusPlatformView of(NativeWebView web) {
        return web instanceof LinuxWebKitNativeWebView linux ? linux.asPlatformView() : ((MacOsWebKitNativeWebView) web).asPlatformView();
    }
}
