package com.stownest.api;

import com.stownest.auth.annotation.RequireHouseholdRole;
import com.tngtech.archunit.core.domain.JavaAnnotation;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.domain.JavaMethod;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.lang.ArchCondition;
import com.tngtech.archunit.lang.ArchRule;
import com.tngtech.archunit.lang.ConditionEvents;
import com.tngtech.archunit.lang.SimpleConditionEvent;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;

import java.util.Optional;
import java.util.Set;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.methods;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

class ArchitectureBoundaryTest {

    private static final JavaClasses MAIN_CLASSES = new ClassFileImporter()
            .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
            .importPackages("com.stownest");

    private static final Set<String> EXEMPT_HOUSEHOLD_CONTROLLER_METHODS = Set.of(
            "listMyHouseholds",
            "create",
            "join"
    );

    @Test
    void aiSpiMustRemainPureJavaWithoutAgentScopeOrSpringDependencies() {
        ArchRule rule = noClasses()
                .that().resideInAPackage("com.stownest.ai.spi..")
                .should().dependOnClassesThat()
                .resideInAnyPackage("io.agentscope..", "org.springframework..", "org.springframework.ai..");

        rule.check(MAIN_CLASSES);
    }

    @Test
    void agentScopeIsStrictlyIsolatedAndSpringAiIsForbiddenEverywhere() {
        ArchRule isolateAgentScope = noClasses()
                .that().resideOutsideOfPackage("com.stownest.ai.agentscope..")
                .should().dependOnClassesThat()
                .resideInAPackage("io.agentscope..");

        ArchRule forbidSpringAi = noClasses()
                .that().resideInAPackage("com.stownest..")
                .should().dependOnClassesThat()
                .resideInAPackage("org.springframework.ai..");

        isolateAgentScope.check(MAIN_CLASSES);
        forbidSpringAi.check(MAIN_CLASSES);
    }

    @Test
    void controllersMustNotDependDirectlyOnDomainMappers() {
        ArchRule rule = noClasses()
                .that().resideInAPackage("com.stownest.api.controller..")
                .should().dependOnClassesThat()
                .resideInAPackage("com.stownest.domain.mapper..");

        rule.check(MAIN_CLASSES);
    }

    @Test
    void householdScopedControllerEndpointsMustDeclareRequireHouseholdRole() {
        ArchRule rule = methods()
                .that().areDeclaredInClassesThat().resideInAPackage("com.stownest.api.controller..")
                .and().arePublic()
                .should(new ArchCondition<>("declare @RequireHouseholdRole when scoped to {householdId}") {
                    @Override
                    public void check(JavaMethod method, ConditionEvents events) {
                        if (!isHttpMappingMethod(method)) {
                            return;
                        }
                        JavaClass owner = method.getOwner();
                        if ("HouseholdController".equals(owner.getSimpleName())
                                && EXEMPT_HOUSEHOLD_CONTROLLER_METHODS.contains(method.getName())) {
                            return;
                        }
                        if (!isHouseholdScopedEndpoint(owner, method)) {
                            return;
                        }
                        boolean hasAnnotation = method.isAnnotatedWith(RequireHouseholdRole.class)
                                || owner.isAnnotatedWith(RequireHouseholdRole.class);
                        if (!hasAnnotation) {
                            events.add(SimpleConditionEvent.violated(
                                    method,
                                    method.getFullName() + " handles /households/{householdId} without @RequireHouseholdRole"
                            ));
                        }
                    }
                });

        rule.check(MAIN_CLASSES);
    }

    private static boolean isHttpMappingMethod(JavaMethod method) {
        return method.isAnnotatedWith(GetMapping.class)
                || method.isAnnotatedWith(PostMapping.class)
                || method.isAnnotatedWith(PutMapping.class)
                || method.isAnnotatedWith(PatchMapping.class)
                || method.isAnnotatedWith(DeleteMapping.class)
                || method.isAnnotatedWith(RequestMapping.class);
    }

    private static boolean isHouseholdScopedEndpoint(JavaClass owner, JavaMethod method) {
        Optional<RequestMapping> classReqMapping = owner.tryGetAnnotationOfType(RequestMapping.class);
        if (classReqMapping.isPresent()) {
            for (String path : classReqMapping.get().value()) {
                if (path.startsWith("/api/v1/households/{householdId}")) {
                    return true;
                }
            }
        }
        return containsHouseholdPathVar(method);
    }

    private static boolean containsHouseholdPathVar(JavaMethod method) {
        String[] mappingTypeNames = {
                GetMapping.class.getName(),
                PostMapping.class.getName(),
                PutMapping.class.getName(),
                PatchMapping.class.getName(),
                DeleteMapping.class.getName(),
                RequestMapping.class.getName()
        };
        for (String annotationTypeName : mappingTypeNames) {
            Optional<JavaAnnotation<JavaMethod>> ann = method.tryGetAnnotationOfType(annotationTypeName);
            if (ann.isPresent()) {
                Object valueProp = ann.get().getProperties().get("value");
                if (valueProp instanceof String[] paths) {
                    for (String p : paths) {
                        if (p.contains("{householdId}")) {
                            return true;
                        }
                    }
                }
            }
        }
        return false;
    }
}
