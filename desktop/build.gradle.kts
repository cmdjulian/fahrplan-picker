import org.jetbrains.compose.desktop.application.dsl.TargetFormat

plugins {
    kotlin("jvm") version "2.4.21"
    kotlin("plugin.compose") version "2.4.21"
    id("org.jetbrains.compose") version "1.13.0"
    id("dev.detekt") version "2.0.0-alpha.8"
    id("org.jetbrains.kotlinx.kover") version "0.9.11"
}

// The release pipeline passes the version of the tag, for example 1.2.3.
val appVersion = providers.gradleProperty("appVersion").getOrElse("1.0.0")
val web = rootDir.resolve("..")

dependencies {
    implementation(compose.desktop.currentOs)
    implementation("dev.nucleusframework:nucleus.webview:3.0.9")
    implementation("dev.nucleusframework:nucleus.nucleus-application:3.0.9")
    implementation("org.json:json:20261213")
    testImplementation(platform("org.junit:junit-bom:6.1.3"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

kotlin.sourceSets["main"].kotlin.srcDir(web.resolve("shared"))

// The page and its data are the same files as in the browser and in the Android app.
tasks.processResources {
    from(web) {
        include("index.html", "player.js", "event.json", "schedule.json", "notes.json", "workshops.json", "fonts/**")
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
            packageName = if (System.getProperty("os.name") == "Linux") "talk-picker" else "40C3 Talk Picker"
            packageVersion = appVersion
            modules("jdk.httpserver", "java.net.http")
            macOS {
                bundleID = "dev.cmdjulian.fahrplan"
                iconFile = file("icon/icon.icns")
                infoPlist {
                    // The window shows a page this app serves on 127.0.0.1.
                    extraKeysRawXml = "<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>" +
                        // talkpicker://talk/40c3-1234abcd opens a shared talk.
                        "<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>dev.cmdjulian.fahrplan</string>" +
                        "<key>CFBundleURLSchemes</key><array><string>talkpicker</string></array></dict></array>"
                }
            }
        }
    }
}

tasks.test {
    useJUnitPlatform()
    // Any free port, so the tests run next to the installed app and never reach it.
    systemProperty("fahrplan.port", 0)
}

// ktlint as its command line tool, for the Kotlin code of all apps. The rules are in .editorconfig.
val ktlint = configurations.create("ktlint") {
    isCanBeConsumed = false
    attributes {
        attribute(Usage.USAGE_ATTRIBUTE, objects.named(Usage.JAVA_RUNTIME))
        attribute(Category.CATEGORY_ATTRIBUTE, objects.named(Category.LIBRARY))
        attribute(Bundling.BUNDLING_ATTRIBUTE, objects.named(Bundling.EXTERNAL))
        attribute(TargetJvmEnvironment.TARGET_JVM_ENVIRONMENT_ATTRIBUTE, objects.named(TargetJvmEnvironment.STANDARD_JVM))
    }
}
dependencies { ktlint("io.github.ktlint.core:ktlint-cli:2.0.0") }

fun ktlintTask(name: String, about: String, vararg options: String) = tasks.register<JavaExec>(name) {
    group = "verification"
    description = about
    classpath = ktlint
    mainClass = "io.github.ktlint.core.Main"
    workingDir = web
    args("--relative", "--reporter=plain", *options)
    args("{android,desktop}/*.gradle.kts", "android/app/*.gradle.kts", "{android/app,desktop}/src/**/*.kt", "shared/**/*.kt")
}
ktlintTask("ktlintCheck", "Checks the Kotlin code of all apps.", "--reporter=checkstyle,output=${layout.buildDirectory.file("reports/ktlint/ktlint.xml").get().asFile}")
ktlintTask("ktlintFormat", "Fixes what ktlint can fix in the Kotlin code of all apps.", "-F")

detekt {
    buildUponDefaultConfig = true
    config.setFrom(web.resolve("config/detekt/detekt.yml"))
    basePath = web
}

tasks.check { dependsOn("ktlintCheck", "detektMain", "detektTest") }
