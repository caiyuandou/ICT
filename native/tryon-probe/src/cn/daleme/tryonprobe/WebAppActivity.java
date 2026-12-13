package cn.daleme.tryonprobe;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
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
import java.io.IOException;
import java.net.URLEncoder;
import org.json.JSONObject;

public final class WebAppActivity extends Activity {
    static final String EXTRA_IMPORT_CAPTURES = "import-captures";
    private static final int FILE_CHOOSER_CODE = 501;
    private static final int SCREEN_CAPTURE_CODE = 502;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView webView;
    private TextView statusLabel;
    private Button overlayButton;
    private ValueCallback<Uri[]> pendingFileCallback;
    private String currentBaseUrl;
    private boolean pageReady;
    private boolean pendingCaptureImport;
    private boolean awaitingOverlayGrant;
    private String pendingShareText;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        currentBaseUrl = AppConfig.getBaseUrl(this);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#F4F1E9"));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.parseColor("#F4F1E9"));
        int padH = dp(10);
        int padV = dp(6);
        bar.setPadding(padH, padV, padH, padV);

        statusLabel = AppStyle.label(this, "搭了么 App", 14, AppStyle.INK, true);
        statusLabel.setSingleLine(true);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, -2, 1f);
        bar.addView(statusLabel, titleLp);

        overlayButton = pillButton("淘宝悬浮窗", 0xFFF1522D, Color.WHITE, v -> onOverlayButtonClick());
        bar.addView(overlayButton, miniLp());
        bar.addView(miniButton("地址", v -> showUrlDialog()), miniLp());
        bar.addView(miniButton("工具", v -> startActivity(new Intent(this, MainActivity.class))), miniLp());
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
        refreshOverlayButton();
    }

    @Override protected void onResume() {
        super.onResume();
        refreshOverlayButton();
        if (awaitingOverlayGrant) {
            awaitingOverlayGrant = false;
            if (Settings.canDrawOverlays(this)) {
                requestProjectionThenStartOverlay();
            } else {
                Toast.makeText(this, "尚未开启悬浮窗权限，请在系统设置中允许「搭了么」显示在其他应用上层", Toast.LENGTH_LONG).show();
            }
        }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
        if (pageReady) flushPendingBridgeEvents();
        else loadCurrentTarget();
    }

    private void refreshOverlayButton() {
        if (overlayButton == null) return;
        boolean on = ProbeService.isRunning();
        overlayButton.setText(on ? "悬浮窗已开" : "淘宝悬浮窗");
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(on ? 0xFF1D8A56 : 0xFFF1522D);
        bg.setCornerRadius(dp(12));
        overlayButton.setBackground(bg);
    }

    private void onOverlayButtonClick() {
        if (ProbeService.isRunning()) {
            new AlertDialog.Builder(this)
                .setTitle("淘宝悬浮试穿窗已开启")
                .setMessage("切到淘宝商品页后，点击屏幕右侧「搭」即可弹出试穿窗口，点「抓图」可直接抓取当前商品试穿。")
                .setPositiveButton("去淘宝试穿", (d, w) -> {
                    if (!AppConfig.launchTaobao(this)) {
                        Toast.makeText(this, "请手动切到淘宝 App，悬浮球会保持显示", Toast.LENGTH_LONG).show();
                    }
                })
                .setNeutralButton("立即弹出试穿窗", (d, w) -> {
                    try {
                        startForegroundService(new Intent(this, ProbeService.class).setAction(ProbeService.SHOW_POPUP));
                    } catch (RuntimeException ignored) { }
                })
                .setNegativeButton("关闭悬浮窗", (d, w) -> {
                    stopService(new Intent(this, ProbeService.class));
                    main.postDelayed(this::refreshOverlayButton, 200);
                    Toast.makeText(this, "已关闭淘宝悬浮窗", Toast.LENGTH_SHORT).show();
                })
                .show();
            return;
        }
        startTaobaoOverlayFlow();
    }

    private void startTaobaoOverlayFlow() {
        if (!Settings.canDrawOverlays(this)) {
            new AlertDialog.Builder(this)
                .setTitle("开启淘宝内悬浮试穿窗")
                .setMessage("只需授予「悬浮窗（显示在其他应用上层）」权限。\n开启后进入淘宝浏览任意衣服，点右侧「搭」悬浮球就能直接在淘宝页面上弹出 AI 试穿窗口！")
                .setPositiveButton("去开启悬浮窗", (d, w) -> {
                    awaitingOverlayGrant = true;
                    try {
                        startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
                    } catch (RuntimeException error) {
                        awaitingOverlayGrant = false;
                        Toast.makeText(this, "请前往系统设置 → 应用管理 → 搭了么 → 开启悬浮窗权限", Toast.LENGTH_LONG).show();
                    }
                })
                .setNegativeButton("取消", null)
                .show();
            return;
        }
        requestProjectionThenStartOverlay();
    }

    private void requestProjectionThenStartOverlay() {
        try {
            MediaProjectionManager mpm = getSystemService(MediaProjectionManager.class);
            if (mpm != null) {
                Toast.makeText(this, "点「立即开始」即可在淘宝一键抓商品图试穿（也可点取消仅开悬浮窗）", Toast.LENGTH_LONG).show();
                startActivityForResult(mpm.createScreenCaptureIntent(), SCREEN_CAPTURE_CODE);
                return;
            }
        } catch (RuntimeException ignored) {
            // Fall through to starting overlay without pre-authorized screen capture.
        }
        launchOverlayAndTaobao(null);
    }

    private void launchOverlayAndTaobao(Intent projectionGrant) {
        Intent svc = new Intent(this, ProbeService.class).setAction(ProbeService.START_OVERLAY);
        if (projectionGrant != null) svc.putExtra("grant", projectionGrant);
        try {
            startForegroundService(svc);
        } catch (RuntimeException error) {
            Toast.makeText(this, "启动悬浮窗服务失败：" + error.getMessage(), Toast.LENGTH_LONG).show();
            return;
        }
        main.postDelayed(this::refreshOverlayButton, 250);
        boolean launched = AppConfig.launchTaobao(this);
        String tip = launched
            ? "悬浮球已开启！在淘宝点右侧「搭」弹出试穿窗，点「抓图」拍下商品直接试穿"
            : "悬浮球已开启！现在切到淘宝商品页，点右侧「搭」或「抓图」即可弹窗试穿";
        Toast.makeText(this, tip, Toast.LENGTH_LONG).show();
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
                if (url == null || url.startsWith("about:") || url.startsWith("data:")) return;
                pageReady = true;
                statusLabel.setText("搭了么 · 云端已连");
                flushPendingBridgeEvents();
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && !request.isForMainFrame()) return;
                pageReady = false;
                statusLabel.setText("未连接服务");
                String msg = "<html><meta name='viewport' content='width=device-width,initial-scale=1'/><body style='font-family:sans-serif;background:#f4f1e9;color:#1a1813;padding:24px;'>"
                    + "<h2 style='margin-top:0'>暂时连不上搭了么服务</h2>"
                    + "<p style='color:#686255;line-height:1.6'>当前地址：<code>" + escapeHtml(currentBaseUrl) + "</code></p>"
                    + "<p style='color:#686255;line-height:1.6'>1. 默认已直连华为云公网（" + escapeHtml(AppConfig.DEFAULT_URL) + "），4G/5G/Wi-Fi 均可访问；<br/>"
                    + "2. 如需改回本地电脑，请点下方「修改服务地址」。</p>"
                    + "<div style='display:flex;flex-wrap:wrap;gap:10px;margin-top:16px'>"
                    + "<button onclick='window.DalemeNative.reconnect()' style='padding:12px 18px;border:none;border-radius:12px;background:#f1522d;color:#fff;font-size:15px;'>重新连接</button>"
                    + "<button onclick='window.DalemeNative.openUrlDialog()' style='padding:12px 18px;border:1px solid #d5cfc2;border-radius:12px;background:#fff;color:#1a1813;font-size:15px;'>修改服务地址</button>"
                    + "<button onclick='window.DalemeNative.useUsbLocal()' style='padding:12px 18px;border:1px solid #d5cfc2;border-radius:12px;background:#fff;color:#1a1813;font-size:15px;'>切换 USB (127.0.0.1)</button>"
                    + "</div>"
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
                try {
                    byte[] bytes = CaptureSlots.readBestJpegBytes(this, slot);
                    if (bytes == null || bytes.length == 0) continue;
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

    private void showUrlDialog() {
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(currentBaseUrl);
        input.setHint("http://服务器IP:3000 或 https://...");
        new AlertDialog.Builder(this)
            .setTitle("设置搭了么服务地址")
            .setMessage("默认地址：" + AppConfig.DEFAULT_URL + "（可填华为云公网或局域网地址）。\n修改后主界面与淘宝悬浮试穿窗会同步生效。")
            .setView(input)
            .setPositiveButton("保存并加载", (dialog, which) -> {
                String value = input.getText().toString().trim();
                if (!value.startsWith("http://") && !value.startsWith("https://")) {
                    Toast.makeText(this, "地址请以 http:// 或 https:// 开头", Toast.LENGTH_SHORT).show();
                    return;
                }
                applyBaseUrl(value);
            })
            .setNeutralButton("恢复云端默认", (dialog, which) -> applyBaseUrl(AppConfig.DEFAULT_URL))
            .setNegativeButton("取消", null)
            .show();
    }

    private void applyBaseUrl(String value) {
        AppConfig.setBaseUrl(this, value);
        currentBaseUrl = AppConfig.getBaseUrl(this);
        loadCurrentTarget();
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_CODE) {
            if (pendingFileCallback == null) return;
            Uri[] result = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            pendingFileCallback.onReceiveValue(result);
            pendingFileCallback = null;
        } else if (requestCode == SCREEN_CAPTURE_CODE) {
            Intent grant = (resultCode == RESULT_OK && data != null) ? data : null;
            launchOverlayAndTaobao(grant);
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

    private Button pillButton(String label, int fillColor, int textColor, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(12);
        b.setTextColor(textColor);
        b.setPadding(dp(10), dp(4), dp(10), dp(4));
        b.setMinHeight(0);
        b.setMinimumHeight(dp(30));
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setStateListAnimator(null);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(fillColor);
        bg.setCornerRadius(dp(12));
        b.setBackground(bg);
        b.setOnClickListener(click);
        return b;
    }

    private Button miniButton(String label, View.OnClickListener click) {
        Button b = AppStyle.button(this, label, AppStyle.Action.QUIET, click);
        b.setTextSize(12);
        b.setPadding(dp(7), dp(4), dp(7), dp(4));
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

    private static String escapeHtml(String s) {
        return s == null ? "" : s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    final class DalemeJsBridge {
        @JavascriptInterface public void captureFromTaobao() {
            main.post(() -> startTaobaoOverlayFlow());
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

        @JavascriptInterface public void reconnect() {
            main.post(() -> loadCurrentTarget());
        }

        @JavascriptInterface public void openUrlDialog() {
            main.post(() -> showUrlDialog());
        }

        @JavascriptInterface public void useUsbLocal() {
            main.post(() -> applyBaseUrl(AppConfig.USB_LOCAL_URL));
        }
    }
}
