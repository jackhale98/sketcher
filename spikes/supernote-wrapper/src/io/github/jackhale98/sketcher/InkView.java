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

import java.util.ArrayList;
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
 * kept events are handed to the WebView in order.
 */
final class InkView extends View implements FirmwarePen.TouchSink {
    private static final int IDLE = 0, PENDING = 1, INK = 2, PASS = 3;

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
    private boolean pwEnded;
    private String lastStroke = "";

    private int mode = IDLE;
    private int pointerId = -1;
    private boolean ended;
    private int nextId = 1;
    private int strokeId;
    private Path path;
    private StringBuilder samples;
    private final List<MotionEvent> kept = new ArrayList<>();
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
        shown.remove(id);
        if (useFirmware && mode == IDLE) firmware.clear();
        invalidate();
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
            clearKept();
            if (!enabled || e.getToolType(0) != MotionEvent.TOOL_TYPE_STYLUS) {
                mode = IDLE;
                return false; // the WebView below takes the gesture
            }
            if (strokeId > 0) note(); // the previous stroke as it stood, even with no lift seen
            mode = PENDING;
            ended = false;
            pointerId = e.getPointerId(0);
            strokeId = nextId++;
            path = new Path();
            path.moveTo(e.getX(), e.getY());
            samples = new StringBuilder();
            kept.add(MotionEvent.obtain(e));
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
            askWeb(strokeId, e.getX(), e.getY());
            return true;
        }
        if (mode == PASS) {
            web.dispatchTouchEvent(e);
            if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) mode = IDLE;
            return true;
        }
        if (mode != PENDING && mode != INK) return false;
        if (mode == PENDING) kept.add(MotionEvent.obtain(e));
        if (useFirmware && forwarding) firmware.forward(e);
        if (action == MotionEvent.ACTION_CANCEL) {
            if (useFirmware) firmware.clear();
            shown.remove(strokeId);
            mode = IDLE;
            clearKept();
            invalidate();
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
                sample(e.getHistoricalX(i, h), e.getHistoricalY(i, h), e.getHistoricalEventTime(h),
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
            if (!ended) {
                ended = true;
                if (mode == INK) send();
            }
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
            pwX = e.getX();
            pwY = e.getY();
        }
        pwEvents++;
        for (int h = 0; h < e.getHistorySize(); h++)
            append(pwSamples, e.getHistoricalX(0, h), e.getHistoricalY(0, h), e.getHistoricalEventTime(h),
                    e.getHistoricalPressure(0, h));
        append(pwSamples, e.getX(), e.getY(), e.getEventTime(), e.getPressure());
        if (a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) {
            pwEnded = true;
            note();
            // The view saw only the pen-down: the firmware kept the rest, so use its points.
            if (useFirmware && a == MotionEvent.ACTION_UP && (mode == PENDING || mode == INK) && !ended
                    && viewMoves == 0) {
                samples = pwSamples;
                ended = true;
                if (mode == INK) send();
            }
        }
    }

    private void note() {
        lastStroke = String.format(Locale.ROOT,
                "Last stroke: view down at %.0f,%.0f, %d moves, %d ups; firmware touch events %d (first at %.0f,%.0f)%s",
                downX, downY, viewMoves, viewUps, pwEvents, pwX, pwY, pwEnded ? "" : ", no lift yet");
    }

    private void add(MotionEvent e, int i) {
        sample(e.getX(i), e.getY(i), e.getEventTime(), e.getPressure(i));
    }

    private void sample(float x, float y, long t, float p) {
        append(samples, x, y, t, p);
    }

    private static void append(StringBuilder b, float x, float y, long t, float p) {
        if (b.length() > 0) b.append(',');
        b.append('[').append(x).append(',').append(y).append(',').append(t).append(',').append(p).append(']');
    }

    private void askWeb(final int id, float x, float y) {
        String js = String.format(Locale.ROOT,
                "!!(window.__sketcherHit && window.__sketcherHit(%f, %f))", x, y);
        web.evaluateJavascript(js, new android.webkit.ValueCallback<String>() {
            public void onReceiveValue(String v) {
                if (id != strokeId || mode != PENDING) return;
                if ("true".equals(v)) {
                    mode = INK;
                    clearKept();
                    if (ended) send();
                } else {
                    shown.remove(id);
                    if (useFirmware) firmware.clear();
                    invalidate();
                    mode = ended ? IDLE : PASS;
                    for (MotionEvent k : kept) web.dispatchTouchEvent(k);
                    clearKept();
                }
            }
        });
    }

    private void send() {
        String js = "window.__sketcherInk && window.__sketcherInk({\"id\":" + strokeId + ",\"samples\":["
                + samples + "]})";
        web.evaluateJavascript(js, null);
        mode = IDLE;
    }

    private void clearKept() {
        for (MotionEvent k : kept) k.recycle();
        kept.clear();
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
