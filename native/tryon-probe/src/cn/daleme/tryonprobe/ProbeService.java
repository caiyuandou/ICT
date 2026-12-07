package cn.daleme.tryonprobe;

import android.app.Notification;
import android.app.Activity;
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
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.Display;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Toast;
import java.io.IOException;

public final class ProbeService extends Service {
    static final String CAPTURE = "cn.daleme.tryonprobe.CAPTURE";
    private static final String STOP = "cn.daleme.tryonprobe.STOP";
    private static final String CHANNEL = "floating-test";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable watch = this::checkForeground;
    private final Runnable timeout = () -> finishCapture(this.display == null
        ? "授权后未检测到淘宝回到前台，可以用系统截图后导入"
        : "系统没有返回可见画面，可以用系统截图后导入");
    private LinearLayout controls;
    private Context overlayContext;
    private WindowManager windows;
    private TaobaoForeground foregroundApp;
    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private long lastInTaobao;
    private long captureVisibleSince;
    private int captureSlot;
    private boolean stopping;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        foregroundApp = new TaobaoForeground(this);
        overlayContext = this;
        if (Build.VERSION.SDK_INT >= 30) {
            Display screen = getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY);
            if (screen != null) overlayContext = createDisplayContext(screen)
                .createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null);
        }
        windows = overlayContext.getSystemService(WindowManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "淘宝取图", NotificationManager.IMPORTANCE_LOW);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if ((intent != null && STOP.equals(intent.getAction())) ||
                !Settings.canDrawOverlays(this) || !TaobaoForeground.hasAccess(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        foreground(projection != null);
        lastInTaobao = SystemClock.elapsedRealtime();
        try {
            if (intent != null && CAPTURE.equals(intent.getAction()) && projection == null) {
                Intent grant = intent.getParcelableExtra("grant");
                if (grant != null) beginCapture(grant, intent.getIntExtra("slot", 1) == 2 ? 2 : 1);
            }
        } catch (RuntimeException error) {
            finishCapture("系统采集授权未生效，可以用系统截图后导入");
        }
        handler.removeCallbacks(watch);
        handler.post(watch);
        return START_NOT_STICKY;
    }

    private void checkForeground() {
        if (stopping) return;
        if (!Settings.canDrawOverlays(this) || !TaobaoForeground.hasAccess(this)) {
            removeControls();
            stopSelf();
            return;
        }
        boolean inTaobao = foregroundApp.isActive();
        long now = SystemClock.elapsedRealtime();
        if (inTaobao) lastInTaobao = now;
        if (!inTaobao || projection != null) removeControls();

        if (projection != null) {
            if (inTaobao) {
                if (captureVisibleSince == 0) captureVisibleSince = now;
                if (display == null && now - captureVisibleSince >= 500) {
                    try { openDisplay(captureSlot); }
                    catch (RuntimeException error) { finishCapture("系统无法采集淘宝画面，可以用系统截图后导入"); }
                }
            } else {
                captureVisibleSince = 0;
                if (display != null) finishCapture("已离开淘宝，取图已取消");
            }
        } else if (inTaobao && controls == null) {
            try { showControls(); }
            catch (RuntimeException error) {
                Toast.makeText(this, "系统不允许在淘宝显示浮窗，可导入截图", Toast.LENGTH_LONG).show();
                stopSelf();
                return;
            }
        } else if (!inTaobao && now - lastInTaobao >= 120_000) {
            stopSelf();
            return;
        }
        handler.postDelayed(watch, 300);
    }

    private void foreground(boolean capturing) {
        PendingIntent open = PendingIntent.getActivity(this, 0, MainActivity.reviewCaptures(this), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, ProbeService.class).setAction(STOP), PendingIntent.FLAG_IMMUTABLE);
        Notification note = new Notification.Builder(this, CHANNEL)
            .setContentTitle("搭了么 · 淘宝取图")
            .setContentText(capturing ? "正在采集当前款色" : "点此核对已采集的商品图")
            .setSmallIcon(android.R.drawable.ic_menu_camera).setContentIntent(open).setOngoing(true)
            .addAction(new Notification.Action.Builder(null, "停止取图", stop).build()).build();
        if (Build.VERSION.SDK_INT >= 34) {
            int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE;
            if (capturing) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
            startForeground(701, note, type);
        } else if (Build.VERSION.SDK_INT >= 29 && capturing) {
            startForeground(701, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else startForeground(701, note);
    }

    private void showControls() {
        LinearLayout panel = new LinearLayout(overlayContext);
        panel.setOrientation(LinearLayout.HORIZONTAL);
        panel.setGravity(Gravity.CENTER_VERTICAL);
        panel.setPadding(AppStyle.dp(overlayContext, 3), 0, AppStyle.dp(overlayContext, 3), 0);
        panel.setBackground(AppStyle.shape(overlayContext, AppStyle.PLUM, 26, Color.TRANSPARENT));
        int slot = CaptureSlots.nextEmpty(this);
        String label = slot == 0 ? "核对两张图" : slot == 1 ? "采集当前款色" : "采集另一款色";
        Button capture = AppStyle.button(overlayContext, label, AppStyle.Action.PRIMARY, view -> takeAction(slot));
        capture.setPadding(AppStyle.dp(overlayContext, 13), 0, AppStyle.dp(overlayContext, 10), 0);
        panel.addView(capture);
        View divider = new View(overlayContext);
        divider.setBackgroundColor(0x65ffffff);
        panel.addView(divider, new LinearLayout.LayoutParams(AppStyle.dp(overlayContext, 1), AppStyle.dp(overlayContext, 18)));
        Button close = AppStyle.button(overlayContext, "×", AppStyle.Action.PRIMARY, view -> {
            removeControls();
            stopSelf();
        });
        close.setTextSize(19);
        close.setContentDescription("关闭淘宝取图浮窗");
        panel.addView(close, new LinearLayout.LayoutParams(AppStyle.dp(overlayContext, 44), -2));
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(-2, -2,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.END | Gravity.CENTER_VERTICAL;
        params.x = AppStyle.dp(overlayContext, 10);
        windows.addView(panel, params);
        controls = panel;
    }

    private void takeAction(int slot) {
        if (!foregroundApp.isActive()) { removeControls(); return; }
        try {
            if (slot == 0) {
                startActivity(MainActivity.reviewCaptures(this));
                removeControls();
                stopSelf();
            } else {
                Intent request = new Intent(this, CaptureActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                request.putExtra("slot", slot);
                startActivity(request);
                removeControls();
            }
        } catch (RuntimeException error) {
            String message = slot == 0 ? "请返回搭了么核对商品图" : "无法打开系统采集授权，可截图后导入";
            Toast.makeText(this, message, Toast.LENGTH_LONG).show();
        }
    }

    private void removeControls() {
        if (controls == null) return;
        windows.removeView(controls);
        controls = null;
    }

    private void beginCapture(Intent grant, int slot) {
        foreground(true);
        removeControls();
        captureSlot = slot;
        captureVisibleSince = 0;
        MediaProjectionManager manager = getSystemService(MediaProjectionManager.class);
        projection = manager.getMediaProjection(Activity.RESULT_OK, grant);
        if (projection == null) throw new IllegalStateException("Missing projection");
        MediaProjection authorized = projection;
        projection.registerCallback(new MediaProjection.Callback() {
            @Override public void onStop() {
                if (projection == authorized) finishCapture("屏幕采集已停止");
            }
        }, handler);
        handler.postDelayed(timeout, 9_000);
    }

    private void openDisplay(int slot) {
        DisplayMetrics metrics = new DisplayMetrics();
        windows.getDefaultDisplay().getRealMetrics(metrics);
        Rect bounds = Build.VERSION.SDK_INT >= 30 ? windows.getMaximumWindowMetrics().getBounds()
            : new Rect(0, 0, metrics.widthPixels, metrics.heightPixels);
        int width = bounds.width();
        int height = bounds.height();
        reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2);
        reader.setOnImageAvailableListener(source -> readFrame(source, slot), handler);
        display = projection.createVirtualDisplay("Daleme one-frame probe", width, height, metrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, handler);
    }

    private void readFrame(ImageReader source, int slot) {
        if (reader != source) return;
        String status = null;
        try (Image image = source.acquireLatestImage()) {
            if (image == null) return;
            if (!foregroundApp.isActive()) {
                handler.post(() -> { if (reader == source) finishCapture("已离开淘宝，取图已取消"); });
                return;
            }
            Image.Plane plane = image.getPlanes()[0];
            Bitmap padded = Bitmap.createBitmap(plane.getRowStride() / plane.getPixelStride(), image.getHeight(), Bitmap.Config.ARGB_8888);
            padded.copyPixelsFromBuffer(plane.getBuffer());
            Bitmap frame = Bitmap.createBitmap(padded, 0, 0, image.getWidth(), image.getHeight());
            try {
                if (!visible(frame)) return;
                CaptureSlots.saveCapture(this, slot, frame);
                status = CaptureSlots.nextEmpty(this) == 0
                    ? "两张图已采集，点「核对两张图」"
                    : "已采集一张，请切换到同一商品的另一款色";
            } finally {
                if (frame != padded) frame.recycle();
                padded.recycle();
            }
        } catch (IOException | RuntimeException error) {
            status = "保存采集图失败";
        }
        if (status != null) finishCapture(status);
    }

    private boolean visible(Bitmap frame) {
        int lightPixels = 0;
        int darkest = 255;
        int brightest = 0;
        for (int y = 2; y <= 10; y++) {
            for (int x = 2; x <= 10; x++) {
                int pixel = frame.getPixel(x * frame.getWidth() / 12, y * frame.getHeight() / 12);
                int level = Math.max(Math.max((pixel >> 16) & 255, (pixel >> 8) & 255), pixel & 255);
                if (level > 28) lightPixels++;
                darkest = Math.min(darkest, level);
                brightest = Math.max(brightest, level);
            }
        }
        return lightPixels >= 8 && brightest - darkest >= 16;
    }

    private void finishCapture(String status) {
        handler.removeCallbacks(timeout);
        if (display != null) { display.release(); display = null; }
        if (reader != null) { reader.close(); reader = null; }
        MediaProjection finished = projection;
        projection = null;
        captureVisibleSince = 0;
        if (finished != null) finished.stop();
        if (stopping) return;
        foreground(false);
        Toast.makeText(this, status, Toast.LENGTH_LONG).show();
    }

    @Override public void onDestroy() {
        stopping = true;
        handler.removeCallbacks(watch);
        finishCapture("");
        removeControls();
        super.onDestroy();
    }
}
