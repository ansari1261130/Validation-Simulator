package io.validationsimulator.discovery.cache;

import java.time.Duration;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.hibernate.validator.constraints.time.DurationMin;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("vsim.metadata-cache")
record MetadataCacheSettings(
        @NotBlank String namespace,
        @Min(1) @Max(10485760) int maxEntryBytes,
        @NotNull @DurationMin(seconds = 1) Duration workspace,
        @NotNull @DurationMin(seconds = 1) Duration semanticModel,
        @NotNull @DurationMin(seconds = 1) Duration schema,
        @NotNull @DurationMin(seconds = 1) Duration connectionResolution,
        @NotNull @DurationMin(seconds = 1) Duration notebook,
        @NotNull @DurationMin(seconds = 1) Duration pipeline) {
}
