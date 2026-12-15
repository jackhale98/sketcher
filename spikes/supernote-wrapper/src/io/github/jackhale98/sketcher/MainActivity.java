package io.github.jackhale98.sketcher;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/**
 * Spike for ADR-010 option 2: the deployed web app in a WebView, with {@link InkView} on top.
 * With the pen tool chosen, the stylus draws on InkView (no browser delay) and each finished
 * stroke goes to the web app's input router. Everything else reaches the WebView unchanged.
 */
public class MainActivity extends Activity {
    static final String APP_URL = "https://jackhale98.github.io/sketcher/";
    private static final int PICK_FILE = 1;

    private WebView web;
    private InkView ink;
    private ValueCallback<Uri[]> pendingFiles;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);
        web.setWebViewClient(new WebViewClient() {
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

        FrameLayout root = new FrameLayout(this);
        ViewGroup.LayoutParams fill = new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        root.addView(web, fill);
        root.addView(ink, fill);
        setContentView(root);

        Uri asked = getIntent().getData();
        if (state != null) web.restoreState(state);
        else web.loadUrl(asked != null && asked.toString().startsWith(APP_URL) ? asked.toString() : APP_URL);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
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
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) ink.apply();
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    /** Called from the web app (apps/web/src/lib/native-ink.ts), on a binder thread. */
    final class Bridge {
        @JavascriptInterface
        public void setInk(final String mode, final double widthCssPx, final double left, final double top,
                           final double right, final double bottom) {
            runOnUiThread(new Runnable() {
                public void run() {
                    ink.setInk(mode, (float) widthCssPx, (float) left, (float) top, (float) right, (float) bottom);
                }
            });
        }

        @JavascriptInterface
        public void inkDone(final int id) {
            runOnUiThread(new Runnable() {
                public void run() {
                    ink.done(id);
                }
            });
        }

        @JavascriptInterface
        public String stats() {
            return ink.stats();
        }
    }
}
