package io.github.jackhale98.sketcher;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.os.SystemClock;
import android.util.SparseArray;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.WebView;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * Transparent layer over the WebView. A stylus stroke that starts on the drawing with the pen
 * tool chosen shows at once and is sent to the web app when it ends; the web app then draws it
 * too, and says so ({@link #done}), and the quick copy is dropped. Finger, eraser and hover
 * events, and pen strokes elsewhere (toolbars, panels), go to the WebView.
 *
 * Who draws the quick copy depends on the mode the web app sets: "firmware" (Supernote's own
 * pen overlay, {@link FirmwarePen}), "app" (this view draws it) or "off" (the browser draws as
 * usual, nothing here). If the firmware refuses, this view draws instead and says why.
 *
 * Where a pen-down lands is asked of the web app (asynchronously). Until it answers the stroke
 * is drawn and its events kept; if the answer is "not the drawing", the ink is cleared and the
 * kept events are handed to the WebView in order. {@link Strokes} keeps track of that.
 */
final class InkView extends View implements FirmwarePen.TouchSink, Strokes.Page<MotionEvent> {
    private final WebView web;
    private final FirmwarePen firmware;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float density;
    private boolean enabled;
    /** Firmware ink is drawing (else this view draws). */
    private boolean useFirmware;
    private String asked = "off";
    private float widthCss = 2;
    private final android.graphics.Rect area = new android.graphics.Rect();
    /** Hand this stroke's events to the firmware renderer ourselves. */
    private boolean forwarding;
    /** This stroke as the view saw it, and as the firmware's touch listener reported it. */
    private int viewMoves, viewUps, pwEvents;
    private float downX, downY, pwX = Float.NaN, pwY = Float.NaN;
    private StringBuilder pwSamples = new StringBuilder();
    private int pwPoints;
    /** pwSamples began at a pen-down and no stroke has ended since. */
    private boolean pwFresh;
    private boolean pwEnded;
    private String lastStroke = "";

    private final Strokes<MotionEvent> strokes = new Strokes<>(this);
    /** The WebView takes the rest of this gesture. */
    private boolean passing;
    private int pointerId = -1;
    private int strokeId;
    private Path path;
    /** Strokes drawn here that the web app has not drawn yet. */
    private final SparseArray<Path> shown = new SparseArray<>();

    /** Input event time to the end of the frame that draws it (ms), recent strokes only. */
    private final float[] lag = new float[2000];
    private int lagCount, lagNext;
    private long lastEventTime = -1;

    InkView(Context c, WebView web) {
        super(c);
        this.web = web;
        firmware = new FirmwarePen(this, this);
        density = c.getResources().getDisplayMetrics().density;
        paint.setColor(Color.BLACK);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
    }

    /** From the web app: mode "firmware", "app" or "off"; ink width and drawing area in CSS px. */
    void setInk(String mode, float widthCssPx, float left, float top, float right, float bottom) {
        asked = mode;
        widthCss = Math.max(1, widthCssPx);
        area.set(Math.round(left * density), Math.round(top * density), Math.round(right * density),
                Math.round(bottom * density));
        apply();
    }

    /** Again after the window regains focus: the firmware can drop our pen settings then. */
    void apply() {
        enabled = !"off".equals(asked);
        paint.setStrokeWidth(widthCss * density);
        boolean wantFirmware = "firmware".equals(asked) && !area.isEmpty();
        useFirmware = wantFirmware && firmware.enable(area, widthCss * density, new Runnable() {
            public void run() {
                useFirmware = false; // the firmware never got ready: draw the ink here instead
            }
        });
        if (!useFirmware && firmware.enabled()) firmware.disable();
    }

    void done(int id) {
        strokes.done(id);
        undraw(id);
    }

    /** The page is starting afresh: it knows nothing of the strokes here. */
    void reset() {
        strokes.reset();
        passing = false;
        shown.clear();
        clearFirmware();
        invalidate();
    }

    /** Takes the quick copy of a stroke away. */
    private void undraw(int id) {
        shown.remove(id);
        clearFirmware();
        invalidate();
    }

    /** The firmware clears all its ink at once, so only when the page shows every stroke of it. */
    private void clearFirmware() {
        if (useFirmware && strokes.idle()) firmware.clear();
    }

    String stats() {
        float[] v;
        synchronized (lag) {
            v = Arrays.copyOf(lag, lagCount);
        }
        String head = "Mode: " + asked + (useFirmware ? " (firmware drawing)" : enabled ? " (app drawing)" : "")
                + ". " + firmware.status + "; " + firmware.counts() + ". " + (lastStroke.isEmpty() ? "" : lastStroke + ". ");
        if (v.length == 0) return head + "No strokes yet.";
        Arrays.sort(v);
        return head + String.format(Locale.ROOT,
                "App-drawn ink: input to drawn frame median %.0f ms, 95%% %.0f ms (%d samples; the E Ink refresh comes after).",
                v[v.length / 2], v[(int) Math.min(v.length - 1, Math.floor(v.length * 0.95))], v.length);
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        int action = e.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            passing = false;
            if (!enabled || e.getToolType(0) != MotionEvent.TOOL_TYPE_STYLUS)
                return false; // the WebView below takes the gesture
            if (strokeId > 0) note(); // the previous stroke as it stood, even with no lift seen
            takeFirmwarePoints(); // and with all of it that is known
            pointerId = e.getPointerId(0);
            strokeId = strokes.begin(e.getX(), e.getY(), MotionEvent.obtain(e));
            path = new Path();
            path.moveTo(e.getX(), e.getY());
            add(e, 0);
            viewMoves = 0;
            viewUps = 0;
            downX = e.getX();
            downY = e.getY();
            if (useFirmware) {
                // Build 9: the firmware said "already writing" at nearly every pen-down yet drew
                // nothing, so every stroke is now handed to it; the flag is only counted.
                if (firmware.writing()) firmware.writingAtDown++;
                forwarding = true;
                firmware.forwardedStrokes++;
                firmware.forward(e);
            } else {
                shown.put(strokeId, path);
                invalidate();
            }
            return true;
        }
        if (passing) {
            web.dispatchTouchEvent(e);
            if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) passing = false;
            return true;
        }
        // A stroke that already ended (its finger is still down) needs nothing more.
        if (!strokes.drawing()) return true;
        if (strokes.keeps()) strokes.keep(MotionEvent.obtain(e));
        if (useFirmware && forwarding) firmware.forward(e);
        if (action == MotionEvent.ACTION_CANCEL) {
            takeFirmwarePoints();
            pwFresh = false;
            strokes.cancel();
            return true;
        }
        int i = e.findPointerIndex(pointerId);
        if (i < 0) return true;
        if (action == MotionEvent.ACTION_MOVE) viewMoves++;
        if (action == MotionEvent.ACTION_UP) viewUps++;
        if (action == MotionEvent.ACTION_MOVE || action == MotionEvent.ACTION_UP
                || (action == MotionEvent.ACTION_POINTER_UP && e.getActionIndex() == i)) {
            for (int h = 0; h < e.getHistorySize(); h++) {
                path.lineTo(e.getHistoricalX(i, h), e.getHistoricalY(i, h));
                strokes.sample(e.getHistoricalX(i, h), e.getHistoricalY(i, h), e.getHistoricalEventTime(h),
                        e.getHistoricalPressure(i, h));
            }
            path.lineTo(e.getX(i), e.getY(i));
            add(e, i);
            if (!useFirmware) {
                lastEventTime = e.getEventTime();
                invalidate();
            }
        }
        if (action == MotionEvent.ACTION_UP
                || (action == MotionEvent.ACTION_POINTER_UP && e.getActionIndex() == i)) {
            note();
            pwFresh = false;
            strokes.end();
        }
        return true;
    }

    /** Pen events the firmware consumed (from its own thread). */
    @Override
    public void firmwareTouch(final MotionEvent e) {
        post(new Runnable() {
            public void run() {
                onFirmwareTouch(e);
                e.recycle();
            }
        });
    }

    private void onFirmwareTouch(MotionEvent e) {
        int a = e.getActionMasked();
        if (a == MotionEvent.ACTION_DOWN) {
            pwEvents = 0;
            pwEnded = false;
            pwSamples = new StringBuilder();
            pwPoints = 0;
            pwFresh = true;
            pwX = e.getX();
            pwY = e.getY();
        }
        pwEvents++;
        for (int h = 0; h < e.getHistorySize(); h++)
            Strokes.append(pwSamples, e.getHistoricalX(0, h), e.getHistoricalY(0, h),
                    e.getHistoricalEventTime(h), e.getHistoricalPressure(0, h));
        Strokes.append(pwSamples, e.getX(), e.getY(), e.getEventTime(), e.getPressure());
        pwPoints += e.getHistorySize() + 1;
        if (a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) {
            pwEnded = true;
            note();
            if (useFirmware && a == MotionEvent.ACTION_UP && strokes.drawing() && viewMoves == 0) {
                strokes.replace(pwSamples, pwPoints); // the view saw only the pen-down
                pwFresh = false;
                strokes.end();
            }
        }
    }

    /** A stroke ending without the firmware's lift: if the view saw only the pen-down, use what
     *  the firmware has reported of this one so far. */
    private void takeFirmwarePoints() {
        if (useFirmware && viewMoves == 0 && pwFresh && pwPoints > 1) strokes.replace(pwSamples, pwPoints);
    }

    private void note() {
        lastStroke = String.format(Locale.ROOT,
                "Last stroke: view down at %.0f,%.0f, %d moves, %d ups; firmware touch events %d (first at %.0f,%.0f)%s",
                downX, downY, viewMoves, viewUps, pwEvents, pwX, pwY, pwEnded ? "" : ", no lift yet");
    }

    private void add(MotionEvent e, int i) {
        strokes.sample(e.getX(i), e.getY(i), e.getEventTime(), e.getPressure(i));
    }

    // Strokes.Page: the web app's side of a stroke.

    @Override
    public void ask(final int id, float x, float y) {
        String js = String.format(Locale.ROOT,
                "!!(window.__sketcherHit && window.__sketcherHit(%f, %f))", x, y);
        web.evaluateJavascript(js, new android.webkit.ValueCallback<String>() {
            public void onReceiveValue(String v) {
                strokes.answer(id, "true".equals(v));
            }
        });
    }

    @Override
    public void ink(int id, String samples) {
        web.evaluateJavascript("window.__sketcherInk && window.__sketcherInk({\"id\":" + id + ",\"samples\":["
                + samples + "]})", null);
    }

    @Override
    public void pass(int id, List<MotionEvent> events, boolean live) {
        undraw(id);
        passing = live;
        for (MotionEvent k : events) {
            web.dispatchTouchEvent(k);
            k.recycle();
        }
    }

    @Override
    public void drop(int id) {
        undraw(id);
    }

    @Override
    protected void onDraw(Canvas c) {
        for (int k = 0; k < shown.size(); k++) c.drawPath(shown.valueAt(k), paint);
        if (lastEventTime >= 0) {
            // Measured when this frame is drawn; the panel refresh follows.
            float ms = SystemClock.uptimeMillis() - lastEventTime;
            synchronized (lag) {
                lag[lagNext] = ms;
                lagNext = (lagNext + 1) % lag.length;
                lagCount = Math.min(lagCount + 1, lag.length);
            }
            lastEventTime = -1;
        }
    }
}
