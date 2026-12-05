import org.jetbrains.intellij.platform.gradle.IntelliJPlatformType

plugins {
    java
    id("org.jetbrains.intellij.platform")
}

group = "dev.kerfcss"
version = "0.1.0"

java {
    toolchain { languageVersion = JavaLanguageVersion.of(21) }
}

dependencies {
    intellijPlatform {
        create(IntelliJPlatformType.WebStorm, providers.gradleProperty("platformVersion"))
    }
}

intellijPlatform {
    pluginConfiguration {
        version = project.version.toString()
        ideaVersion {
            sinceBuild = "252"
            // No until-build: newer IDEs load it, and verifyPlugin checks them.
            untilBuild = provider { null }
        }
    }
    pluginVerification {
        ides {
            create(IntelliJPlatformType.WebStorm, "2025.2.6")
            create(IntelliJPlatformType.PhpStorm, "2026.3")
            create(IntelliJPlatformType.WebStorm, "2026.3")
        }
    }
    publishing {
        token = providers.environmentVariable("JETBRAINS_MARKETPLACE_TOKEN")
    }
}

// A manual check in a real IDE: ./gradlew runPyCharm opens KERF_TEST_PROJECT
// (unified PyCharm runs language servers without a subscription).
intellijPlatformTesting {
    runIde {
        register("runPyCharm") {
            type = IntelliJPlatformType.PyCharmProfessional
            version = "2026.3"
            task {
                jvmArgs(
                    "-Didea.trust.all.projects=true",
                    "-Djb.consents.confirmation.enabled=false",
                    "-Djb.privacy.policy.text=<!--999.999-->",
                    "-Dide.show.tips.on.startup.default.value=false",
                    "-Didea.initially.ask.config=never",
                )
                providers.environmentVariable("KERF_TEST_PROJECT").orNull?.let { args(it, "$it/src/index.html") }
            }
        }
    }
}
