package io.validationsimulator.profile;

import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "user_profile")
public class UserProfile {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(name = "tenant_id", nullable = false, updatable = false)
    private UUID tenantId;

    @Column(name = "owner_id", nullable = false, updatable = false)
    private UUID ownerId;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false)
    private JsonNode preferences;

    protected UserProfile() {
    }

    public UserProfile(UUID tenantId, UUID ownerId, JsonNode preferences) {
        this.tenantId = tenantId;
        this.ownerId = ownerId;
        this.preferences = preferences.deepCopy();
    }

    public JsonNode preferences() {
        return preferences.deepCopy();
    }

    public void setPreferences(JsonNode preferences) {
        this.preferences = preferences.deepCopy();
    }
}
