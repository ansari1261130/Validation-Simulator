package io.validationsimulator;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

@SpringBootApplication
@ConfigurationPropertiesScan
public class ValidationSimulatorApplication {
    public static void main(String[] args) {
        SpringApplication.run(ValidationSimulatorApplication.class, args);
    }
}
