package dev.cmdjulian.fahrplan;

import dev.nucleusframework.webview.web.NativeWebView;
import dev.nucleusframework.webview.web.macos.MacOsWebKitNativeWebView;
import dev.nucleusframework.window.tao.NucleusPlatformView;

/** In Java because Kotlin does not see this class of the library. */
final class PageView {
    private PageView() {
    }

    /** The web view as a plain macOS view, to place it in the window ourselves. */
    static NucleusPlatformView of(NativeWebView web) {
        return ((MacOsWebKitNativeWebView) web).asPlatformView();
    }
}
