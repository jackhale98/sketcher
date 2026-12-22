package io.github.jackhale98.sketcher;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Tests of the wrapper's plain Java parts, run by build.sh on the JDK (no Android, no libraries). */
public final class WrapperTest {
    /** A page whose answers wait until it is no longer busy. */
    private static final class FakePage implements Strokes.Page<String> {
        final ArrayDeque<int[]> asked = new ArrayDeque<>();
        final List<String> log = new ArrayList<>();
        /** Pen-downs left of this x are on a toolbar. */
        float toolbar = 0;
        Strokes<String> strokes;

        public void ask(int id, float x, float y) {
            asked.add(new int[] {id, x >= toolbar ? 1 : 0});
        }

        public void ink(int id, String samples) {
            log.add("ink " + id + " points " + (samples.split("\\[").length - 1));
        }

        public void pass(int id, List<String> events, boolean live) {
            log.add("pass " + id + " " + events + (live ? " live" : ""));
        }

        public void drop(int id) {
            log.add("drop " + id);
        }

        void answerAll() {
            while (!asked.isEmpty()) {
                int[] a = asked.poll();
                strokes.answer(a[0], a[1] == 1);
            }
        }
    }

    private static FakePage page() {
        FakePage p = new FakePage();
        p.strokes = new Strokes<>(p);
        return p;
    }

    private static void draw(Strokes<String> s, float x, int points, boolean lift) {
        s.begin(x, 5, "down");
        s.sample(x, 5, 0, .3f);
        for (int i = 1; i < points; i++) {
            s.keep("move");
            s.sample(x + i, 5, i, .3f);
        }
        if (lift) {
            s.keep("up");
            s.end();
        }
    }

    private static void eq(String what, Object want, Object got) {
        if (!want.equals(got)) throw new AssertionError(what + "\n  expected " + want + "\n  got      " + got);
        System.out.println("ok " + what);
    }

    public static void main(String[] args) {
        FakePage p = page();
        for (int i = 0; i < 5; i++) draw(p.strokes, 10, 3 + i, true);
        eq("a busy page is asked about one stroke at a time", 1, p.asked.size());
        p.answerAll();
        eq("strokes drawn while the page is busy all arrive, in order", Arrays.asList("ink 1 points 3",
                "ink 2 points 4", "ink 3 points 5", "ink 4 points 6", "ink 5 points 7"), p.log);
        for (int id = 1; id <= 4; id++) p.strokes.done(id);
        eq("quick copies stay while a stroke is not shown", false, p.strokes.idle());
        p.strokes.done(5);
        eq("and go once all are", true, p.strokes.idle());

        p = page();
        p.toolbar = 100;
        draw(p.strokes, 10, 2, true);
        draw(p.strokes, 200, 4, true);
        p.answerAll();
        eq("a toolbar tap goes to the page before the stroke after it",
                Arrays.asList("pass 1 [down, move, up]", "ink 2 points 4"), p.log);

        p = page();
        p.toolbar = 100;
        draw(p.strokes, 10, 3, false);
        eq("a stroke is ours until the page answers", true, p.strokes.drawing());
        p.answerAll();
        eq("then the page takes the rest", false, p.strokes.drawing());
        eq("with what was kept", Arrays.asList("pass 1 [down, move, move] live"), p.log);

        p = page();
        draw(p.strokes, 10, 6, false);
        p.answerAll();
        eq("nothing is sent before the pen lifts", new ArrayList<String>(), p.log);
        p.strokes.cancel();
        eq("a stroke Android cancels is kept", Arrays.asList("ink 1 points 6"), p.log);
        draw(p.strokes, 10, 1, false);
        p.answerAll();
        p.strokes.cancel();
        eq("a cancelled touch that never moved is not ink", "drop 2", p.log.get(1));
        p.strokes.done(1);
        eq("and leaves nothing waiting", true, p.strokes.idle());

        p = page();
        draw(p.strokes, 10, 1, false);
        p.strokes.cancel();
        p.answerAll();
        eq("also when the page answers after the cancel", Arrays.asList("drop 1"), p.log);
        eq("with nothing waiting", true, p.strokes.idle());

        p = page();
        draw(p.strokes, 10, 4, false);
        draw(p.strokes, 20, 3, true);
        p.answerAll();
        eq("a stroke whose lift was never seen ends at the next pen-down",
                Arrays.asList("ink 1 points 4", "ink 2 points 3"), p.log);

        p = page();
        draw(p.strokes, 10, 3, true);
        int[] old = p.asked.poll();
        p.strokes.reset();
        draw(p.strokes, 10, 3, true);
        p.strokes.answer(old[0], true);
        eq("an answer from before a reload is not taken for a new stroke", new ArrayList<String>(), p.log);
        p.answerAll();
        eq("which gets its own", Arrays.asList("ink 2 points 3"), p.log);

        eq("a name has no folders or odd characters", "a b.svg", FileNames.safe("a/b.svg"));
        eq("and is never hidden or empty", "Sketch.json", FileNames.safe(".json"));
        final Set<String> taken = new HashSet<>(Arrays.asList("Arm.mechsketch.json", "Arm (2).mechsketch.json", "v1.2.pdf"));
        FileNames.Free free = new FileNames.Free() {
            public boolean mayUse(String n) {
                return !taken.contains(n);
            }
        };
        eq("a free name is used as it is", "Leg.svg", FileNames.pick("Leg.svg", free));
        eq("a taken project name gets the next number", "Arm (3).mechsketch.json",
                FileNames.pick("Arm.mechsketch.json", free));
        eq("before the ending only", "v1.2 (2).pdf", FileNames.pick("v1.2.pdf", free));
    }
}
