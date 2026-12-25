import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The upload key for Google Play stays out of git: keystore.properties beside this project
// (storeFile, storePassword, keyAlias, keyPassword). Without it, release builds are unsigned.
val keyProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "com.astroimagingtools.targetplanner"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.astroimagingtools.targetplanner"
        minSdk = 26
        targetSdk = 36
        versionCode = 5
        versionName = "1.0.2"
        // A copy of the planner on the Mac for testing: -PplannerUrl=http://your-mac.local:8770/
        val url = (project.findProperty("plannerUrl") as String?) ?: "https://astroimagingtools.com/astro-target-planner/app/"
        buildConfigField("String", "PLANNER_URL", "\"$url\"")
    }

    signingConfigs {
        if (keyProps.isNotEmpty()) {
            create("upload") {
                storeFile = rootProject.file(keyProps.getProperty("storeFile"))
                storePassword = keyProps.getProperty("storePassword")
                keyAlias = keyProps.getProperty("keyAlias")
                keyPassword = keyProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (keyProps.isNotEmpty()) signingConfig = signingConfigs.getByName("upload")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.webkit:webkit:1.12.1")
}
