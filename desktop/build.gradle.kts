import org.jetbrains.compose.desktop.application.dsl.TargetFormat

plugins {
    kotlin("jvm") version "2.4.21"
    kotlin("plugin.compose") version "2.4.21"
    id("org.jetbrains.compose") version "1.13.0"
}

// The release pipeline passes the version of the tag, for example 1.2.3.
val appVersion = providers.gradleProperty("appVersion").getOrElse("1.0.0")
val web = rootDir.resolve("..")

dependencies {
    implementation(compose.desktop.currentOs)
    implementation("dev.nucleusframework:nucleus.webview:3.0.9")
    implementation("dev.nucleusframework:nucleus.nucleus-application:3.0.9")
    implementation("org.json:json:20261213")
}

kotlin.sourceSets["main"].kotlin.srcDir(web.resolve("shared"))

// The page and its data are the same files as in the browser and in the Android app.
tasks.processResources {
    from(web) {
        include("index.html", "event.json", "schedule.json", "notes.json", "workshops.json", "fonts/**")
        into("web")
    }
    val version = appVersion
    // From the Google Cloud project "fahrplan-picker". Without it the app cannot sync.
    val secret = providers.environmentVariable("GOOGLE_DESKTOP_SECRET").getOrElse("")
    inputs.property("version", version)
    inputs.property("google", secret.hashCode())
    doLast {
        destinationDir.resolve("version").writeText(version)
        destinationDir.resolve("web/google.json").writeText("""{"clientId": "338384309285-g4di85p6t0agorrlbhp6b8nc8fsir45e.apps.googleusercontent.com", "clientSecret": "$secret"}""")
    }
}

compose.desktop {
    application {
        mainClass = "dev.cmdjulian.fahrplan.MainKt"
        jvmArgs += listOf("--enable-native-access=ALL-UNNAMED", "-Xmx512m")
        // For testing: -PappArgs="-Dfahrplan.home=... -Dfahrplan.google=..." keeps a test build away from the real picks.
        providers.gradleProperty("appArgs").orNull?.let { jvmArgs += it.split(' ') }
        nativeDistributions {
            targetFormats(TargetFormat.Dmg)
            packageName = "40C3 Talk Picker"
            packageVersion = appVersion
            modules("jdk.httpserver")
            macOS {
                bundleID = "dev.cmdjulian.fahrplan"
                iconFile = file("icon/icon.icns")
                infoPlist {
                    // The window shows a page this app serves on 127.0.0.1.
                    extraKeysRawXml = "<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>"
                }
            }
        }
    }
}
