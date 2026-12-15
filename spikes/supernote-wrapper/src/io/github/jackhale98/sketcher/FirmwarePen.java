package io.github.jackhale98.sketcher;

import android.graphics.Color;
import android.graphics.Rect;
import android.view.MotionEvent;
import android.view.View;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.Collections;
import java.util.Map;
import java.util.TreeMap;

/**
 * The Supernote firmware's pen-write ("PW") engine: its own stylus loop draws wet ink over the
 * host view and updates only the dirty rectangles of the E Ink panel, at the speed of Supernote's
 * Notes. Undocumented: reached by reflection through Ratta's {@code View.getPWInterFace()}
 * (controller {@code htfyun.penwrite.ctrl.PWCoreCtrl}).
 *
 * The call order follows MonoPaint's NativePen "native ink" configuration, which shows strokes
 * on a Manta (MIT; see NOTICE.md): listeners and touch dispatch once; then, with PW off, pen type
 * 2, base width in px, black, the writable area, overlay visible, UI not locked, the view's own
 * E Ink mode reset, and PW on. The firmware's touch listener reports the pen events it consumes,
 * so the stroke can still reach the web app when the view gets only the pen-down.
 * Every step's result is kept in {@link #diag} for the settings line.
 */
final class FirmwarePen {
    interface TouchSink {
        /** A pen event the firmware consumed (any thread; the event is a copy the sink owns). */
        void firmwareTouch(MotionEvent e);
    }

    private static final int READY_ATTEMPTS = 40;

    private final View host;
    private final TouchSink sink;
    private Object controller;
    private Object drawListener;
    private Object touchListener;
    private boolean enabled;
    private int generation;
    /** Union of the stroke rectangles the firmware has drawn and not yet cleared (host px). */
    private final Rect dirty = new Rect();
    String status = "Firmware pen: not tried";
    /** Setup readbacks, for the settings line. */
    String diag = "";
    /** Callbacks the firmware made, by name. */
    private final Map<String, Integer> callbacks = new TreeMap<>();
    int drawEnds, forwardedStrokes, ownStrokes;

    FirmwarePen(View host, TouchSink sink) {
        this.host = host;
        this.sink = sink;
    }

    String counts() {
        String names;
        synchronized (callbacks) {
            names = callbacks.isEmpty() ? "none" : callbacks.toString();
        }
        return "firmware drew " + drawEnds + " strokes (" + ownStrokes + " read by the firmware itself, "
                + forwardedStrokes + " handed to it); callbacks " + names + (diag.isEmpty() ? "" : "; setup " + diag);
    }

    /**
     * Turns firmware ink on inside {@code area} (host px) once the window has focus. Returns false
     * if the controller is missing; calls {@code onFail} (UI thread) if setup fails later.
     */
    boolean enable(final Rect area, final float widthPx, final Runnable onFail) {
        try {
            connect();
            enabled = true;
            status = "Firmware pen: starting (" + controller.getClass().getName() + ")";
        } catch (Throwable e) {
            fail("connect", e);
            enabled = false;
            return false;
        }
        final int g = ++generation;
        prepare(g, 0, new Rect(area), widthPx, onFail);
        return true;
    }

    private void prepare(final int g, final int attempt, final Rect area, final float widthPx, final Runnable onFail) {
        if (g != generation || !enabled) return;
        if (!(host.isAttachedToWindow() && host.hasWindowFocus() && host.getWidth() > 0)) {
            if (attempt < READY_ATTEMPTS) {
                host.postDelayed(new Runnable() {
                    public void run() {
                        prepare(g, attempt + 1, area, widthPx, onFail);
                    }
                }, 50);
            } else {
                status = "Firmware pen: the window never had focus";
                disable();
                onFail.run();
            }
            return;
        }
        try {
            StringBuilder d = new StringBuilder();
            call("setPWEnabled", new Class<?>[]{boolean.class}, false);
            call("setDrawEventListener", new Class<?>[]{listenerType()}, drawListener);
            call("setPenType", new Class<?>[]{int.class}, 2);
            Object before = call("getPenStdWidth", new Class<?>[0]);
            call("setPenStdWidth", new Class<?>[]{float.class}, widthPx);
            Object after = call("getPenStdWidth", new Class<?>[0]);
            d.append("width ").append(before).append("→").append(after);
            Object color = call("setPenColor", new Class<?>[]{int.class}, Color.BLACK);
            d.append(", colour ").append(color instanceof Number ? Integer.toHexString(((Number) color).intValue()) : color);
            call("rmAllWritableRects", new Class<?>[0]);
            Object accepted = call("addWritableRects", new Class<?>[]{java.util.List.class},
                    Collections.singletonList(area));
            d.append(", area ").append(area.toShortString()).append(" accepted ").append(accepted);
            call("setPWBitmapInVisible", new Class<?>[]{boolean.class}, false);
            call("setLockUIWhenWriting", new Class<?>[]{boolean.class}, false);
            try {
                View.class.getMethod("resetEinkUpdateMode").invoke(host);
                d.append(", eink mode reset");
            } catch (Throwable e) {
                d.append(", eink mode reset failed (").append(e.getClass().getSimpleName()).append(')');
            }
            call("setPWEnabled", new Class<?>[]{boolean.class}, true);
            Object bitmap = call("getPureWriteBitmap", new Class<?>[0]);
            d.append(", write bitmap ").append(bitmap == null ? "none" : "yes");
            int[] at = new int[2];
            host.getLocationOnScreen(at);
            d.append(", view at ").append(at[0]).append(',').append(at[1]).append(' ')
                    .append(host.getWidth()).append('x').append(host.getHeight())
                    .append(", rotation ").append(host.getDisplay() == null ? "?" : host.getDisplay().getRotation());
            diag = d.toString();
            status = "Firmware pen: on (" + controller.getClass().getName() + ")";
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
            if (was && status.startsWith("Firmware pen: on")) status = "Firmware pen: off";
        } catch (Throwable e) {
            fail("disable", e);
        }
    }

    private static Class<?> listenerType() throws ClassNotFoundException {
        return Class.forName("android.view.EinkPWInterface$PWDrawEventWithPoint");
    }

    private void count(String name) {
        synchronized (callbacks) {
            Integer n = callbacks.get(name);
            callbacks.put(name, n == null ? 1 : n + 1);
        }
    }

    private void connect() throws Exception {
        if (controller != null) return;
        Method get = View.class.getMethod("getPWInterFace"); // NoSuchMethodException off Supernote
        Object c = get.invoke(host);
        if (c == null) throw new IllegalStateException("no PW controller for this view");
        controller = c;
        drawListener = Proxy.newProxyInstance(host.getClass().getClassLoader(), new Class<?>[]{listenerType()},
                new InvocationHandler() {
                    public Object invoke(Object proxy, Method m, Object[] args) {
                        if (m.getDeclaringClass() == Object.class) return objectMethod(proxy, m, args, "SketcherPW");
                        count(m.getName());
                        // Stroke end: remember where the firmware drew, to clear just that later.
                        if ("onTouchDrawEnd".equals(m.getName()) && args != null && args.length >= 2
                                && args[1] instanceof Rect) {
                            synchronized (dirty) {
                                dirty.union((Rect) args[1]);
                                drawEnds++;
                            }
                        }
                        return null;
                    }
                });
        call("setDrawEventListener", new Class<?>[]{listenerType()}, drawListener);
        try {
            Class<?> touchType = Class.forName("android.view.EinkPWInterface$PWTouchEventListener");
            touchListener = Proxy.newProxyInstance(host.getClass().getClassLoader(), new Class<?>[]{touchType},
                    new InvocationHandler() {
                        public Object invoke(Object proxy, Method m, Object[] args) {
                            if (m.getDeclaringClass() == Object.class) return objectMethod(proxy, m, args, "SketcherPWTouch");
                            count(m.getName());
                            if ("onPwTouchEvent".equals(m.getName()) && args != null && args.length > 0
                                    && args[0] instanceof MotionEvent) {
                                sink.firmwareTouch(MotionEvent.obtain((MotionEvent) args[0]));
                            }
                            return null;
                        }
                    });
            call("setPWTouchEventListener", new Class<?>[]{touchType}, touchListener);
        } catch (Throwable e) {
            fail("touch listener", e);
        }
        call("setDrawObjectPaintAntiAlias", new Class<?>[]{int.class}, 0);
        call("setOneWordDelayMs", new Class<?>[]{int.class}, 0);
        call("disablePenErase", new Class<?>[]{boolean.class}, false);
        call("enableTouchDispatch", new Class<?>[]{int.class}, 1); // MotionEvents still reach the view
    }

    private static Object objectMethod(Object proxy, Method m, Object[] args, String name) {
        if (m.getName().equals("hashCode")) return System.identityHashCode(proxy);
        if (m.getName().equals("equals")) return proxy == args[0];
        return name;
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
