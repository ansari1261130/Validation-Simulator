package io.validationsimulator.compatibility;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.TimeUnit;

/** Myers edit paths with the legacy jsdiff tie-breaking rule. See packaged third-party notice. */
public final class LegacySequenceDiff {
    public enum Kind { SAME, ADDED, REMOVED }
    public record Change(Kind kind, int count, Change previous) {}
    private record Path(int oldPosition, Change changes) {}

    private LegacySequenceDiff() {}

    public static <T> List<Change> align(List<T> left, List<T> right, String failure) {
        int limit = Math.min(20_000, left.size() + right.size());
        int offset = limit + 1;
        Path[] paths = new Path[2 * limit + 3];
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(1500);
        paths[offset] = extend(new Path(-1, null), left, right, 0);
        if (done(paths[offset], 0, left.size(), right.size())) return ordered(paths[offset]);
        int lower = -limit;
        int upper = limit;
        for (int edits = 1; edits <= limit && System.nanoTime() <= deadline; edits++) {
            if (Thread.currentThread().isInterrupted()) throw new java.util.concurrent.CancellationException();
            for (int diagonal = Math.max(lower, -edits); diagonal <= Math.min(upper, edits); diagonal += 2) {
                int index = offset + diagonal;
                Path remove = paths[index - 1];
                Path insert = paths[index + 1];
                paths[index - 1] = null;
                int insertPosition = insert == null ? -1 : insert.oldPosition() - diagonal;
                boolean canInsert = insertPosition >= 0 && insertPosition < right.size();
                boolean canRemove = remove != null && remove.oldPosition() + 1 < left.size();
                if (!canInsert && !canRemove) {
                    paths[index] = null;
                    continue;
                }
                boolean add = !canRemove || (canInsert && remove.oldPosition() < insert.oldPosition());
                Path path = add ? append(insert, Kind.ADDED, 0) : append(remove, Kind.REMOVED, 1);
                path = extend(path, left, right, diagonal);
                if (done(path, diagonal, left.size(), right.size())) return ordered(path);
                paths[index] = path;
                if (path.oldPosition() + 1 >= left.size()) upper = Math.min(upper, diagonal - 1);
                if (path.oldPosition() - diagonal + 1 >= right.size()) lower = Math.max(lower, diagonal + 1);
            }
        }
        throw new IllegalArgumentException(failure);
    }

    private static Path append(Path path, Kind kind, int advance) {
        Change last = path.changes();
        Change change = last != null && last.kind() == kind
                ? new Change(kind, last.count() + 1, last.previous()) : new Change(kind, 1, last);
        return new Path(path.oldPosition() + advance, change);
    }

    private static <T> Path extend(Path path, List<T> left, List<T> right, int diagonal) {
        int oldIndex = path.oldPosition() + 1;
        int newIndex = oldIndex - diagonal;
        int count = 0;
        while (oldIndex + count < left.size() && newIndex + count < right.size()
                && left.get(oldIndex + count).equals(right.get(newIndex + count))) {
            count++;
        }
        return count == 0 ? path : new Path(path.oldPosition() + count, new Change(Kind.SAME, count, path.changes()));
    }

    private static boolean done(Path path, int diagonal, int left, int right) {
        return path.oldPosition() + 1 >= left && path.oldPosition() - diagonal + 1 >= right;
    }

    private static List<Change> ordered(Path path) {
        var changes = new ArrayList<Change>();
        for (Change change = path.changes(); change != null; change = change.previous()) changes.add(change);
        Collections.reverse(changes);
        return changes;
    }
}
