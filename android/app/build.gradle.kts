import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    // Reads src/{drift,prov}/google-services.json: the client configuration of each Firebase
    // project, checked in as in Dagboken (no secret; issue 169).
    alias(libs.plugins.google.services)
}

private val shellVersion = Properties().apply {
    rootProject.file("version.properties").inputStream().use { load(it) }
}

// Signing as in Dagboken: the key file next to this file (never checked in) and its passwords from
// the environment, which android.yml fills from the repository's secrets. Without them the release
// build is unsigned and android.yml stops. A secret pasted into GitHub often ends with a line break,
// which would make the alias or a password wrong, so surrounding whitespace is dropped.
private fun secret(name: String) = providers.environmentVariable(name).orNull?.trim()
private val keystore = file("tidrapporten.jks")
private val hasSigning = keystore.exists() && secret("SIGNING_STORE_PASSWORD") != null

android {
    namespace = "se.kodhast.tidrapporten"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "se.kodhast.tidrapporten"
        minSdk = 30
        targetSdk = 36
        versionCode = shellVersion.getProperty("versionCode").toInt()
        versionName = shellVersion.getProperty("versionName")
    }

    // One app per environment (decision 0023): both can be installed side by side, and each is
    // bound to its own address by /.well-known/assetlinks.json there. "prov" is the test
    // environment: Gradle refuses flavour names that start with "test".
    flavorDimensions += "environment"
    productFlavors {
        create("drift") {
            dimension = "environment"
            manifestPlaceholders["host"] = "tid.kodhast.com"
            resValue("string", "web_host", "tid.kodhast.com")
            resValue("string", "app_name", "Tidrapporten")
        }
        create("prov") {
            dimension = "environment"
            applicationIdSuffix = ".test"
            manifestPlaceholders["host"] = "test.tid.kodhast.com"
            resValue("string", "web_host", "test.tid.kodhast.com")
            resValue("string", "app_name", "Tid test")
        }
    }

    signingConfigs {
        if (hasSigning) {
            create("release") {
                storeFile = keystore
                storePassword = secret("SIGNING_STORE_PASSWORD")
                keyAlias = secret("SIGNING_KEY_ALIAS") ?: "tidrapporten"
                keyPassword = secret("SIGNING_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            // The library pulls in AndroidX and Guava; R8 keeps only what the shell uses.
            isMinifyEnabled = true
            isShrinkResources = true
            if (hasSigning) signingConfig = signingConfigs.getByName("release")
        }
    }

    buildFeatures {
        resValues = true
    }
}

dependencies {
    implementation(libs.android.browser.helper)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    testImplementation(libs.junit)
}
