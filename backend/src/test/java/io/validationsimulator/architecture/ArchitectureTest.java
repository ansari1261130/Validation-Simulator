package io.validationsimulator.architecture;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import jakarta.persistence.EntityManager;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.data.repository.Repository;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientManager;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static com.tngtech.archunit.library.dependencies.SlicesRuleDefinition.slices;

@AnalyzeClasses(packages = "io.validationsimulator")
class ArchitectureTest {
    @ArchTest
    static void controllersDoNotOwnPersistenceOrInfrastructure(JavaClasses classes) {
        noClasses().that().resideInAPackage("..controller..")
                .should().dependOnClassesThat().areAssignableTo(JdbcTemplate.class)
                .orShould().dependOnClassesThat().areAssignableTo(EntityManager.class)
                .orShould().dependOnClassesThat().areAssignableTo(RedisTemplate.class)
                .orShould().dependOnClassesThat().implement(Repository.class)
                .orShould().dependOnClassesThat().resideInAnyPackage("..repository..", "..entity..")
                .orShould().dependOnClassesThat().areAssignableTo(OAuth2AuthorizedClientManager.class)
                .orShould().dependOnClassesThat().haveFullyQualifiedName(
                        "io.validationsimulator.discovery.MicrosoftInventory")
                .orShould().dependOnClassesThat().haveFullyQualifiedName(
                        "io.validationsimulator.connection.AnalysisServicesPool")
                .orShould().dependOnClassesThat().haveFullyQualifiedName(
                        "io.validationsimulator.jobs.repository.NotebookJobStore")
                .check(classes);
    }

    @ArchTest
    static void servicesDoNotDependOnControllers(JavaClasses classes) {
        noClasses().that().resideInAPackage("..service..")
                .should().dependOnClassesThat().resideInAPackage("..controller..")
                .check(classes);
    }

    @ArchTest
    static void repositoriesDoNotDependOnServiceOrController(JavaClasses classes) {
        noClasses().that().resideInAPackage("..repository..")
                .should().dependOnClassesThat().resideInAnyPackage("..service..", "..controller..")
                .check(classes);
    }

    @ArchTest
    static void enginesDoNotDependOnHttpOrPersistence(JavaClasses classes) {
        noClasses().that().resideInAPackage("..engine..")
                .should().dependOnClassesThat().resideInAnyPackage(
                        "jakarta.servlet..",
                        "org.springframework.web..",
                        "org.springframework.jdbc..",
                        "org.springframework.data.jpa..",
                        "org.springframework.data.redis..")
                .check(classes);
    }

    @ArchTest
    static void repositoriesDoNotDependOnControllers(JavaClasses classes) {
        noClasses().that().resideInAPackage("..repository..")
                .should().dependOnClassesThat().resideInAPackage("..controller..")
                .check(classes);
    }

    @ArchTest
    static void enginesDoNotDependOnControllers(JavaClasses classes) {
        noClasses().that().resideInAPackage("..engine..")
                .should().dependOnClassesThat().resideInAPackage("..controller..")
                .check(classes);
    }

    @ArchTest
    static void enginesDoNotDependOnProvidersOrInfrastructure(JavaClasses classes) {
        noClasses().that().resideInAPackage("..engine..")
                .should().dependOnClassesThat().resideInAnyPackage(
                        "org.springframework..",
                        "io.validationsimulator.discovery..",
                        "io.validationsimulator.connection..",
                        "io.validationsimulator.jobs..")
                .check(classes);
    }

    @ArchTest
    static void businessModulesAreCycleFree(JavaClasses classes) {
        slices().matching("io.validationsimulator.modules.(*)..")
                .should().beFreeOfCycles()
                .check(classes);
    }
}
