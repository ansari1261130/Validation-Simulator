package io.validationsimulator.compatibility;

import java.nio.file.Path;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("vsim.legacy")
public record LegacySettings(@NotNull Path configDirectory, @Min(1) @Max(65535) int upstreamPort,
                      @Min(1) @Max(104857600) int maxBodyBytes) {
}
