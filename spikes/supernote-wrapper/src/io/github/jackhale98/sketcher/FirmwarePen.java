package io.github.jackhale98.sketcher;

import android.graphics.Rect;
import android.view.MotionEvent;
import android.view.View;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.Collections;

/**
 * The Supernote firmware's pen-write ("PW") overlay: the firmware draws wet ink itself, at the
 * speed of Supernote's own Notes app, inside the rectangles we allow. Undocumented: reached by
 * reflection through Ratta's {@code View.getPWInterFace()}. Approach and method names learned
 * from AnimInk's SupernotePenEngine and MonoPaint's NativePen (both MIT; see NOTICE.md). Every
 * failure is reported through {@link #status} and the caller falls back to its own ink.
 */
final class FirmwarePen {
    private final View host;
    private Object controller;
    /** A do-nothing stroke-end listener: some firmware builds expect one before drawing. */
    private Object drawListener;
    private boolean enabled;
    String status = "Firmware pen: not tried";

    FirmwarePen(View host) {
        this.host = host;
    }

    /** Turns firmware ink on inside {@code area} (view px). False if the firmware refused. */
    boolean enable(Rect area, float widthPx) {
        try {
            connect();
            call("setPWEnabled", new Class<?>[]{boolean.class}, false);
            call("setPenStdWidth", new Class<?>[]{float.class}, widthPx);
            call("setPenColor", new Class<?>[]{int.class}, 0xFF000000);
            call("rmAllWritableRects", new Class<?>[0]);
            call("addWritableRects", new Class<?>[]{java.util.List.class}, Collections.singletonList(new Rect(area)));
            call("setPWBitmapInVisible", new Class<?>[]{boolean.class}, false);
            call("setLockUIWhenWriting", new Class<?>[]{boolean.class}, false);
            call("setPWEnabled", new Class<?>[]{boolean.class}, true);
            enabled = true;
            status = "Firmware pen: on (" + controller.getClass().getName() + ")";
            return true;
        } catch (Throwable e) {
            fail("enable", e);
            disable();
            return false;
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

    /** Clears the firmware's wet ink (the web drawing now shows the stroke). */
    void clear() {
        if (controller == null) return;
        try {
            call("clearContent", new Class<?>[]{Rect.class, boolean.class, boolean.class}, null, true, true);
        } catch (Throwable e) {
            fail("clearContent", e);
        }
    }

    void disable() {
        enabled = false;
        if (controller == null) return;
        try {
            call("setPWEnabled", new Class<?>[]{boolean.class}, false);
            call("setPWBitmapInVisible", new Class<?>[]{boolean.class}, true);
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
                        return null; // strokes reach us as MotionEvents; the bitmap is not needed
                    }
                });
        call("setDrawEventListener", new Class<?>[]{listener}, drawListener);
        call("enableTouchDispatch", new Class<?>[]{int.class}, 1); // keep MotionEvents coming to us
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
