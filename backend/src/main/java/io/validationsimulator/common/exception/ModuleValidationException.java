package io.validationsimulator.common.exception;

public class ModuleValidationException extends RuntimeException {
    public enum Kind { BAD_REQUEST, INTERNAL_ERROR }

    private final Kind kind;

    public ModuleValidationException(Kind kind, String message) {
        super(message);
        this.kind = kind;
    }

    public static ModuleValidationException badRequest(String message) {
        return new ModuleValidationException(Kind.BAD_REQUEST, message);
    }

    public static ModuleValidationException internalError(String message) {
        return new ModuleValidationException(Kind.INTERNAL_ERROR, message);
    }

    public Kind kind() {
        return kind;
    }
}
