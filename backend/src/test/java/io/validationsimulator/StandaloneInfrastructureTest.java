package io.validationsimulator;

import io.validationsimulator.profile.UserProfile;
import io.validationsimulator.profile.UserProfileRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.cache.CacheManager;
import org.springframework.cache.caffeine.CaffeineCacheManager;
import org.springframework.test.context.ActiveProfiles;

import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.UUID;
import javax.sql.DataSource;
import java.sql.SQLException;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "spring.datasource.url=jdbc:h2:mem:standalone;MODE=PostgreSQL;DB_CLOSE_DELAY=-1",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "spring.datasource.password="
})
@ActiveProfiles({"standalone", "local"})
class StandaloneInfrastructureTest {
    @Autowired
    CacheManager cacheManager;
    @Autowired
    DataSource dataSource;
    @Autowired
    ObjectMapper mapper;
    @Autowired
    UserProfileRepository profiles;

    @Test
    void standaloneUsesH2JpaAndCaffeineWithoutRedis() throws SQLException {
        assertThat(cacheManager).isInstanceOf(CaffeineCacheManager.class);
        try (var connection = dataSource.getConnection()) {
            assertThat(connection.getMetaData().getURL()).startsWith("jdbc:h2:mem:standalone");
        }

        var tenant = UUID.randomUUID();
        var owner = UUID.randomUUID();
        profiles.save(new UserProfile(tenant, owner, mapper.createObjectNode()));

        assertThat(profiles.findByTenantIdAndOwnerId(tenant, owner)).isPresent();
        var cache = cacheManager.getCache("workspace");
        assertThat(cache).isNotNull();
        cache.put("standalone-fixture", "value");
        assertThat(cache.get("standalone-fixture").get()).isEqualTo("value");
    }
}
