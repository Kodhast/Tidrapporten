// The Android shell around the PWA (decision 0023, issue 129): a Trusted Web Activity that Chrome
// fills with tid.kodhast.com. Built on its own; the web app's npm scripts never touch it.
pluginManagement {
    repositories {
        google()
        // Google's mirror of Maven Central first: Central often answers 429 to CI. Central stays last,
        // for versions the mirror does not have yet.
        maven("https://maven-central.storage-download.googleapis.com/maven2/")
        gradlePluginPortal()
        mavenCentral()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        maven("https://maven-central.storage-download.googleapis.com/maven2/")
        mavenCentral()
    }
}

rootProject.name = "Tidrapporten"
include(":app")
