plugins { id("com.android.application") }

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
        versionCode = appVersion.split('.').fold(0) { all, part -> all * 1000 + part.toInt() }
    }
    sourceSets["main"].kotlin.directories.add(web.resolve("shared").path)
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
    files.from(listOf("index.html", "schedule.json", "notes.json", "workshops.json", "sync.json").map(web::resolve))
    fonts = web.resolve("fonts")
}

androidComponents.onVariants { it.sources.assets?.addGeneratedSourceDirectory(webFiles, WebFiles::target) }
