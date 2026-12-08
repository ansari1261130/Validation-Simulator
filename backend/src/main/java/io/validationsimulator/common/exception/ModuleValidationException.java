package io.validationsimulator.common.exception;

public class ModuleValidationException extends RuntimeException {
    private final int status;

    public ModuleValidationException(int status, String message) {
        super(message);
        this.status = status;
    }

    public int status() {
        return status;
    }
}
