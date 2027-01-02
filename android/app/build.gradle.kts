import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("dev.detekt")
}

// The release pipeline passes the version of the tag, for example 1.2.3.
val appVersion = providers.gradleProperty("appVersion").getOrElse("0.0.1")
val web: File = rootDir.resolve("..")

android {
    namespace = "dev.cmdjulian.fahrplan"
    compileSdk = 37
    defaultConfig {
        applicationId = "dev.cmdjulian.fahrplan"
        minSdk = 29
        targetSdk = 36
        versionName = appVersion
        manifestPlaceholders["eventName"] = (JsonSlurper().parse(web.resolve("event.json")) as Map<*, *>)["name"].toString()
        versionCode = appVersion.split('.').fold(0) { all, part -> all * 1000 + part.toInt() }
    }
    buildTypes { debug { enableUnitTestCoverage = true } }
    testOptions.unitTests {
        // The classes of Android do nothing in unit tests. What a test needs of them, FakePhone provides.
        isReturnDefaultValues = true
        all { it.useJUnitPlatform() }
    }
    sourceSets["main"].kotlin.directories.add(web.resolve("shared").path)
}

dependencies {
    // Sign-in with a Google account that is on the phone.
    implementation("com.google.android.gms:play-services-auth:22.0.0")
    // Recordings on a Chromecast. Version 23 needs a newer Kotlin than the one of the Android plugin.
    implementation("com.google.android.gms:play-services-cast-framework:22.3.1")
    testImplementation(platform("org.junit:junit-bom:6.1.3"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testImplementation("org.json:json:20261213")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

/** Puts the page and its data into the app. They are the same files as in the browser and in the Mac app. */
abstract class WebFiles : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.NAME_ONLY)
    abstract val files: ConfigurableFileCollection

    @get:InputDirectory
    abstract val fonts: DirectoryProperty

    @get:OutputDirectory
    abstract val target: DirectoryProperty

    @get:Inject
    abstract val system: FileSystemOperations

    @TaskAction
    fun copy() {
        system.sync {
            from(files)
            from(fonts) { into("fonts") }
            into(target)
        }
    }
}

val webFiles = tasks.register<WebFiles>("webFiles") {
    files.from(listOf("index.html", "player.js", "event.json", "schedule.json", "notes.json", "workshops.json").map(web::resolve))
    // For testing the updater: -PtestConfig=/path/to/test.json
    providers.gradleProperty("testConfig").orNull?.let { files.from(it) }
    fonts = web.resolve("fonts")
}

androidComponents.onVariants { it.sources.assets?.addGeneratedSourceDirectory(webFiles, WebFiles::target) }

detekt {
    buildUponDefaultConfig = true
    config.setFrom(web.resolve("config/detekt/detekt.yml"))
    basePath = web
}
