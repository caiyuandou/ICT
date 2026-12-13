package cn.daleme.tryonprobe;

import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Shared startup and recovery for the app and the shopping overlay. */
final class StudioWebClient extends WebViewClient {
    private static final String LOCAL = "file:///android_asset/local.html";
    private static final int START_TIMEOUT_MS = 4000;
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final WebView web;
    private final LinearLayout welcome;
    private final Runnable ready;
    private final Runnable offline;
    private int generation;
    private boolean connecting;
    private boolean local;
    private boolean disposed;

    StudioWebClient(FrameLayout host, WebView web, Runnable ready, Runnable offline) {
        this.web = web;
        this.ready = ready;
        this.offline = offline;
        web.setWebViewClient(this);
        host.addView(web, new FrameLayout.LayoutParams(-1, -1));
        welcome = new LinearLayout(host.getContext());
        welcome.setOrientation(LinearLayout.VERTICAL);
        welcome.setBackgroundColor(0xFFFFFFFF);
        welcome.setClickable(true);
        welcome.setGravity(Gravity.CENTER);
        TextView wordmark = AppStyle.label(host.getContext(), "DALEME", 24, 0xFF0A0A0A, true);
        wordmark.setLetterSpacing(0.22f);
        welcome.addView(wordmark, new LinearLayout.LayoutParams(-2, -2));
        TextView message = AppStyle.label(host.getContext(), "搭了么 · 正在连接试衣间…", 13, AppStyle.MUTED, false);
        int pad = AppStyle.dp(host.getContext(), 16);
        message.setPadding(0, pad / 2, 0, pad * 2);
        welcome.addView(message, new LinearLayout.LayoutParams(-2, -2));
        Button localBtn = AppStyle.button(host.getContext(), "直接进入本地模式", AppStyle.Action.PRIMARY, v -> useLocal());
        localBtn.setPadding(pad * 2, pad / 2, pad * 2, pad / 2);
        welcome.addView(localBtn, new LinearLayout.LayoutParams(-2, -2));
        host.addView(welcome, new FrameLayout.LayoutParams(-1, -1));
    }

    boolean isLocal() { return local; }

    void connect(String url) {
        if (disposed) return;
        cancelWait();
        local = false;
        connecting = true;
        welcome.animate().cancel();
        welcome.setAlpha(1f);
        welcome.setVisibility(View.VISIBLE);
        web.stopLoading();
        timer.postDelayed(this::useLocal, START_TIMEOUT_MS);
        web.loadUrl(url);
    }

    void useLocal() {
        if (disposed || local) return;
        cancelWait();
        local = true;
        web.stopLoading();
        offline.run();
        web.loadUrl(LOCAL + "#/vtryon");
    }

    @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
        if (req.isForMainFrame()) useLocal();
    }

    @Override public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse res) {
        if (req.isForMainFrame()) useLocal();
    }

    @Override public void onPageFinished(WebView view, String url) {
        if (disposed || url == null || !url.equals(view.getUrl())) return;
        if (local) {
            if (url.startsWith(LOCAL)) {
                view.clearHistory();
                hideWelcome();
                ready.run();
            }
        } else if (connecting && url.startsWith("http")) {
            // WebView also finishes failed navigations. Wait for the SPA, including bootstrap
            // and (for the overlay) the receiver for captured product images.
            checkApp(generation);
        }
    }

    private void checkApp(int attempt) {
        if (attempt != generation || !connecting) return;
        web.evaluateJavascript("(function(){"
            + "if(document.querySelector('#retry-boot,#retry-render'))return -1;"
            + "if(location.hash.indexOf('#/vtryon')===0)return typeof window.__dalemeReceiveNativeCapture==='function'?1:0;"
            + "return document.querySelector('#app > :not(.fatal)')?1:0;})()", result -> {
            if (attempt != generation || !connecting) return;
            if ("1".equals(result)) {
                cancelWait();
                web.clearHistory();
                hideWelcome();
                ready.run();
            } else if ("-1".equals(result)) {
                useLocal();
            } else {
                timer.postDelayed(() -> checkApp(attempt), 120);
            }
        });
    }

    void back(Runnable exit) {
        if (connecting) {
            useLocal();
            return;
        }
        web.evaluateJavascript("typeof window.__dalemeCloseSheet==='function' && window.__dalemeCloseSheet()", handled -> {
            if (disposed || "true".equals(handled)) return;
            if (web.canGoBack()) web.goBack();
            else exit.run();
        });
    }

    private void hideWelcome() {
        if (welcome.getVisibility() != View.VISIBLE) return;
        welcome.animate().cancel();
        welcome.animate().alpha(0f).setDuration(220).withEndAction(() -> {
            welcome.setVisibility(View.GONE);
            welcome.setAlpha(1f);
        }).start();
    }

    private void cancelWait() {
        generation++;
        connecting = false;
        timer.removeCallbacksAndMessages(null);
    }

    void dispose() {
        disposed = true;
        cancelWait();
    }
}
