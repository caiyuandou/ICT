package cn.daleme.tryonprobe;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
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
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.IOException;
import java.net.URLEncoder;
import org.json.JSONObject;

public final class WebAppActivity extends Activity {
    static final String EXTRA_IMPORT_CAPTURES = "import-captures";
    private static final int FILE_CHOOSER_CODE = 501;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView webView;
    private StudioWebClient studio;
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
        root.setBackgroundColor(Color.WHITE);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.WHITE);
        int padH = dp(10);
        int padV = dp(6);
        bar.setPadding(padH, padV, padH, padV);

        statusLabel = AppStyle.label(this, "搭了么 App", 14, AppStyle.INK, true);
        statusLabel.setSingleLine(true);
        statusLabel.setOnClickListener(v -> {
            if (!pageReady) studio.useLocal();
            else if (studio.isLocal()) loadCurrentTarget();
            else showUrlDialog();
        });
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, -2, 1f);
        bar.addView(statusLabel, titleLp);

        overlayButton = pillButton("淘宝悬浮窗", 0xFF0A0A0A, Color.WHITE, v -> onOverlayButtonClick());
        bar.addView(overlayButton, miniLp());
        bar.addView(miniButton("连接", v -> showUrlDialog()), miniLp());
        bar.addView(miniButton("工具", v -> startActivity(new Intent(this, MainActivity.class))), miniLp());
        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setOrientation(LinearLayout.VERTICAL);
        toolbar.addView(bar, new LinearLayout.LayoutParams(-1, -2));
        root.addView(toolbar, new LinearLayout.LayoutParams(-1, -2));
        toolbar.setVisibility(View.GONE);

        View divider = new View(this);
        divider.setBackgroundColor(Color.parseColor("#E5E5E5"));
        toolbar.addView(divider, new LinearLayout.LayoutParams(-1, Math.max(1, dp(1))));

        webView = new WebView(this);
        FrameLayout host = new FrameLayout(this);
        configureWebView(host, toolbar);
        root.addView(host, new LinearLayout.LayoutParams(-1, 0, 1f));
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
                chooseOverlay();
            } else {
                Toast.makeText(this, "尚未开启悬浮窗权限，请在系统设置中允许「搭了么」显示在其他应用上层", Toast.LENGTH_LONG).show();
            }
        }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
        if (studio.isLocal()) {
            if (pendingCaptureImport && pageReady) importLocalCaptures();
            if (pendingShareText != null) Toast.makeText(this, "重新连接后可查看分享内容", Toast.LENGTH_SHORT).show();
        } else if (pageReady) flushPendingBridgeEvents();
        else if (pendingShareText != null || pendingCaptureImport) loadCurrentTarget();
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) refreshOverlayButton();
    }

    private void refreshOverlayButton() {
        if (overlayButton == null) return;
        boolean on = ProbeService.isRunning();
        overlayButton.setText(on ? "悬浮窗已开" : "淘宝悬浮窗");
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(on ? 0xFF117A4A : 0xFF0A0A0A);
        bg.setCornerRadius(dp(2));
        overlayButton.setBackground(bg);
    }

    private void onOverlayButtonClick() {
        refreshOverlayButton();
        if (ProbeService.isRunning()) {
            new AlertDialog.Builder(this)
                .setTitle("淘宝悬浮试穿窗已开启")
                .setMessage("切到淘宝商品页后，点击屏幕右侧「搭」即可弹出试穿窗口，点「抓图」可直接抓取当前商品试穿。")
                .setPositiveButton("去淘宝", (d, w) -> {
                    if (!AppConfig.launchTaobao(this)) {
                        Toast.makeText(this, "请手动切到淘宝 App，悬浮球会保持显示", Toast.LENGTH_LONG).show();
                    }
                })
                .setNeutralButton("直接弹出", (d, w) -> {
                    try {
                        startForegroundService(new Intent(this, ProbeService.class).setAction(ProbeService.SHOW_POPUP));
                    } catch (RuntimeException ignored) { }
                })
                .setNegativeButton("关闭", (d, w) -> {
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
                .setMessage("允许显示在其他应用上层后，点「搭」打开试穿窗。需要抓图时才会申请录屏权限。")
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
        chooseOverlay();
    }

    private void chooseOverlay() {
        new AlertDialog.Builder(this)
            .setTitle("悬浮试穿")
            .setMessage("可以先在这里试用，也可以带着悬浮球去淘宝。只有点「抓图」时才需要录屏权限。")
            .setPositiveButton("去淘宝", (d, w) -> startOverlay(false))
            .setNeutralButton("直接弹出", (d, w) -> startOverlay(true))
            .setNegativeButton("取消", null)
            .show();
    }

    private void startOverlay(boolean here) {
        Intent svc = new Intent(this, ProbeService.class).setAction(here ? ProbeService.SHOW_POPUP : ProbeService.START_OVERLAY);
        try {
            startForegroundService(svc);
        } catch (RuntimeException error) {
            Toast.makeText(this, "启动悬浮窗服务失败：" + error.getMessage(), Toast.LENGTH_LONG).show();
            return;
        }
        main.postDelayed(this::refreshOverlayButton, 250);
        if (here) return;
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

    private void configureWebView(FrameLayout host, View toolbar) {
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

        studio = new StudioWebClient(host, webView, () -> {
            pageReady = true;
            // Older deployments still need the standalone connection and tool buttons.
            webView.evaluateJavascript("!!document.querySelector('#site-head [data-menu], .local-tools')",
                present -> toolbar.setVisibility("true".equals(present) ? View.GONE : View.VISIBLE));
            if (studio.isLocal()) {
                if (pendingCaptureImport) importLocalCaptures();
            } else {
                statusLabel.setText("在线模式");
                flushPendingBridgeEvents();
            }
        }, () -> {
            pageReady = false;
            statusLabel.setText("本地模式");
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
        String target = base + (pendingCaptureImport ? "/#/vtryon" : "/#/home");
        if (pendingShareText != null) {
            try {
                target = base + "/#/assistant?tab=shopping&share=" + URLEncoder.encode(pendingShareText, "UTF-8");
            } catch (IOException ignored) {
                target = base + "/#/assistant?tab=shopping";
            }
        }
        statusLabel.setText("连接中…");
        studio.connect(target);
    }

    private void importLocalCaptures() {
        pendingCaptureImport = false;
        pushNativeCapturesToWeb();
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
            if (webView == null || !pageReady) return;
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
        AlertDialog settings = new AlertDialog.Builder(this)
            .setTitle("连接搭了么")
            .setMessage("填写电脑的局域网地址或云端地址。默认地址用于 USB 调试，服务未开启时可以使用本地模式。")
            .setView(input)
            .setPositiveButton("连接", null)
            .setNeutralButton("本地模式", (d, w) -> studio.useLocal())
            .setNegativeButton("取消", null)
            .show();
        settings.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String value = input.getText().toString().trim();
            Uri uri = Uri.parse(value);
            if ((!value.startsWith("http://") && !value.startsWith("https://")) ||
                    uri.getHost() == null || uri.getHost().isEmpty() || value.contains(" ") ||
                    uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null) {
                input.setError("请填写完整的 http:// 或 https:// 服务地址");
                return;
            }
            settings.dismiss();
            applyBaseUrl(value);
        });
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
        }
    }

    @Override public void onBackPressed() {
        studio.back(() -> super.onBackPressed());
    }

    @Override protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (studio != null) studio.dispose();
        if (pendingFileCallback != null) pendingFileCallback.onReceiveValue(null);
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
        b.setMinimumHeight(dp(38));
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setStateListAnimator(null);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(fillColor);
        bg.setCornerRadius(dp(2));
        b.setBackground(bg);
        b.setOnClickListener(click);
        return b;
    }

    private Button miniButton(String label, View.OnClickListener click) {
        Button b = AppStyle.button(this, label, AppStyle.Action.QUIET, click);
        b.setTextSize(12);
        b.setPadding(dp(7), dp(4), dp(7), dp(4));
        b.setMinHeight(0);
        b.setMinimumHeight(dp(38));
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

    final class DalemeJsBridge {
        @JavascriptInterface public void captureFromTaobao() {
            main.post(WebAppActivity.this::onOverlayButtonClick);
        }

        @JavascriptInterface public void openArCamera() {
            main.post(() -> startActivity(new Intent(WebAppActivity.this, ArCameraActivity.class)));
        }

        @JavascriptInterface public void openNativeTools() {
            main.post(() -> startActivity(new Intent(WebAppActivity.this, MainActivity.class)));
        }

        @JavascriptInterface public void importCaptures() {
            main.post(() -> { pendingCaptureImport = true; if (studio.isLocal()) importLocalCaptures(); else flushPendingBridgeEvents(); });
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
