package io.github.jackhale98.sketcher;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.view.Gravity;
import android.webkit.RenderProcessGoneDetail;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;

/**
 * The Supernote app (ADR-010 option 2): the deployed web app in a WebView, with {@link InkView} on top.
 * With the pen tool chosen, the stylus draws on InkView (no browser delay) and each finished
 * stroke goes to the web app's input router. Everything else reaches the WebView unchanged.
 */
public class MainActivity extends Activity {
    static final String APP_URL = "https://jackhale98.github.io/sketcher/";
    private static final int PICK_FILE = 1;

    private WebView web;
    private InkView ink;
    private final DeviceFiles files = new DeviceFiles(this);
    private ValueCallback<Uri[]> pendingFiles;
    /** Status over the page until it loads: what is happening, or what went wrong. */
    private TextView status;
    private LinearLayout statusPage;
    private Button retry;
    private FrameLayout root;
    private final ViewGroup.LayoutParams fill = new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        final File crash = new File(getFilesDir(), "last-crash.txt");
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            public void uncaughtException(Thread t, Throwable e) {
                try (FileOutputStream out = new FileOutputStream(crash)) {
                    StringWriter w = new StringWriter();
                    e.printStackTrace(new PrintWriter(w));
                    out.write(w.toString().getBytes("UTF-8"));
                } catch (Exception ignored) {
                    // nothing more to do while crashing
                }
                if (previous != null) previous.uncaughtException(t, e);
            }
        });
        status = new TextView(this);
        status.setTextColor(Color.BLACK);
        status.setBackgroundColor(Color.WHITE);
        status.setTextSize(18);
        status.setPadding(48, 48, 48, 48);
        status.setGravity(Gravity.CENTER);
        status.setMovementMethod(new android.text.method.ScrollingMovementMethod());
        String last = readAndDelete(crash);
        status.setText((last != null ? "The app crashed last time:\n\n" + last + "\n\n" : "")
                + "Loading " + APP_URL + "\n" + webViewVersion());
        // Status first, so a failure below is shown rather than closing the app.
        retry = new Button(this);
        retry.setText("Try again");
        retry.setVisibility(View.GONE);
        retry.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                if (web == null) {
                    recreate();
                    return;
                }
                status.setText("Loading " + APP_URL + "\n" + webViewVersion());
                retry.setVisibility(View.GONE);
                web.loadUrl(APP_URL);
            }
        });
        statusPage = new LinearLayout(this);
        statusPage.setOrientation(LinearLayout.VERTICAL);
        statusPage.setBackgroundColor(Color.WHITE);
        statusPage.setClickable(true); // touches do not reach the page behind
        statusPage.addView(status, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        at.gravity = Gravity.CENTER_HORIZONTAL;
        at.bottomMargin = 96;
        statusPage.addView(retry, at);
        root = new FrameLayout(this);
        root.addView(statusPage, fill);
        setContentView(root);
        try {
            // Only a build marked debuggable can be inspected over USB.
            WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
            web = new WebView(this);
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setTextZoom(100);
            s.setMediaPlaybackRequiresUserGesture(true);
            web.setWebViewClient(new WebViewClient() {
                /** This load failed: its "finished" must not uncover the browser's error page. */
                private boolean failed;

                @Override
                public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
                    failed = false;
                    ink.reset();
                }

                @Override
                public void onPageFinished(WebView v, String url) {
                    if (!failed) statusPage.setVisibility(View.GONE);
                }

                @Override
                public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                    // Android stopped the page (usually for memory). Unhandled, the app would crash.
                    ink.setInk("off", 0, 0, 0, 0, 0);
                    ink.reset();
                    root.removeView(ink);
                    root.removeView(web);
                    web.destroy();
                    web = null;
                    ink = null;
                    showProblem("The page stopped" + (d.didCrash() ? "" : ": the Supernote ran low on memory")
                            + ".\n\nSaved sketches are still here.");
                    return true;
                }

                @Override
                public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                    if (!r.isForMainFrame()) return;
                    failed = true;
                    showProblem("Could not load " + r.getUrl() + "\n\n" + e.getDescription() + " (" + e.getErrorCode()
                            + ")\n\nThe first start needs Wi-Fi; after that the app works offline.");
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                    Uri u = r.getUrl();
                    if (u.toString().startsWith(APP_URL)) return false;
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, u));
                    } catch (RuntimeException e) {
                        // no app for the link: stay put
                    }
                    return true;
                }
            });
            web.setWebChromeClient(new WebChromeClient() {
                @Override
                public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                    if (pendingFiles != null) pendingFiles.onReceiveValue(null);
                    pendingFiles = cb;
                    try {
                        startActivityForResult(p.createIntent(), PICK_FILE);
                    } catch (RuntimeException e) {
                        pendingFiles = null;
                        return false;
                    }
                    return true;
                }
            });

            ink = new InkView(this, web);
            web.addJavascriptInterface(new Bridge(), "SketcherNative");

            root.addView(web, 0, fill);
            root.addView(ink, 1, fill);

            Uri asked = getIntent().getData();
            if (state == null || web.restoreState(state) == null) web.loadUrl(asked != null && asked.toString().startsWith(APP_URL) ? asked.toString() : APP_URL);
        } catch (Throwable e) {
            StringWriter w = new StringWriter();
            e.printStackTrace(new PrintWriter(w));
            status.setGravity(Gravity.START);
            status.setTextSize(14);
            status.setText("Could not start the web view.\n" + webViewVersion() + "\n\n" + w);
        }
    }

    /** Over the page: what went wrong, with a way to try again. */
    private void showProblem(String text) {
        status.setText(text + "\n" + webViewVersion());
        retry.setVisibility(View.VISIBLE);
        statusPage.setVisibility(View.VISIBLE);
    }

    private static String readAndDelete(File f) {
        if (!f.exists()) return null;
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) Math.min(f.length(), 4000)];
            int n = in.read(b);
            return n > 0 ? new String(b, 0, n, "UTF-8") : null;
        } catch (Exception e) {
            return null;
        } finally {
            f.delete();
        }
    }

    private static String webViewVersion() {
        try {
            PackageInfo p = WebView.getCurrentWebViewPackage();
            return p == null ? "No WebView found on this device" : "WebView: " + p.packageName + " " + p.versionName;
        } catch (Throwable e) {
            return "WebView: unknown (" + e + ")";
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == PICK_FILE && pendingFiles != null) {
            pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            pendingFiles = null;
            return;
        }
        super.onActivityResult(request, result, data);
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        files.answered(request, results);
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            root.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus && ink != null) ink.apply();
    }

    /** Back closes what is open in the page (apps/web/src/lib/back.ts); with nothing open, it leaves. */
    @Override
    public void onBackPressed() {
        if (web == null || statusPage.getVisibility() == View.VISIBLE) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript("!!(window.__sketcherBack && window.__sketcherBack())", new ValueCallback<String>() {
            public void onReceiveValue(String closed) {
                if (!"true".equals(closed) && !isFinishing()) MainActivity.super.onBackPressed();
            }
        });
    }

    /** Called from the web app (apps/web/src/lib/native-ink.ts), on a binder thread. */
    final class Bridge {
        @JavascriptInterface
        public void setInk(final String mode, final double widthCssPx, final double left, final double top,
                           final double right, final double bottom) {
            runOnUiThread(new Runnable() {
                public void run() {
                    if (ink != null) ink.setInk(mode, (float) widthCssPx, (float) left, (float) top, (float) right, (float) bottom);
                }
            });
        }

        @JavascriptInterface
        public void inkDone(final int id) {
            runOnUiThread(new Runnable() {
                public void run() {
                    if (ink != null) ink.done(id);
                }
            });
        }

        @JavascriptInterface
        public String stats() {
            InkView v = ink; // read once: this is a binder thread
            return v == null ? "" : v.stats();
        }

        /** Project files (apps/web/src/lib/native-files.ts): answers are JSON text. */
        @JavascriptInterface
        public String saveFile(String name, String base64) {
            return files.save(name, base64, "");
        }

        /** The same for a sketch's export: another sketch's file of that name is kept. */
        @JavascriptInterface
        public String saveFileFor(String name, String base64, String owner) {
            return files.save(name, base64, owner);
        }

        @JavascriptInterface
        public String listFiles() {
            return files.list();
        }

        @JavascriptInterface
        public String readFile(String path) {
            return files.read(path);
        }
    }
}
