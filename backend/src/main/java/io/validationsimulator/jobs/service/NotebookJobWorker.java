package io.validationsimulator.jobs.service;

import io.validationsimulator.modules.notebook.service.NotebookService;
import io.validationsimulator.jobs.repository.NotebookJobStore;
import jakarta.annotation.PreDestroy;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.concurrent.ExecutionException;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

@Component
@EnableScheduling
@Profile("entra & jobs")
@ConditionalOnProperty(name = "vsim.jobs.worker-enabled", havingValue = "true", matchIfMissing = true)
class NotebookJobWorker {
    private final NotebookJobStore store;
    private final NotebookService comparator;
    private final ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new SynchronousQueue<>(),
            Thread.ofPlatform().daemon().name("notebook-job-worker").factory());

    NotebookJobWorker(NotebookJobStore store, NotebookService comparator) {
        this.store = store;
        this.comparator = comparator;
    }

    @Scheduled(fixedDelayString = "${vsim.jobs.poll-delay:PT2S}")
    void poll() {
        if (executor.getActiveCount() != 0) return;
        var job = store.claim();
        if (job == null) return;
        java.util.concurrent.Future<com.fasterxml.jackson.databind.node.ObjectNode> work;
        try {
            work = executor.submit(() -> comparator.compareDocuments(job.input().path("a"), job.input().path("b")));
        } catch (RejectedExecutionException unavailable) {
            store.complete(job, null, true);
            return;
        }
        try {
            for (int second = 0; second < 75; second++) {
                try {
                    store.complete(job, work.get(1, TimeUnit.SECONDS), false);
                    return;
                } catch (TimeoutException pending) {
                    if (!store.stillRunning(job)) {
                        store.complete(job, null, false);
                        return;
                    }
                }
            }
            store.complete(job, null, true);
        } catch (InterruptedException shutdown) {
            Thread.currentThread().interrupt();
        } catch (ExecutionException invalidInput) {
            store.complete(job, null, false);
        } finally {
            work.cancel(true);
        }
    }

    @PreDestroy
    void close() {
        executor.shutdownNow();
    }
}
