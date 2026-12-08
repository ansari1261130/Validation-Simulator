package io.validationsimulator.modules.semanticmodel.engine;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.validationsimulator.common.exception.ModuleValidationException;

import java.io.IOException;
import io.validationsimulator.compatibility.LegacySequenceDiff;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

@Component
public class SemanticModelDiffEngine {
    private static final String WORD = "a-zA-Z0-9_\\u00AD\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02C6\\u02C8-\\u02D7\\u02DE-\\u02FF\\u1E00-\\u1EFF";
    private static final Pattern TOKENS = Pattern.compile("\\r?\\n|[" + WORD
            + "]+|[\\p{Zs}\\t\\u000B\\f\\u2028\\u2029\\uFEFF]+|[^" + WORD + "]");
    private static final String COMPLEX = "This definition is too complex for an inline diff. Review the original definitions below or narrow the change.";
    private final ObjectMapper mapper;
    public SemanticModelDiffEngine(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public ObjectNode compare(String a, String b) {
        if (a == null || b == null || a.length() + b.length() > 2_000_000)
            throw new ModuleValidationException(500,
                    "Diff inputs must be text with at most 2,000,000 combined characters.");
        var result = mapper.createObjectNode();
        var left = result.putArray("A");
        var right = result.putArray("B");
        if (a.equals(b)) {
            left.addObject().put("text", a);
            right.addObject().put("text", b);
            return result;
        }
        var oldTokens = TOKENS.matcher(a).results().map(MatchResult::group).toList();
        var newTokens = TOKENS.matcher(b).results().map(MatchResult::group).toList();
        try {
            int ai = 0;
            int bi = 0;
            for (var change : LegacySequenceDiff.align(oldTokens, newTokens, COMPLEX)) {
                int count = change.count();
                if (change.kind() == LegacySequenceDiff.Kind.SAME) {
                    String text = String.join("", newTokens.subList(bi, bi + count));
                    left.addObject().put("text", text);
                    right.addObject().put("text", text);
                    ai += count;
                    bi += count;
                } else if (change.kind() == LegacySequenceDiff.Kind.ADDED) {
                    right.addObject().put("text", String.join("", newTokens.subList(bi, bi + count)))
                            .put("color", "006100").put("change", "added");
                    bi += count;
                } else {
                    left.addObject().put("text", String.join("", oldTokens.subList(ai, ai + count)))
                            .put("color", "9C0006").put("change", "removed");
                    ai += count;
                }
            }
        } catch (IllegalArgumentException failure) {
            throw new ModuleValidationException(500, COMPLEX);
        }
        return result;
    }
}
