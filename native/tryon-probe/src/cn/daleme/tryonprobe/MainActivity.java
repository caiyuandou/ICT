package cn.daleme.tryonprobe;

import android.app.Activity;
import android.content.Intent;
import android.content.IntentSender;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.Matrix;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

public final class MainActivity extends Activity {
    private static final int EXPORT_FIRST = 101;
    private static final int EXPORT_SECOND = 102;
    private static final int IMPORT_FIRST = 103;
    private static final int IMPORT_SECOND = 104;
    private static final int SETUP_OVERLAY = 1;
    private static final int SETUP_USAGE = 2;
    private static final String REVIEW_CAPTURES = "cn.daleme.tryonprobe.REVIEW_CAPTURES";
    static final String ACTION_START_TAOBAO_CAPTURE = "cn.daleme.tryonprobe.START_TAOBAO_CAPTURE";
    private int pendingSetup;
    private boolean editingCrop;
    private WebView replay;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved != null) pendingSetup = saved.getInt("pendingSetup");
        showEntry(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        showEntry(intent);
    }

    static Intent reviewCaptures(Context context) {
        return new Intent(context, MainActivity.class).setAction(REVIEW_CAPTURES)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }

    private void showEntry(Intent intent) {
        if (REVIEW_CAPTURES.equals(intent.getAction())) openShots();
        else if (ACTION_START_TAOBAO_CAPTURE.equals(intent.getAction())) {
            home();
            requestProbe();
        } else home();
    }

    @Override protected void onResume() {
        super.onResume();
        int returning = pendingSetup;
        if (returning == 0) return;
        pendingSetup = 0;
        boolean granted = returning == SETUP_OVERLAY ? Settings.canDrawOverlays(this) : TaobaoForeground.hasAccess(this);
        if (granted) continueProbeSetup();
        else Toast.makeText(this, "可以在「核对、导入与裁剪」中使用系统截图", Toast.LENGTH_LONG).show();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putInt("pendingSetup", pendingSetup);
    }

    private LinearLayout screen() {
        ScrollView scroll = new ScrollView(this);
        LinearLayout content = AppStyle.page(scroll);
        setContentView(scroll);
        return content;
    }

    private void back(LinearLayout parent, String label, View.OnClickListener click) {
        Button button = AppStyle.button(this, "‹  " + label, AppStyle.Action.QUIET, click);
        button.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        parent.addView(button, new LinearLayout.LayoutParams(-2, -2));
    }

    private Button button(LinearLayout parent, String label, View.OnClickListener click) {
        return AppStyle.action(parent, label, AppStyle.Action.SECONDARY, click);
    }

    private void home() {
        editingCrop = false;
        LinearLayout layout = screen();

        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        TextView mark = AppStyle.label(this, "搭", 17, AppStyle.WHITE, true);
        mark.setGravity(Gravity.CENTER);
        mark.setBackground(AppStyle.shape(this, AppStyle.PLUM, 12, Color.TRANSPARENT));
        mark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        bar.addView(mark, new LinearLayout.LayoutParams(dp(36), dp(36)));
        TextView wordmark = AppStyle.label(this, "搭了么", 20, AppStyle.INK, true);
        LinearLayout.LayoutParams brand = new LinearLayout.LayoutParams(0, -2, 1);
        brand.leftMargin = dp(9);
        bar.addView(wordmark, brand);
        bar.addView(AppStyle.button(this, "上次试穿", AppStyle.Action.QUIET,
            view -> openLiveTryOn(false, true)), new LinearLayout.LayoutParams(-2, -2));
        layout.addView(bar);
        AppStyle.space(layout, 17);
        layout.addView(homeCover(), new LinearLayout.LayoutParams(-1, dp(328)));

        AppStyle.space(layout, 14);
        AppStyle.action(layout, "进入完整版搭了么（真人试穿 · AI助手）  →", AppStyle.Action.PRIMARY,
            view -> startActivity(new Intent(this, WebAppActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)));
        AppStyle.action(layout, "相机试穿 · 深棕外套  →", AppStyle.Action.SECONDARY,
            view -> startActivity(new Intent(this, ArCameraActivity.class)));
        AppStyle.action(layout, "穿搭聊天  →", AppStyle.Action.PRIMARY,
            view -> startActivity(new Intent(this, OutfitChatActivity.class)));
        AppStyle.action(layout, "买前点评  →", AppStyle.Action.PRIMARY,
            view -> startActivity(new Intent(this, OutfitReviewActivity.class)));
        AppStyle.action(layout, "商品对比与评价  →", AppStyle.Action.SECONDARY,
            view -> startActivity(new Intent(this, ShoppingInsightsActivity.class)));
        Button capture = AppStyle.action(layout, "去淘宝采集商品图   →", AppStyle.Action.PRIMARY, view -> requestProbe());
        capture.setTextSize(15);
        capture.setMinimumHeight(dp(52));
        button(layout, "从相册选图试穿", view -> openLiveTryOn(false, false));
        AppStyle.space(layout, 9);
        LinearLayout tools = new LinearLayout(this);
        tools.addView(AppStyle.button(this, "核对、导入与裁剪", AppStyle.Action.QUIET, view -> openShots()),
            new LinearLayout.LayoutParams(0, -2, 3));
        tools.addView(AppStyle.button(this, "停止浮窗", AppStyle.Action.QUIET,
            view -> stopService(new Intent(this, ProbeService.class))), new LinearLayout.LayoutParams(0, -2, 2));
        layout.addView(tools);
        if (hasReplay()) button(layout, "查看试穿示例", view -> openReplay());
    }

    private View homeCover() {
        LinearLayout cover = new LinearLayout(this);
        cover.setBackground(AppStyle.shape(this, AppStyle.TINT, 24, Color.TRANSPARENT));
        cover.setClipToOutline(true);
        LinearLayout copy = AppStyle.vertical(this);
        copy.setGravity(Gravity.CENTER_VERTICAL);
        copy.setPadding(dp(17), dp(16), dp(8), dp(16));
        int screenWidth = getResources().getConfiguration().screenWidthDp;
        int headline = screenWidth >= 400 ? 36 : screenWidth >= 360 ? 30 : 25;
        TextView title = AppStyle.text(copy, "同款\n两色试穿", headline, AppStyle.PLUM, true, 15);
        AppStyle.heading(title);
        AppStyle.text(copy, "选同一件外套的两种颜色，看看上身效果。", 13, AppStyle.MUTED, false, 0);
        cover.addView(copy, new LinearLayout.LayoutParams(0, -1, 1));
        try (InputStream artwork = getAssets().open("home-coat-look.jpg")) {
            Bitmap bitmap = BitmapFactory.decodeStream(artwork);
            if (bitmap == null) return cover;
            ImageView photo = AppStyle.photo(this, bitmap, 0);
            photo.setScaleType(ImageView.ScaleType.MATRIX);
            photo.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
                int width = right - left;
                int height = bottom - top;
                float scale = Math.max(width / (float) bitmap.getWidth(), height / (float) bitmap.getHeight());
                Matrix position = new Matrix();
                position.setScale(scale, scale);
                position.postTranslate((width - bitmap.getWidth() * scale) / 2, 0);
                photo.setImageMatrix(position);
            });
            photo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            cover.addView(photo, new LinearLayout.LayoutParams(0, -1, 1.08f));
        } catch (IOException ignored) {
            // The home actions remain available when the cover cannot be read.
        }
        return cover;
    }

    private void requestProbe() {
        if (Settings.canDrawOverlays(this) && TaobaoForeground.hasAccess(this)) {
            openProbe();
            return;
        }
        new android.app.AlertDialog.Builder(this).setTitle("开启淘宝取图")
            .setMessage("悬浮窗权限用于显示取图按钮。使用情况访问权限仅在本机判断淘宝是否在前台，应用切换记录不会保存。也可以直接导入系统截图。")
            .setPositiveButton("去授权", (dialog, which) -> continueProbeSetup())
            .setNegativeButton("导入截图", (dialog, which) -> openShots()).show();
    }

    private void openLiveTryOn(boolean useCaptures, boolean restore) {
        startActivity(new Intent(this, LiveTryOnActivity.class)
            .putExtra(LiveTryOnActivity.USE_CAPTURES, useCaptures)
            .putExtra(LiveTryOnActivity.RESTORE_COMPARISON, restore));
    }

    private boolean hasReplay() {
        try (InputStream replayAsset = getAssets().open("replay.html")) { return true; }
        catch (IOException error) { return false; }
    }

    private void continueProbeSetup() {
        try {
            if (!Settings.canDrawOverlays(this)) {
                pendingSetup = SETUP_OVERLAY;
                startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
            } else if (!TaobaoForeground.hasAccess(this)) {
                pendingSetup = SETUP_USAGE;
                startActivity(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
            } else openProbe();
        } catch (RuntimeException error) {
            pendingSetup = 0;
            Toast.makeText(this, "系统未打开设置，可在应用内导入截图", Toast.LENGTH_LONG).show();
        }
    }

    private boolean armOverlay() {
        try {
            startForegroundService(new Intent(this, ProbeService.class));
            return true;
        } catch (RuntimeException error) {
            Toast.makeText(this, "系统未能启动取图，可以直接导入截图", Toast.LENGTH_LONG).show();
            return false;
        }
    }

    private void openProbe() {
        if (!armOverlay() || launchTaobao()) return;
        stopService(new Intent(this, ProbeService.class));
        new android.app.AlertDialog.Builder(this).setTitle("无法自动打开淘宝")
            .setMessage("可手动切换到淘宝，或用手机系统截图后按款色导入。浮窗只在能确认淘宝在前台时显示。")
            .setPositiveButton("导入截图", (dialog, which) -> openShots())
            .setNeutralButton("手动打开淘宝", (dialog, which) -> {
                if (armOverlay()) Toast.makeText(this, "请切换到淘宝商品页", Toast.LENGTH_SHORT).show();
            })
            .setNegativeButton("取消", null).show();
    }

    private boolean launchTaobao() {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                IntentSender frontDoor = getPackageManager().getLaunchIntentSenderForPackage(ForegroundState.TAOBAO);
                startIntentSender(frontDoor, null, 0, 0, 0);
                return true;
            } catch (IntentSender.SendIntentException | RuntimeException ignored) {
                // Older or vendor-specific launch handling may still accept an ordinary intent.
            }
        }
        try {
            Intent launch = getPackageManager().getLaunchIntentForPackage(ForegroundState.TAOBAO);
            if (launch == null) launch = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                .setPackage(ForegroundState.TAOBAO);
            startActivity(launch);
            return true;
        } catch (RuntimeException error) { return false; }
    }

    private void openReplay() {
        replay = new WebView(this);
        replay.getSettings().setJavaScriptEnabled(true);
        replay.getSettings().setAllowContentAccess(false);
        replay.getSettings().setBlockNetworkLoads(true);
        setContentView(replay);
        replay.loadUrl("file:///android_asset/replay.html");
    }

    private void openShots() {
        editingCrop = false;
        LinearLayout layout = screen();
        back(layout, "首页", view -> home());
        AppStyle.heading(AppStyle.text(layout, "核对商品图", 28, AppStyle.INK, true, 8));
        AppStyle.text(layout, "核对两张图的款色和裁剪范围，裁偏了可以调整。", 14, AppStyle.MUTED, false, 17);
        LinearLayout pair = new LinearLayout(this);
        pair.setOrientation(LinearLayout.HORIZONTAL);
        layout.addView(pair);
        for (int slot = 1; slot <= 2; slot++) {
            final int current = slot;
            LinearLayout card = AppStyle.surface(this, 11);
            LinearLayout.LayoutParams column = new LinearLayout.LayoutParams(0, -2, 1);
            if (slot == 2) column.leftMargin = dp(10);
            pair.addView(card, column);
            File raw = CaptureSlots.screen(this, current);
            File garment = CaptureSlots.garment(this, current);
            AppStyle.text(card, CaptureSlots.label(current), 16, AppStyle.INK, true, 5);
            String status = garment.isFile()
                ? CaptureSlots.isAutomatic(this, current) ? "已自动裁剪 · 待核对" : "商品图已确认"
                : raw.isFile() ? "已采集 · 待裁剪" : "待采集";
            AppStyle.text(card, status,
                12, AppStyle.MUTED, false, 10);
            if (!raw.isFile()) {
                TextView empty = AppStyle.label(this, "+", 28, AppStyle.PLUM, false);
                empty.setGravity(Gravity.CENTER);
                empty.setBackground(AppStyle.shape(this, AppStyle.TINT, 14, Color.TRANSPARENT));
                empty.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
                empty.setOnClickListener(view -> importCapture(current));
                card.addView(empty, new LinearLayout.LayoutParams(-1, dp(156)));
                button(card, "导入截图", view -> importCapture(current));
                continue;
            }
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inSampleSize = 2;
            Bitmap thumbnail = BitmapFactory.decodeFile((garment.isFile() ? garment : raw).getPath(), options);
            ImageView image = AppStyle.photo(this, thumbnail, 14);
            image.setContentDescription(CaptureSlots.label(current) + "的商品预览");
            card.addView(image, new LinearLayout.LayoutParams(-1, dp(156)));
            AppStyle.action(card, garment.isFile() ? "调整裁剪" : "裁剪商品",
                garment.isFile() ? AppStyle.Action.SECONDARY : AppStyle.Action.PRIMARY, view -> openCrop(current));
            button(card, "导入截图", view -> importCapture(current));
            if (garment.isFile()) AppStyle.action(card, "导出 JPG", AppStyle.Action.QUIET, view -> exportGarment(current));
            AppStyle.action(card, "移除此图", AppStyle.Action.DANGER, view -> new android.app.AlertDialog.Builder(this)
                .setMessage("移除" + CaptureSlots.label(current) + "的采集图和裁剪图？")
                .setNegativeButton("取消", null).setPositiveButton("移除", (dialog, which) -> {
                    stopService(new Intent(this, ProbeService.class));
                    CaptureSlots.delete(this, current);
                    openShots();
                }).show());
        }
        AppStyle.space(layout, 8);
        if (CaptureSlots.garment(this, 1).isFile() || CaptureSlots.screen(this, 1).isFile()
                || CaptureSlots.garment(this, 2).isFile() || CaptureSlots.screen(this, 2).isFile()) {
            AppStyle.action(layout, "导入搭了么真人试穿台  →", AppStyle.Action.PRIMARY, view -> {
                startActivity(new Intent(this, WebAppActivity.class)
                    .putExtra(WebAppActivity.EXTRA_IMPORT_CAPTURES, true)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
                finish();
            });
        }
        if (CaptureSlots.garment(this, 1).isFile() && CaptureSlots.garment(this, 2).isFile()) {
            AppStyle.action(layout, "用这两张商品图试穿（原生页）", AppStyle.Action.SECONDARY, view -> openLiveTryOn(true, false));
        }
        int next = CaptureSlots.nextEmpty(this);
        if (next != 0) AppStyle.action(layout, "去淘宝采集" + CaptureSlots.label(next),
            AppStyle.Action.PRIMARY, view -> requestProbe());
        if (next != 1 || CaptureSlots.screen(this, 2).isFile()) AppStyle.action(layout, "清空采集图，换一件商品", AppStyle.Action.DANGER, view -> {
            new android.app.AlertDialog.Builder(this).setMessage("删除 App 内保存的原图和裁好的商品图？")
                .setNegativeButton("取消", null).setPositiveButton("删除", (dialog, which) -> {
                    stopService(new Intent(this, ProbeService.class));
                    for (int slot = 1; slot <= 2; slot++) CaptureSlots.delete(this, slot);
                    openShots();
                }).show();
        });
    }

    private void openCrop(int slot) {
        Bitmap original = BitmapFactory.decodeFile(CaptureSlots.screen(this, slot).getPath());
        if (original == null) {
            Toast.makeText(this, "无法读取采集图，请重新取图", Toast.LENGTH_LONG).show();
            return;
        }
        editingCrop = true;
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(AppStyle.PAPER);
        LinearLayout layout = AppStyle.vertical(this);
        int inset = dp(18);
        layout.setPadding(inset, dp(5), inset, dp(12));
        int layoutWidth = dp(Math.min(520, getResources().getConfiguration().screenWidthDp));
        root.addView(layout, new FrameLayout.LayoutParams(layoutWidth, -1, Gravity.CENTER_HORIZONTAL));
        setContentView(root);
        back(layout, "核对商品图", view -> openShots());
        AppStyle.text(layout, "裁剪商品  ·  " + CaptureSlots.label(slot), 25, AppStyle.INK, true, 8);
        AppStyle.text(layout, "拖动边缘微调，或重新框选完整外套。", 14, AppStyle.MUTED, false, 14);

        Rect saved = CaptureSlots.cropBounds(this, slot, original);
        Rect selection = saved == null ? new Rect() : new Rect(saved);
        TextView size = AppStyle.label(this, selection.isEmpty() ? "请拖动选择商品图区域"
            : selection.width() + " × " + selection.height() + " 像素", 13, AppStyle.MUTED, false);
        size.setGravity(Gravity.CENTER);
        Button save = AppStyle.button(this, "确认保存 " + CaptureSlots.label(slot), AppStyle.Action.PRIMARY, null);
        save.setEnabled(!selection.isEmpty());
        CropSelectionView crop = new CropSelectionView(this, original, saved, pixels -> {
            selection.set(pixels);
            int width = selection.width();
            int height = selection.height();
            boolean largeEnough = width >= CropSelectionView.MIN_EDGE && height >= CropSelectionView.MIN_EDGE;
            size.setText(width + " × " + height + " 像素" + (largeEnough ? "" : " · 宽高至少 256 像素"));
            save.setEnabled(largeEnough);
        });
        crop.setBackground(AppStyle.shape(this, AppStyle.PHOTO, 18, AppStyle.BORDER));
        crop.setClipToOutline(true);
        layout.addView(crop, new LinearLayout.LayoutParams(-1, 0, 1));
        layout.addView(size, new LinearLayout.LayoutParams(-1, dp(36)));
        layout.addView(save, new LinearLayout.LayoutParams(-1, -2));
        save.setOnClickListener(view -> {
            try {
                CaptureSlots.saveCrop(this, slot, original, selection, false);
                openShots();
            } catch (IOException error) {
                Toast.makeText(this, "商品图保存失败", Toast.LENGTH_LONG).show();
            }
        });
    }

    private void exportGarment(int slot) {
        Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/jpeg");
        save.putExtra(Intent.EXTRA_TITLE, "daleme-garment-" + slot + ".jpg");
        startActivityForResult(save, slot == 1 ? EXPORT_FIRST : EXPORT_SECOND);
    }

    private void importCapture(int slot) {
        Intent choose = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
        try { startActivityForResult(choose, slot == 1 ? IMPORT_FIRST : IMPORT_SECOND); }
        catch (RuntimeException error) { Toast.makeText(this, "系统未能打开图片选择器", Toast.LENGTH_LONG).show(); }
    }

    private void saveImportedCapture(Uri uri, int slot) {
        Bitmap bitmap = null;
        try {
            if (Build.VERSION.SDK_INT >= 28) {
                bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(getContentResolver(), uri), (decoder, image, source) -> {
                    decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                    int edge = Math.max(image.getSize().getWidth(), image.getSize().getHeight());
                    if (edge > 3_200) {
                        decoder.setTargetSize(Math.max(1, Math.round(image.getSize().getWidth() * 3200f / edge)),
                            Math.max(1, Math.round(image.getSize().getHeight() * 3200f / edge)));
                    }
                });
            } else {
                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inJustDecodeBounds = true;
                try (InputStream source = getContentResolver().openInputStream(uri)) { BitmapFactory.decodeStream(source, null, options); }
                int edge = Math.max(options.outWidth, options.outHeight);
                options.inJustDecodeBounds = false;
                options.inSampleSize = Math.max(1, (edge + 3199) / 3200);
                try (InputStream source = getContentResolver().openInputStream(uri)) { bitmap = BitmapFactory.decodeStream(source, null, options); }
            }
            if (bitmap == null) throw new IOException("No decodable image");
            CaptureSlots.saveCapture(this, slot, bitmap);
            openShots();
        } catch (IOException | RuntimeException error) {
            Toast.makeText(this, "截图导入失败，请换一张图片", Toast.LENGTH_LONG).show();
        } finally {
            if (bitmap != null) bitmap.recycle();
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (result != RESULT_OK || data == null || data.getData() == null) return;
        if (request == IMPORT_FIRST || request == IMPORT_SECOND) {
            saveImportedCapture(data.getData(), request == IMPORT_FIRST ? 1 : 2);
            return;
        }
        if (request != EXPORT_FIRST && request != EXPORT_SECOND) return;
        int slot = request == EXPORT_FIRST ? 1 : 2;
        try (FileInputStream source = new FileInputStream(CaptureSlots.garment(this, slot));
             OutputStream destination = getContentResolver().openOutputStream(data.getData())) {
            if (destination == null) throw new IOException("Missing export destination");
            byte[] buffer = new byte[16 * 1024];
            int count;
            while ((count = source.read(buffer)) != -1) destination.write(buffer, 0, count);
        } catch (IOException | SecurityException error) {
            Toast.makeText(this, "导出失败，请重新确认款色图", Toast.LENGTH_LONG).show();
            return;
        }
        Toast.makeText(this, "已导出 " + CaptureSlots.label(slot), Toast.LENGTH_SHORT).show();
    }

    private int dp(int amount) { return Math.round(getResources().getDisplayMetrics().density * amount); }

    @Override public void onBackPressed() {
        if (replay != null) {
            replay.destroy();
            replay = null;
        }
        if (editingCrop) openShots();
        else home();
    }
}
