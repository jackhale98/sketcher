package io.github.jackhale98.sketcher;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Pen strokes on their way to the web app (plain Java, tested in test/…/WrapperTest.java). Whether a
 * pen-down landed on the drawing is asked of the page, which may be busy for a while, so several
 * strokes can wait for their answers: none is dropped, and they arrive in the order drawn. The
 * next stroke is asked about only once the one before is settled, because that one may have been
 * a tap on another tool.
 *
 * @param <E> an input event, kept until the page says whose stroke it is
 */
final class Strokes<E> {
    interface Page<E> {
        /** Ask whether a pen-down at x, y is on the drawing; {@link Strokes#answer} later. */
        void ask(int id, float x, float y);

        /** A finished stroke for the drawing; {@link Strokes#done} once the page shows it. */
        void ink(int id, String samples);

        /** Not on the drawing: the page takes these events itself, and if live the ones to come. */
        void pass(int id, List<E> events, boolean live);

        /** The stroke came to nothing (a cancelled touch): take its quick copy away. */
        void drop(int id);
    }

    private static final class Stroke<E> {
        final int id;
        final float x, y;
        final List<E> kept = new ArrayList<>();
        StringBuilder samples = new StringBuilder();
        int points;
        boolean ended;
        /** The page said it is on the drawing. */
        boolean ink;
        /** Cancelled before it moved: not ink. */
        boolean stray;

        Stroke(int id, float x, float y) {
            this.id = id;
            this.x = x;
            this.y = y;
        }
    }

    private final Page<E> page;
    /** Strokes the page has not settled, oldest first; the first is the one it was asked about. */
    private final ArrayDeque<Stroke<E>> waiting = new ArrayDeque<>();
    /** Sent to the page and not yet shown by it. */
    private final Set<Integer> sent = new HashSet<>();
    /** The stroke being drawn now, unless the page takes its events. */
    private Stroke<E> current;
    private int nextId = 1;

    Strokes(Page<E> page) {
        this.page = page;
    }

    /** Pen down. The stroke before, if no lift was seen, ends as it stands. */
    int begin(float x, float y, E event) {
        end();
        Stroke<E> s = new Stroke<>(nextId++, x, y);
        s.kept.add(event);
        current = s;
        waiting.add(s);
        if (waiting.size() == 1) page.ask(s.id, x, y);
        return s.id;
    }

    /** A stroke is being drawn and is not the page's: its events come here. */
    boolean drawing() {
        return current != null;
    }

    /** Whether the current stroke's events must still be kept for the page. */
    boolean keeps() {
        return current != null && !current.ink;
    }

    void keep(E event) {
        if (keeps()) current.kept.add(event);
    }

    void sample(float x, float y, long t, float pressure) {
        if (current == null) return;
        append(current.samples, x, y, t, pressure);
        current.points++;
    }

    /** Use these points for the current stroke instead (the firmware saw more of it than the view). */
    void replace(StringBuilder samples, int points) {
        if (current == null) return;
        current.samples = samples;
        current.points = points;
    }

    /** Pen up: the stroke goes to the page once it is known to be on the drawing. */
    void end() {
        Stroke<E> s = current;
        if (s == null) return;
        current = null;
        s.ended = true;
        settle();
    }

    /**
     * Android took the pen away mid-stroke. What was drawn stays, as in the browser; a touch that
     * had not moved yet was nothing.
     */
    void cancel() {
        Stroke<E> s = current;
        if (s == null) return;
        s.stray = s.points < 2;
        end();
    }

    /** The page's answer about a stroke. */
    void answer(int id, boolean onDrawing) {
        Stroke<E> s = waiting.peek();
        if (s == null || s.id != id || s.ink) return; // from before a reload
        if (onDrawing) {
            s.ink = true;
            s.kept.clear();
            settle();
            return;
        }
        waiting.remove();
        if (current == s) current = null;
        page.pass(id, s.kept, !s.ended);
        askNext();
    }

    /** The page shows this stroke now. */
    void done(int id) {
        sent.remove(id);
    }

    /** Nothing here that the page does not show yet: quick copies can go. */
    boolean idle() {
        return current == null && waiting.isEmpty() && sent.isEmpty();
    }

    /** The page is gone (a reload): nothing it was asked will be answered. */
    void reset() {
        current = null;
        waiting.clear();
        sent.clear();
    }

    private void settle() {
        Stroke<E> s = waiting.peek();
        if (s == null || !s.ink || !s.ended) return;
        waiting.remove();
        if (s.stray) {
            page.drop(s.id);
        } else {
            sent.add(s.id);
            page.ink(s.id, s.samples.toString());
        }
        askNext();
    }

    private void askNext() {
        Stroke<E> s = waiting.peek();
        if (s != null) page.ask(s.id, s.x, s.y);
    }

    static void append(StringBuilder b, float x, float y, long t, float p) {
        if (b.length() > 0) b.append(',');
        b.append('[').append(x).append(',').append(y).append(',').append(t).append(',').append(p).append(']');
    }
}
