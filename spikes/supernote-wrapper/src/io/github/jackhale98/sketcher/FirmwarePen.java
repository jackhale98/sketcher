package io.github.jackhale98.sketcher;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.view.MotionEvent;
import android.view.View;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.Collections;

/**
 * The Supernote firmware's pen-write ("PW") engine: its own stylus loop draws wet ink into a
 * bitmap over the host view and updates only the dirty rectangles of the E Ink panel, at the
 * speed of Supernote's Notes. Undocumented: reached by reflection through Ratta's
 * {@code View.getPWInterFace()} (controller {@code htfyun.penwrite.ctrl.PWCoreCtrl}). The setup
 * order follows AnimInk's SupernotePenEngine (MIT; see NOTICE.md): configure, enable, wait for the
 * write bitmap, then give it a transparent bitmap of the host's size and make it visible. Every
 * failure is reported through {@link #status}; the caller then draws the ink itself.
 */
final class FirmwarePen {
    private static final int READY_ATTEMPTS = 40;

    private final View host;
    private Object controller;
    private Object drawListener;
    private boolean enabled;
    private int generation;
    /** Union of the stroke rectangles the firmware has drawn and not yet cleared (host px). */
    private final Rect dirty = new Rect();
    String status = "Firmware pen: not tried";
    /** Strokes the firmware said it drew; strokes we had to hand it; strokes it took itself. */
    int drawEnds, forwardedStrokes, ownStrokes;

    String counts() {
        return "firmware drew " + drawEnds + " strokes (" + ownStrokes + " read by the firmware itself, "
                + forwardedStrokes + " handed to it)";
    }

    FirmwarePen(View host) {
        this.host = host;
    }

    /**
     * Turns firmware ink on inside {@code area} (host px). Returns false if the controller is
     * missing; otherwise finishes setting up once the firmware is ready and calls
     * {@code onFail} (on the UI thread) if that does not happen.
     */
    boolean enable(final Rect area, final int penWidth, final Runnable onFail) {
        try {
            connect();
            call("setDrawObjectPaintAntiAlias", new Class<?>[]{int.class}, 0);
            call("setOneWordDelayMs", new Class<?>[]{int.class}, 0);
            call("setPenColor", new Class<?>[]{int.class}, Color.BLACK);
            call("enableTouchDispatch", new Class<?>[]{int.class}, 1); // MotionEvents still reach us
            call("setPWEnabled", new Class<?>[]{boolean.class}, true);
            enabled = true;
            status = "Firmware pen: starting (" + controller.getClass().getName() + ")";
        } catch (Throwable e) {
            fail("enable", e);
            enabled = false;
            return false;
        }
        final int g = ++generation;
        prepare(g, 0, new Rect(area), penWidth, onFail);
        return true;
    }

    private void prepare(final int g, final int attempt, final Rect area, final int penWidth, final Runnable onFail) {
        if (g != generation || !enabled) return;
        boolean ready;
        try {
            ready = host.isAttachedToWindow() && host.getWidth() > 0
                    && call("getPureWriteBitmap", new Class<?>[0]) != null;
        } catch (Throwable e) {
            fail("getPureWriteBitmap", e);
            ready = false;
        }
        if (!ready) {
            if (attempt < READY_ATTEMPTS) {
                host.postDelayed(new Runnable() {
                    public void run() {
                        prepare(g, attempt + 1, area, penWidth, onFail);
                    }
                }, 50);
            } else {
                if (status.startsWith("Firmware pen: starting")) status = "Firmware pen: write bitmap never became ready";
                disable();
                onFail.run();
            }
            return;
        }
        try {
            call("rmAllWritableRects", new Class<?>[0]);
            call("addWritableRects", new Class<?>[]{java.util.List.class}, Collections.singletonList(area));
            // A transparent write bitmap: the firmware's wet ink shows over the web page.
            Bitmap blank = Bitmap.createBitmap(host.getWidth(), host.getHeight(), Bitmap.Config.ARGB_8888);
            call("clearContent", new Class<?>[]{Rect.class, boolean.class, boolean.class}, null, true, true);
            call("setPWBitmap", new Class<?>[]{Bitmap.class, Rect.class, Rect.class, boolean.class},
                    blank, null, null, true);
            call("setPWBitmapInVisible", new Class<?>[]{boolean.class}, false);
            call("setPenType", new Class<?>[]{int.class}, 1);
            call("setPenSettingWidth", new Class<?>[]{int.class}, penWidth);
            call("setPenColor", new Class<?>[]{int.class}, Color.BLACK);
            call("invalidateHost", new Class<?>[]{Rect.class}, (Object) null);
            status = "Firmware pen: on (" + controller.getClass().getName() + ", ready after "
                    + (attempt * 50) + " ms, width " + penWidth + ")";
        } catch (Throwable e) {
            fail("setup", e);
            disable();
            onFail.run();
        }
    }

    boolean enabled() {
        return enabled;
    }

    /** Whether the firmware is already drawing this stroke on its own input path. */
    boolean writing() {
        try {
            return enabled && Boolean.TRUE.equals(call("isCurrentWriting", new Class<?>[0]));
        } catch (Throwable e) {
            fail("isCurrentWriting", e);
            return false;
        }
    }

    /** Hands a pen event to the firmware renderer (when it is not taking input itself). */
    void forward(MotionEvent e) {
        if (!enabled) return;
        try {
            call("sendBackEvent", new Class<?>[]{MotionEvent.class, boolean.class}, e, false);
        } catch (Throwable t) {
            fail("sendBackEvent", t);
        }
    }

    /** Clears the firmware's wet ink where it drew (the web drawing now shows those strokes). */
    void clear() {
        if (controller == null) return;
        Rect r;
        synchronized (dirty) {
            r = dirty.isEmpty() ? null : new Rect(dirty);
            dirty.setEmpty();
        }
        try {
            call("clearContent", new Class<?>[]{Rect.class, boolean.class, boolean.class}, r, true, true);
        } catch (Throwable e) {
            fail("clearContent", e);
        }
    }

    void disable() {
        generation++;
        boolean was = enabled;
        enabled = false;
        if (controller == null) return;
        try {
            call("setPWEnabled", new Class<?>[]{boolean.class}, false);
            call("setPWBitmapInVisible", new Class<?>[]{boolean.class}, true);
            call("invalidateHost", new Class<?>[]{Rect.class}, (Object) null);
            if (was && status.startsWith("Firmware pen: on")) status = "Firmware pen: off";
        } catch (Throwable e) {
            fail("disable", e);
        }
    }

    private void connect() throws Exception {
        if (controller != null) return;
        Method get = View.class.getMethod("getPWInterFace"); // NoSuchMethodException off Supernote
        Object c = get.invoke(host);
        if (c == null) throw new IllegalStateException("no PW controller for this view");
        controller = c;
        Class<?> listener = Class.forName("android.view.EinkPWInterface$PWDrawEventWithPoint");
        drawListener = Proxy.newProxyInstance(host.getClass().getClassLoader(), new Class<?>[]{listener},
                new InvocationHandler() {
                    public Object invoke(Object proxy, Method m, Object[] args) {
                        if (m.getDeclaringClass() == Object.class) {
                            if (m.getName().equals("hashCode")) return System.identityHashCode(proxy);
                            if (m.getName().equals("equals")) return proxy == args[0];
                            return "SketcherPW";
                        }
                        // Stroke end: remember where the firmware drew, to clear just that later.
                        if ("onTouchDrawEnd".equals(m.getName()) && args != null && args.length >= 2
                                && args[1] instanceof Rect) {
                            synchronized (dirty) {
                                dirty.union((Rect) args[1]);
                                drawEnds++;
                            }
                        }
                        return null; // the stroke itself reaches us as MotionEvents
                    }
                });
        call("setDrawEventListener", new Class<?>[]{listener}, drawListener);
    }

    private Object call(String name, Class<?>[] sig, Object... args) throws Exception {
        return controller.getClass().getMethod(name, sig).invoke(controller, args);
    }

    private void fail(String what, Throwable e) {
        Throwable root = e.getCause() != null ? e.getCause() : e;
        status = "Firmware pen: " + what + " failed (" + root.getClass().getSimpleName()
                + (root.getMessage() != null ? ": " + root.getMessage() : "") + ")";
    }
}
