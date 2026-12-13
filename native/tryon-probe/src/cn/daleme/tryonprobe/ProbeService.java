package cn.daleme.tryonprobe;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.ContextThemeWrapper;
import android.view.Display;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.OvershootInterpolator;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.IOException;
import org.json.JSONObject;

/**
 * Always-available in-Taobao floating bubble & expandable try-on popup window.
 * Requires ONLY overlay permission (no UsageStats blocking on HarmonyOS/HyperOS/ColorOS/OriginOS).
 */
public final class ProbeService extends Service {
    static final String START_OVERLAY = "cn.daleme.tryonprobe.START_OVERLAY";
    static final String CAPTURE = "cn.daleme.tryonprobe.CAPTURE";
    static final String SHOW_POPUP = "cn.daleme.tryonprobe.SHOW_POPUP";
    static final String CANCEL_AUTHORIZATION = "cn.daleme.tryonprobe.CANCEL_AUTHORIZATION";
    static final String STOP = "cn.daleme.tryonprobe.STOP";
    private static final String CHANNEL = "daleme-floating-tryon";

    private static volatile boolean running;
    private static volatile ValueCallback<Uri[]> activeFileCallback;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable shotTimeout = this::onShotTimeout;

    private Context overlayContext;
    private WindowManager windows;

    // Floating dock (collapsed bubble on screen edge)
    private LinearLayout bubbleView;
    private WindowManager.LayoutParams bubbleParams;
    private boolean bubbleAttached;

    // Expandable floating popup window (interactive Daleme WebView right over Taobao)
    private PopupContainer popupView;
    private WindowManager.LayoutParams popupParams;
    private boolean popupAttached;
    private WebView popupWebView;
    private StudioWebClient studio;
    private TextView popupTitleView;
    private TextView slotChipView;
    private TextView captureBtnView;
    private boolean popupPageReady;
    private String loadedBaseUrl;

    // Screen capture state (MediaProjection)
    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private int contentWidth;
    private int contentHeight;
    private boolean contentVisible = true;
    private int activeSlot = 1;
    private int capturingSlot = 0;
    private int pendingInjectSlot = 0;
    private boolean stopping;

    static boolean isRunning() { return running; }

    static void deliverFileResult(Uri[] uris) {
        ValueCallback<Uri[]> cb = activeFileCallback;
        activeFileCallback = null;
        if (cb != null) {
            try { cb.onReceiveValue(uris); } catch (RuntimeException ignored) { }
        }
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        running = true;
        overlayContext = this;
        if (Build.VERSION.SDK_INT >= 30) {
            Display screen = getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY);
            if (screen != null) {
                overlayContext = createDisplayContext(screen)
                    .createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null);
            }
        }
        windows = overlayContext.getSystemService(WindowManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "搭了么悬浮试穿窗", NotificationManager.IMPORTANCE_LOW);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        String action = intent == null ? START_OVERLAY : intent.getAction();
        if (STOP.equals(action) || !Settings.canDrawOverlays(this)) {
            if (!Settings.canDrawOverlays(this)) {
                Toast.makeText(this, "请先在系统设置中允许「搭了么」显示悬浮窗", Toast.LENGTH_LONG).show();
            }
            stopSelf();
            return START_NOT_STICKY;
        }

        // Start foreground with SPECIAL_USE first (never pass MEDIA_PROJECTION before a grant exists on API 34+).
        updateForeground(projection != null);

        if (CANCEL_AUTHORIZATION.equals(action)) {
            capturingSlot = 0;
            showBubble();
            return START_STICKY;
        }

        if (SHOW_POPUP.equals(action)) {
            expandPopup();
            return START_STICKY;
        }

        if (intent != null) {
            Intent grant = intent.getParcelableExtra("grant");
            int requestedSlot = intent.getIntExtra("slot", activeSlot) == 2 ? 2 : 1;
            boolean immediateCapture = CAPTURE.equals(action) && intent.getBooleanExtra("immediate", true);
            if (grant != null) {
                initProjection(grant);
                if (immediateCapture && projection != null) {
                    activeSlot = requestedSlot;
                    updateSlotChip();
                    triggerSnapshot(requestedSlot);
                    return START_STICKY;
                }
            }
        }

        if (intent != null && intent.getBooleanExtra("openPopupNow", false)) {
            expandPopup();
        } else if (!popupAttached) {
            showBubble();
        }
        return START_STICKY;
    }

    private void updateForeground(boolean withMediaProjection) {
        PendingIntent openPopup = PendingIntent.getService(
            this, 10, new Intent(this, ProbeService.class).setAction(SHOW_POPUP), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stopIntent = PendingIntent.getService(
            this, 11, new Intent(this, ProbeService.class).setAction(STOP), PendingIntent.FLAG_IMMUTABLE);
        Notification note = new Notification.Builder(this, CHANNEL)
            .setContentTitle("搭了么 · 淘宝悬浮试穿窗已开启")
            .setContentText(withMediaProjection
                ? "在淘宝商品页点右侧「搭」或「抓图」即可直接弹窗试穿"
                : "在淘宝点右侧「搭」即可直接弹出试穿窗")
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentIntent(openPopup)
            .setOngoing(true)
            .addAction(new Notification.Action.Builder(null, "弹出试穿窗", openPopup).build())
            .addAction(new Notification.Action.Builder(null, "关闭浮窗", stopIntent).build())
            .build();
        if (Build.VERSION.SDK_INT >= 34) {
            int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE;
            if (withMediaProjection) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
            startForeground(701, note, type);
        } else if (Build.VERSION.SDK_INT >= 29) {
            startForeground(701, note, withMediaProjection ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION : 0);
        } else {
            startForeground(701, note);
        }
    }

    private void initProjection(Intent grant) {
        releaseProjectionOnly();
        try {
            updateForeground(true);
            MediaProjectionManager manager = getSystemService(MediaProjectionManager.class);
            projection = manager.getMediaProjection(Activity.RESULT_OK, grant);
            if (projection == null) {
                updateForeground(false);
                return;
            }
            contentWidth = 0;
            contentHeight = 0;
            contentVisible = true;
            final MediaProjection authorized = projection;
            projection.registerCallback(new MediaProjection.Callback() {
                @Override public void onStop() {
                    if (projection == authorized) {
                        releaseProjectionOnly();
                        if (!stopping) updateForeground(false);
                    }
                }

                @Override public void onCapturedContentResize(int width, int height) {
                    if (projection != authorized || width <= 0 || height <= 0
                            || (width == contentWidth && height == contentHeight)) return;
                    contentWidth = width;
                    contentHeight = height;
                    pauseFrames();
                }

                @Override public void onCapturedContentVisibilityChanged(boolean visible) {
                    if (projection == authorized) contentVisible = visible;
                }
            }, handler);
        } catch (RuntimeException error) {
            releaseProjectionOnly();
            updateForeground(false);
            Toast.makeText(this, "抓屏授权未生效，点「搭」仍可打开悬浮试穿窗", Toast.LENGTH_SHORT).show();
        }
    }

    // ==================== FLOATING BUBBLE DOCK ====================

    private void ensureBubbleBuilt() {
        if (bubbleView != null) return;
        bubbleView = new LinearLayout(overlayContext);
        bubbleView.setOrientation(LinearLayout.VERTICAL);
        bubbleView.setGravity(Gravity.CENTER_HORIZONTAL);
        bubbleView.setPadding(dp(2), dp(2), dp(2), dp(2));

        // Top circular button: "搭" (tap to open in-Taobao try-on popup, drag to move)
        LinearLayout mainOrb = new LinearLayout(overlayContext);
        mainOrb.setOrientation(LinearLayout.VERTICAL);
        mainOrb.setGravity(Gravity.CENTER);
        GradientDrawable orbBg = new GradientDrawable();
        orbBg.setShape(GradientDrawable.OVAL);
        orbBg.setColor(0xFF0A0A0A);
        orbBg.setStroke(dp(1.5f), 0xFFFFFFFF);
        mainOrb.setBackground(orbBg);
        mainOrb.setElevation(dp(10));

        TextView orbChar = new TextView(overlayContext);
        orbChar.setText("搭");
        orbChar.setGravity(Gravity.CENTER);
        orbChar.setTextColor(Color.WHITE);
        orbChar.setTextSize(17);
        orbChar.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        orbChar.setIncludeFontPadding(false);
        mainOrb.addView(orbChar);

        TextView orbSub = new TextView(overlayContext);
        orbSub.setText("试穿");
        orbSub.setGravity(Gravity.CENTER);
        orbSub.setTextColor(0xF0FFFFFF);
        orbSub.setTextSize(9);
        orbSub.setIncludeFontPadding(false);
        mainOrb.addView(orbSub);

        bubbleView.addView(mainOrb, new LinearLayout.LayoutParams(dp(54), dp(54)));

        // Bottom sleek dark mini pill: "抓图" (1-tap capture Taobao screen -> auto-open popup)
        TextView quickSnap = new TextView(overlayContext);
        quickSnap.setText("抓图");
        quickSnap.setTextColor(Color.WHITE);
        quickSnap.setTextSize(11);
        quickSnap.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        quickSnap.setGravity(Gravity.CENTER);
        quickSnap.setPadding(dp(8), dp(5), dp(8), dp(5));
        GradientDrawable snapBg = new GradientDrawable();
        snapBg.setColor(0xF00A0A0A);
        snapBg.setCornerRadius(dp(2));
        snapBg.setStroke(dp(1), 0x99FFFFFF);
        quickSnap.setBackground(snapBg);
        quickSnap.setElevation(dp(6));
        LinearLayout.LayoutParams snapLp = new LinearLayout.LayoutParams(dp(52), -2);
        snapLp.topMargin = dp(5);
        bubbleView.addView(quickSnap, snapLp);

        DisplayMetrics dm = screenMetrics();
        bubbleParams = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT);
        bubbleParams.gravity = Gravity.TOP | Gravity.START;
        bubbleParams.x = Math.max(dp(6), dm.widthPixels - dp(66));
        bubbleParams.y = Math.round(dm.heightPixels * 0.42f);

        attachDragAndTap(mainOrb, this::expandPopup);
        attachDragAndTap(quickSnap, () -> requestTaobaoCapture(activeSlot));
    }

    private void attachDragAndTap(View target, Runnable onTap) {
        target.setOnTouchListener(new View.OnTouchListener() {
            private float downRawX, downRawY;
            private int startX, startY;
            private boolean dragged;

            @Override public boolean onTouch(View v, MotionEvent event) {
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downRawX = event.getRawX();
                        downRawY = event.getRawY();
                        startX = bubbleParams.x;
                        startY = bubbleParams.y;
                        dragged = false;
                        v.animate().scaleX(0.92f).scaleY(0.92f).setDuration(90).start();
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float dx = event.getRawX() - downRawX;
                        float dy = event.getRawY() - downRawY;
                        if (Math.hypot(dx, dy) > dp(8)) dragged = true;
                        if (dragged && bubbleAttached) {
                            DisplayMetrics dm = screenMetrics();
                            bubbleParams.x = Math.max(0, Math.min(dm.widthPixels - dp(58), Math.round(startX + dx)));
                            bubbleParams.y = Math.max(dp(36), Math.min(dm.heightPixels - dp(120), Math.round(startY + dy)));
                            try { windows.updateViewLayout(bubbleView, bubbleParams); } catch (RuntimeException ignored) { }
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                        v.animate().scaleX(1f).scaleY(1f).setDuration(140).setInterpolator(new OvershootInterpolator(1.6f)).start();
                        if (!dragged) {
                            onTap.run();
                        } else if (bubbleAttached) {
                            DisplayMetrics dm = screenMetrics();
                            int mid = dm.widthPixels / 2;
                            bubbleParams.x = (bubbleParams.x + dp(29) < mid) ? dp(6) : Math.max(dp(6), dm.widthPixels - dp(64));
                            try { windows.updateViewLayout(bubbleView, bubbleParams); } catch (RuntimeException ignored) { }
                        }
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        v.animate().scaleX(1f).scaleY(1f).setDuration(120).start();
                        return true;
                    default:
                        return false;
                }
            }
        });
    }

    private void showBubble() {
        detachPopup();
        ensureBubbleBuilt();
        if (bubbleAttached) return;
        try {
            bubbleView.setAlpha(0f);
            bubbleView.setScaleX(0.84f);
            bubbleView.setScaleY(0.84f);
            windows.addView(bubbleView, bubbleParams);
            bubbleAttached = true;
            bubbleView.animate()
                .alpha(1f).scaleX(1f).scaleY(1f)
                .setDuration(220)
                .setInterpolator(new OvershootInterpolator(1.2f))
                .start();
        } catch (RuntimeException error) {
            Toast.makeText(this, "系统拦截悬浮球显示，请检查「悬浮窗」权限", Toast.LENGTH_LONG).show();
        }
    }

    private void detachBubble() {
        if (!bubbleAttached || bubbleView == null) return;
        try { windows.removeView(bubbleView); } catch (RuntimeException ignored) { }
        bubbleAttached = false;
    }

    // ==================== EXPANDABLE IN-TAOBAO POPUP WINDOW ====================

    private void ensurePopupBuilt() {
        if (popupView != null) return;
        popupView = new PopupContainer(overlayContext);
        popupView.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(0xFFFFFFFF);
        cardBg.setCornerRadius(dp(4));
        cardBg.setStroke(dp(1.5f), 0xFF0A0A0A);
        popupView.setBackground(cardBg);
        popupView.setClipToOutline(true);
        popupView.setElevation(dp(20));

        // Top bar (Plan A jet-black architectural header, draggable vertically so user can peek at Taobao)
        LinearLayout header = new LinearLayout(overlayContext);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setBackgroundColor(0xFF0A0A0A);
        header.setPadding(dp(12), dp(8), dp(8), dp(8));

        popupTitleView = new TextView(overlayContext);
        popupTitleView.setText("DALEME");
        popupTitleView.setTextColor(Color.WHITE);
        popupTitleView.setTextSize(12.5f);
        popupTitleView.setLetterSpacing(0.12f);
        popupTitleView.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        popupTitleView.setSingleLine(true);
        header.addView(popupTitleView, new LinearLayout.LayoutParams(0, -2, 1f));

        // Slot A/B selector chip for dual-color comparison
        slotChipView = headerChip("款A", 0xFF222222, Color.WHITE, v -> {
            activeSlot = activeSlot == 1 ? 2 : 1;
            updateSlotChip();
            Toast.makeText(this, "下次抓图将放入 款色 " + (activeSlot == 1 ? "A" : "B"), Toast.LENGTH_SHORT).show();
        });
        header.addView(slotChipView, chipLp(4));

        // Primary 1-tap capture Taobao screen button (high-contrast inverted pure white CTA)
        captureBtnView = headerChip("抓淘宝图", 0xFFFFFFFF, 0xFF0A0A0A, v -> requestTaobaoCapture(activeSlot));
        header.addView(captureBtnView, chipLp(5));

        // Fullscreen app button
        TextView fullBtn = headerChip("全屏", 0xFF222222, 0xFFE5E5E5, v -> openFullApp(false));
        header.addView(fullBtn, chipLp(4));

        // Minimize back to floating bubble
        TextView minBtn = headerChip("—", 0xFF222222, Color.WHITE, v -> showBubble());
        header.addView(minBtn, chipLp(4));

        // Close floating overlay completely
        TextView closeBtn = headerChip("×", 0xFF2D1616, Color.WHITE, v -> stopSelf());
        header.addView(closeBtn, chipLp(4));
        minBtn.setContentDescription("收起悬浮窗");
        closeBtn.setContentDescription("关闭悬浮窗");

        popupView.addView(header, new LinearLayout.LayoutParams(-1, -2));

        // Vertical drag on title lets user slide popup up/down over Taobao
        popupTitleView.setOnTouchListener(new View.OnTouchListener() {
            private float downRawY;
            private int startY;

            @Override public boolean onTouch(View v, MotionEvent event) {
                if (!popupAttached) return false;
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downRawY = event.getRawY();
                        startY = popupParams.y;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        DisplayMetrics dm = screenMetrics();
                        int dy = Math.round(event.getRawY() - downRawY);
                        popupParams.y = Math.max(dp(24), Math.min(dm.heightPixels - dp(180), startY + dy));
                        try { windows.updateViewLayout(popupView, popupParams); } catch (RuntimeException ignored) { }
                        return true;
                    default:
                        return false;
                }
            }
        });

        // Embedded interactive WebView (MUST use ContextThemeWrapper(applicationContext) — safe on Android 8..15)
        FrameLayout bodyHost = new FrameLayout(overlayContext);
        bodyHost.setBackgroundColor(0xFFFFFFFF);
        try {
            Context webCtx = new ContextThemeWrapper(getApplicationContext(), android.R.style.Theme_DeviceDefault_Light);
            popupWebView = new WebView(webCtx);
            configurePopupWebView(bodyHost, popupWebView);
        } catch (Throwable error) {
            popupWebView = null;
            TextView fallback = new TextView(overlayContext);
            fallback.setText("当前系统限制悬浮窗内嵌网页，请点右上角「抓淘宝图」后点「全屏」查看试穿效果。\n(" + error.getMessage() + ")");
            fallback.setTextColor(0xFF0A0A0A);
            fallback.setTextSize(14);
            fallback.setPadding(dp(20), dp(24), dp(20), dp(24));
            bodyHost.addView(fallback, new FrameLayout.LayoutParams(-1, -2));
        }
        popupView.addView(bodyHost, new LinearLayout.LayoutParams(-1, 0, 1f));

        DisplayMetrics dm = screenMetrics();
        int popupW = Math.min(dp(440), Math.round(dm.widthPixels * 0.94f));
        int popupH = Math.round(dm.heightPixels * 0.76f);
        popupParams = new WindowManager.LayoutParams(
            popupW,
            popupH,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
            PixelFormat.TRANSLUCENT);
        popupParams.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        popupParams.y = Math.max(dp(42), Math.round(dm.heightPixels * 0.14f));
        popupParams.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE;
    }

    private void configurePopupWebView(FrameLayout bodyHost, WebView wv) {
        WebSettings s = wv.getSettings();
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
        wv.addJavascriptInterface(new PopupJsBridge(), "DalemeNative");
        studio = new StudioWebClient(bodyHost, wv, () -> {
            popupPageReady = true;
            popupTitleView.setText(studio.isLocal() ? "本地对比" : "搭了么");
            if (pendingInjectSlot != 0) {
                int slot = pendingInjectSlot;
                pendingInjectSlot = 0;
                injectSlotIntoPopupWebView(slot, 0);
            }
        }, () -> {
            popupPageReady = false;
            popupTitleView.setText("本地对比");
        });
        wv.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams params) {
                deliverFileResult(null);
                // Let the system picker own the screen until selection or cancellation.
                activeFileCallback = uris -> {
                    filePathCallback.onReceiveValue(uris);
                    if (!stopping && !popupAttached && !bubbleAttached) expandPopup();
                };
                try {
                    Intent pick = new Intent(ProbeService.this, OverlayFilePickerActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(pick);
                    detachPopup();
                    return true;
                } catch (RuntimeException error) {
                    activeFileCallback = null;
                    Toast.makeText(ProbeService.this, "请点顶部「抓淘宝图」或「全屏」上传照片", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });
    }

    private void loadPopupWebIfNeeded(boolean forceReload) {
        if (popupWebView == null || studio == null) return;
        String base = AppConfig.getBaseUrl(this);
        if (!forceReload && base.equals(loadedBaseUrl)) return;
        loadedBaseUrl = base;
        popupPageReady = false;
        if (popupTitleView != null) popupTitleView.setText("连接中");
        studio.connect(base + "/#/vtryon");
    }

    private void expandPopup() {
        detachBubble();
        ensurePopupBuilt();
        loadPopupWebIfNeeded(false);
        updateSlotChip();
        if (!popupAttached) {
            try {
                popupView.setAlpha(0f);
                popupView.setScaleX(0.94f);
                popupView.setScaleY(0.94f);
                popupView.setTranslationY(dp(14));
                windows.addView(popupView, popupParams);
                popupAttached = true;
                popupView.animate()
                    .alpha(1f).scaleX(1f).scaleY(1f).translationY(0f)
                    .setDuration(240)
                    .setInterpolator(new DecelerateInterpolator(2.2f))
                    .start();
            } catch (RuntimeException error) {
                Toast.makeText(this, "无法弹出悬浮试穿窗，请确认已开启悬浮窗权限", Toast.LENGTH_LONG).show();
                showBubble();
                return;
            }
        }
        if (popupPageReady && pendingInjectSlot != 0) {
            int slot = pendingInjectSlot;
            pendingInjectSlot = 0;
            injectSlotIntoPopupWebView(slot, 0);
        }
    }

    private void detachPopup() {
        if (!popupAttached || popupView == null) return;
        try { windows.removeView(popupView); } catch (RuntimeException ignored) { }
        popupAttached = false;
    }

    private void updateSlotChip() {
        if (slotChipView != null) {
            slotChipView.setText(activeSlot == 1 ? "款A" : "款B");
        }
    }

    // ==================== ONE-TAP TAOBAO SCREEN CAPTURE ====================

    private void requestTaobaoCapture(int slot) {
        if (capturingSlot != 0) return;
        if (projection != null) {
            triggerSnapshot(slot);
            return;
        }
        // Request one-time MediaProjection authorization via translucent CaptureActivity.
        detachPopup();
        detachBubble();
        try {
            Intent req = new Intent(this, CaptureActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            req.putExtra("slot", slot);
            req.putExtra("immediate", true);
            startActivity(req);
        } catch (RuntimeException error) {
            Toast.makeText(this, "系统限制后台拉起抓屏，请从搭了么点「淘宝悬浮窗」授权一次，或直接在弹窗上传", Toast.LENGTH_LONG).show();
            expandPopup();
        }
    }

    private void triggerSnapshot(int slot) {
        if (projection == null) {
            requestTaobaoCapture(slot);
            return;
        }
        capturingSlot = slot;
        // Completely detach both bubble and popup so SurfaceFlinger renders unobstructed Taobao underneath!
        detachPopup();
        detachBubble();
        handler.removeCallbacks(shotTimeout);
        handler.postDelayed(shotTimeout, 6_000);
        // Wait 260ms so Taobao surface is 100% clean before grabbing the frame.
        handler.postDelayed(() -> {
            if (stopping || capturingSlot == 0 || projection == null) return;
            try {
                attachFrames();
                // On static Taobao pages, nudge SurfaceFlinger with a 1x1 invisible view so VirtualDisplay emits a frame immediately.
                handler.postDelayed(this::nudgeFrameComposition, 180);
            } catch (RuntimeException error) {
                onShotError("抓屏失败，请重试或直接上传商品图");
            }
        }, 260);
    }

    private void nudgeFrameComposition() {
        if (stopping || capturingSlot == 0 || reader == null) return;
        try {
            View pulse = new View(overlayContext);
            pulse.setBackgroundColor(0x01000000);
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                1, 1,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
                PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.TOP | Gravity.START;
            windows.addView(pulse, lp);
            handler.postDelayed(() -> {
                try { windows.removeView(pulse); } catch (RuntimeException ignored) { }
            }, 60);
        } catch (RuntimeException ignored) { }
    }

    private void attachFrames() {
        DisplayMetrics metrics = screenMetrics();
        Rect bounds = Build.VERSION.SDK_INT >= 30
            ? windows.getMaximumWindowMetrics().getBounds()
            : new Rect(0, 0, metrics.widthPixels, metrics.heightPixels);
        int width = contentWidth > 0 ? contentWidth : bounds.width();
        int height = contentHeight > 0 ? contentHeight : bounds.height();
        contentWidth = width;
        contentHeight = height;
        pauseFrames();
        reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2);
        reader.setOnImageAvailableListener(this::readFrame, handler);
        if (display == null) {
            display = projection.createVirtualDisplay("Daleme Taobao capture", width, height, metrics.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, handler);
            if (display == null) throw new IllegalStateException("Missing virtual display");
        } else {
            display.resize(width, height, metrics.densityDpi);
            display.setSurface(reader.getSurface());
        }
    }

    private void readFrame(ImageReader source) {
        if (reader != source || capturingSlot == 0 || !contentVisible) return;
        int slot = capturingSlot;
        boolean automatic;
        try (Image image = source.acquireLatestImage()) {
            if (image == null) return;
            Image.Plane plane = image.getPlanes()[0];
            Bitmap padded = Bitmap.createBitmap(plane.getRowStride() / plane.getPixelStride(), image.getHeight(), Bitmap.Config.ARGB_8888);
            padded.copyPixelsFromBuffer(plane.getBuffer());
            Bitmap frame = Bitmap.createBitmap(padded, 0, 0, image.getWidth(), image.getHeight());
            try {
                if (!visible(frame)) return;
                automatic = CaptureSlots.saveCapture(this, slot, frame);
            } finally {
                if (frame != padded) frame.recycle();
                padded.recycle();
            }
        } catch (IOException | RuntimeException error) {
            onShotError("保存淘宝商品图失败，请重试");
            return;
        }

        handler.removeCallbacks(shotTimeout);
        capturingSlot = 0;
        pauseFrames();

        // Advance active slot A -> B -> A so user can effortlessly capture two colors for A|B comparison!
        activeSlot = slot == 1 ? 2 : 1;
        pendingInjectSlot = slot;
        Toast.makeText(this, (automatic ? "已抓取并裁出" : "已抓取") + "淘宝款色" + (slot == 1 ? " A" : " B") + "，正在载入悬浮试穿窗…", Toast.LENGTH_SHORT).show();
        expandPopup();
    }

    private void injectSlotIntoPopupWebView(int slot, int attempt) {
        if (popupWebView == null || stopping) return;
        if (!popupPageReady) {
            pendingInjectSlot = slot;
            return;
        }
        try {
            byte[] jpeg = CaptureSlots.readBestJpegBytes(this, slot);
            if (jpeg == null || jpeg.length == 0) return;
            String dataUrl = "data:image/jpeg;base64," + Base64.encodeToString(jpeg, Base64.NO_WRAP);
            String label = "淘宝款色" + (slot == 1 ? "A" : "B");
            String js = "(function(){"
                + "if(location.hash.indexOf('#/vtryon')!==0){location.hash='#/vtryon';return 'NAV';}"
                + "if(typeof window.__dalemeReceiveNativeCapture==='function'){"
                + "window.__dalemeReceiveNativeCapture(" + slot + "," + JSONObject.quote(dataUrl) + "," + JSONObject.quote(label) + ");"
                + "return 'OK';}"
                + "return 'WAIT';})()";
            popupWebView.evaluateJavascript(js, value -> {
                if (value == null || !value.contains("OK")) {
                    if (attempt < 8) {
                        handler.postDelayed(() -> injectSlotIntoPopupWebView(slot, attempt + 1), 420);
                    }
                }
            });
        } catch (IOException error) {
            Toast.makeText(this, "读取抓拍图失败，请重试", Toast.LENGTH_SHORT).show();
        }
    }

    private void onShotTimeout() {
        if (capturingSlot == 0) return;
        onShotError("未能获取当前画面（可先轻滑一下淘宝商品图再点「抓图」）");
    }

    private void onShotError(String msg) {
        handler.removeCallbacks(shotTimeout);
        capturingSlot = 0;
        pauseFrames();
        Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
        expandPopup();
    }

    private boolean visible(Bitmap frame) {
        int lightPixels = 0;
        int darkest = 255;
        int brightest = 0;
        for (int y = 2; y <= 10; y++) {
            for (int x = 2; x <= 10; x++) {
                int pixel = frame.getPixel(x * frame.getWidth() / 12, y * frame.getHeight() / 12);
                int level = Math.max(Math.max((pixel >> 16) & 255, (pixel >> 8) & 255), pixel & 255);
                if (level > 24) lightPixels++;
                darkest = Math.min(darkest, level);
                brightest = Math.max(brightest, level);
            }
        }
        return lightPixels >= 6 && brightest - darkest >= 12;
    }

    private void pauseFrames() {
        if (reader == null) return;
        ImageReader paused = reader;
        reader = null;
        try {
            if (display != null) display.setSurface(null);
        } catch (RuntimeException ignored) {
        } finally {
            try { paused.close(); } catch (RuntimeException ignored) { }
        }
    }

    private void releaseProjectionOnly() {
        handler.removeCallbacks(shotTimeout);
        capturingSlot = 0;
        if (display != null) {
            try { display.release(); } catch (RuntimeException ignored) { }
            display = null;
        }
        if (reader != null) {
            try { reader.close(); } catch (RuntimeException ignored) { }
            reader = null;
        }
        if (projection != null) {
            MediaProjection finished = projection;
            projection = null;
            try { finished.stop(); } catch (RuntimeException ignored) { }
        }
    }

    private void openFullApp(boolean importCaptures) {
        showBubble();
        try {
            Intent intent = new Intent(this, WebAppActivity.class)
                .putExtra(WebAppActivity.EXTRA_IMPORT_CAPTURES, importCaptures)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(intent);
        } catch (RuntimeException error) {
            Toast.makeText(this, "请从桌面切换回「搭了么」App", Toast.LENGTH_SHORT).show();
        }
    }

    // ==================== HELPERS ====================

    private TextView headerChip(String label, int fillColor, int textColor, View.OnClickListener click) {
        TextView tv = new TextView(overlayContext);
        tv.setText(label);
        tv.setTextColor(textColor);
        tv.setTextSize(11.5f);
        tv.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        tv.setGravity(Gravity.CENTER);
        tv.setPadding(dp(6), dp(6), dp(6), dp(6));
        tv.setSingleLine(true);
        tv.setMinWidth(dp(34));
        tv.setMinHeight(dp(36));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(fillColor);
        bg.setCornerRadius(dp(2));
        if (fillColor == 0xFF222222) bg.setStroke(dp(1), 0xFF3A3A3A);
        tv.setBackground(bg);
        tv.setOnClickListener(click);
        return tv;
    }

    private LinearLayout.LayoutParams chipLp(int leftMarginDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
        lp.leftMargin = dp(leftMarginDp);
        return lp;
    }

    private DisplayMetrics screenMetrics() {
        DisplayMetrics metrics = new DisplayMetrics();
        if (Build.VERSION.SDK_INT >= 30) {
            Rect b = windows.getMaximumWindowMetrics().getBounds();
            metrics.widthPixels = b.width();
            metrics.heightPixels = b.height();
            metrics.density = overlayContext.getResources().getDisplayMetrics().density;
            metrics.densityDpi = overlayContext.getResources().getDisplayMetrics().densityDpi;
        } else {
            windows.getDefaultDisplay().getRealMetrics(metrics);
        }
        return metrics;
    }

    private int dp(float amount) {
        return Math.round(overlayContext.getResources().getDisplayMetrics().density * amount);
    }

    @Override public void onDestroy() {
        stopping = true;
        running = false;
        deliverFileResult(null);
        handler.removeCallbacksAndMessages(null);
        releaseProjectionOnly();
        detachPopup();
        detachBubble();
        if (studio != null) studio.dispose();
        if (popupWebView != null) {
            try { popupWebView.destroy(); } catch (RuntimeException ignored) { }
            popupWebView = null;
        }
        super.onDestroy();
    }

    /** Popup container that gracefully collapses back to the floating bubble on Back key. */
    private final class PopupContainer extends LinearLayout {
        PopupContainer(Context ctx) { super(ctx); }

        @Override public boolean dispatchKeyEvent(KeyEvent event) {
            if (event.getKeyCode() == KeyEvent.KEYCODE_BACK) {
                if (event.getAction() != KeyEvent.ACTION_UP) return true;
                if (studio != null) studio.back(ProbeService.this::showBubble);
                else showBubble();
                return true;
            }
            return super.dispatchKeyEvent(event);
        }
    }

    /** JS bridge exposed inside the floating popup WebView. */
    final class PopupJsBridge {
        @JavascriptInterface public void captureFromTaobao() {
            handler.post(() -> requestTaobaoCapture(activeSlot));
        }

        @JavascriptInterface public void minimizePopup() {
            handler.post(() -> showBubble());
        }

        @JavascriptInterface public void openFullApp() {
            handler.post(() -> ProbeService.this.openFullApp(false));
        }

        @JavascriptInterface public void reconnect() {
            handler.post(() -> loadPopupWebIfNeeded(true));
        }

        @JavascriptInterface public void openUrlDialog() {
            handler.post(() -> ProbeService.this.openFullApp(false));
        }

        @JavascriptInterface public void importCaptures() {
            handler.post(() -> injectSlotIntoPopupWebView(1, 0));
        }

        @JavascriptInterface public void openArCamera() {
            handler.post(() -> {
                showBubble();
                try {
                    startActivity(new Intent(ProbeService.this, ArCameraActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                } catch (RuntimeException ignored) { }
            });
        }

        @JavascriptInterface public void openNativeTools() {
            handler.post(() -> {
                showBubble();
                try {
                    startActivity(new Intent(ProbeService.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                } catch (RuntimeException ignored) { }
            });
        }
    }
}
