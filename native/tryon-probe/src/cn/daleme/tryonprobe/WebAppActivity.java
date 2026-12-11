package cn.daleme.tryonprobe;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.net.URLEncoder;
import org.json.JSONObject;

public final class WebAppActivity extends Activity {
    static final String EXTRA_IMPORT_CAPTURES = "import-captures";
    static final String PREF_WEB_URL = "web-demo-url";
    private static final String DEFAULT_URL = "http://127.0.0.1:3000";
    private static final int FILE_CHOOSER_CODE = 501;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView webView;
    private TextView statusLabel;
    private ValueCallback<Uri[]> pendingFileCallback;
    private String currentBaseUrl;
    private boolean pageReady;
    private boolean pendingCaptureImport;
    private String pendingShareText;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        currentBaseUrl = getPreferences(MODE_PRIVATE).getString(PREF_WEB_URL, DEFAULT_URL);
        if (currentBaseUrl == null || currentBaseUrl.trim().isEmpty()) currentBaseUrl = DEFAULT_URL;

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#F4F1E9"));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.parseColor("#F4F1E9"));
        int padH = dp(12);
        int padV = dp(6);
        bar.setPadding(padH, padV, padH, padV);

        statusLabel = AppStyle.label(this, "搭了么 App", 14, AppStyle.INK, true);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, -2, 1f);
        bar.addView(statusLabel, titleLp);

        bar.addView(miniButton("淘宝采图", v -> startTaobaoCapture()), miniLp());
        bar.addView(miniButton("地址", v -> showUrlDialog()), miniLp());
        bar.addView(miniButton("原生工具", v -> startActivity(new Intent(this, MainActivity.class))), miniLp());
        root.addView(bar, new LinearLayout.LayoutParams(-1, -2));

        View divider = new View(this);
        divider.setBackgroundColor(Color.parseColor("#1A18131C"));
        root.addView(divider, new LinearLayout.LayoutParams(-1, Math.max(1, dp(1))));

        webView = new WebView(this);
        configureWebView();
        root.addView(webView, new LinearLayout.LayoutParams(-1, 0, 1f));
        setContentView(root);

        handleIncomingIntent(getIntent());
        loadCurrentTarget();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
        if (pageReady) flushPendingBridgeEvents();
        else loadCurrentTarget();
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        if (intent.getBooleanExtra(EXTRA_IMPORT_CAPTURES, false)) {
            pendingCaptureImport = true;
        }
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            CharSequence shared = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (shared != null && shared.toString().trim().length() > 0) {
                pendingShareText = shared.toString().trim();
            }
        }
    }

    private void configureWebView() {
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        }

        webView.addJavascriptInterface(new DalemeJsBridge(), "DalemeNative");

        webView.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                pageReady = true;
                statusLabel.setText("搭了么 · 已连接");
                flushPendingBridgeEvents();
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && !request.isForMainFrame()) return;
                pageReady = false;
                statusLabel.setText("未连接服务");
                String msg = "<html><body style='font-family:sans-serif;background:#f4f1e9;color:#1a1813;padding:28px;'>"
                    + "<h2>暂时连不上搭了么服务</h2>"
                    + "<p style='color:#686255;line-height:1.6'>当前地址：<code>" + escapeHtml(currentBaseUrl) + "</code></p>"
                    + "<p style='color:#686255;line-height:1.6'>1. 手机和电脑同一 Wi-Fi 时，点右上角「地址」填 <code>http://电脑局域网IP:3000</code>；<br/>"
                    + "2. USB 调试时在电脑运行 <code>adb reverse tcp:3000 tcp:3000</code> 后使用 <code>http://127.0.0.1:3000</code>；<br/>"
                    + "3. 或填写华为云部署的 HTTPS 地址。</p>"
                    + "<button onclick='location.reload()' style='padding:12px 20px;border:none;border-radius:12px;background:#f1522d;color:#fff;font-size:15px;'>重新连接</button>"
                    + "</body></html>";
                view.loadDataWithBaseURL(null, msg, "text/html", "utf-8", null);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams params) {
                if (pendingFileCallback != null) pendingFileCallback.onReceiveValue(null);
                pendingFileCallback = filePathCallback;
                try {
                    Intent chooser = params.createIntent();
                    chooser.setType("image/*");
                    startActivityForResult(Intent.createChooser(chooser, "选择照片或拍照"), FILE_CHOOSER_CODE);
                    return true;
                } catch (RuntimeException err) {
                    pendingFileCallback = null;
                    Toast.makeText(WebAppActivity.this, "无法打开图片选择器", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });
    }

    private void loadCurrentTarget() {
        pageReady = false;
        String base = currentBaseUrl.replaceAll("/+$", "");
        String target = base + "/#/vtryon";
        if (pendingShareText != null) {
            try {
                target = base + "/#/assistant?tab=shopping&share=" + URLEncoder.encode(pendingShareText, "UTF-8");
            } catch (IOException ignored) {
                target = base + "/#/assistant?tab=shopping";
            }
        }
        statusLabel.setText("正在连接…");
        webView.loadUrl(target);
    }

    private void flushPendingBridgeEvents() {
        if (pendingShareText != null) {
            final String text = pendingShareText;
            pendingShareText = null;
            String js = "if (window.__dalemeReceiveShare) window.__dalemeReceiveShare(" + JSONObject.quote(text) + ");";
            webView.evaluateJavascript(js, null);
        }
        if (pendingCaptureImport) {
            pendingCaptureImport = false;
            pushNativeCapturesToWeb();
        }
    }

    private void pushNativeCapturesToWeb() {
        webView.evaluateJavascript("location.hash = '#/vtryon';", null);
        main.postDelayed(() -> {
            int imported = 0;
            for (int slot = 1; slot <= 2; slot++) {
                File file = CaptureSlots.garment(this, slot);
                if (!file.isFile()) file = CaptureSlots.screen(this, slot);
                if (!file.isFile()) continue;
                try {
                    byte[] bytes = readAllBytes(file);
                    String dataUrl = "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP);
                    String label = "淘宝采集" + CaptureSlots.label(slot);
                    String js = "if (window.__dalemeReceiveNativeCapture) window.__dalemeReceiveNativeCapture("
                        + slot + "," + JSONObject.quote(dataUrl) + "," + JSONObject.quote(label) + ");";
                    webView.evaluateJavascript(js, null);
                    imported++;
                } catch (IOException ignored) {
                    // Skip unreadable slot file.
                }
            }
            if (imported > 0) {
                Toast.makeText(this, "已导入 " + imported + " 张淘宝采集商品图到试穿台", Toast.LENGTH_SHORT).show();
            }
        }, 450);
    }

    private void startTaobaoCapture() {
        startActivity(new Intent(this, MainActivity.class).setAction(MainActivity.ACTION_START_TAOBAO_CAPTURE));
    }

    private void showUrlDialog() {
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(currentBaseUrl);
        input.setHint("http://192.168.x.x:3000 或 https://...");
        new AlertDialog.Builder(this)
            .setTitle("设置搭了么服务地址")
            .setMessage("填电脑局域网地址（同一 Wi-Fi）、USB 调试地址 http://127.0.0.1:3000 或华为云公网地址。")
            .setView(input)
            .setPositiveButton("保存并加载", (dialog, which) -> {
                String value = input.getText().toString().trim();
                if (!value.startsWith("http://") && !value.startsWith("https://")) {
                    Toast.makeText(this, "地址请以 http:// 或 https:// 开头", Toast.LENGTH_SHORT).show();
                    return;
                }
                currentBaseUrl = value;
                getPreferences(MODE_PRIVATE).edit().putString(PREF_WEB_URL, currentBaseUrl).apply();
                loadCurrentTarget();
            })
            .setNegativeButton("取消", null)
            .show();
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_CODE) {
            if (pendingFileCallback == null) return;
            Uri[] result = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            pendingFileCallback.onReceiveValue(result);
            pendingFileCallback = null;
        }
    }

    @Override public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private Button miniButton(String label, View.OnClickListener click) {
        Button b = AppStyle.button(this, label, AppStyle.Action.QUIET, click);
        b.setTextSize(12);
        b.setPadding(dp(8), dp(4), dp(8), dp(4));
        b.setMinHeight(0);
        b.setMinimumHeight(dp(30));
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        return b;
    }

    private LinearLayout.LayoutParams miniLp() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
        lp.leftMargin = dp(4);
        return lp;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static byte[] readAllBytes(File file) throws IOException {
        byte[] data = new byte[(int) file.length()];
        try (FileInputStream in = new FileInputStream(file)) {
            int offset = 0;
            while (offset < data.length) {
                int read = in.read(data, offset, data.length - offset);
                if (read < 0) break;
                offset += read;
            }
        }
        return data;
    }

    private static String escapeHtml(String s) {
        return s == null ? "" : s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    final class DalemeJsBridge {
        @JavascriptInterface public void captureFromTaobao() {
            main.post(() -> startTaobaoCapture());
        }

        @JavascriptInterface public void openArCamera() {
            main.post(() -> startActivity(new Intent(WebAppActivity.this, ArCameraActivity.class)));
        }

        @JavascriptInterface public void openNativeTools() {
            main.post(() -> startActivity(new Intent(WebAppActivity.this, MainActivity.class)));
        }

        @JavascriptInterface public void importCaptures() {
            main.post(() -> pushNativeCapturesToWeb());
        }
    }
}
