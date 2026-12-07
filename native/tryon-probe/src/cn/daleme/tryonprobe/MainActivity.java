package cn.daleme.tryonprobe;

import android.app.Activity;
import android.content.Intent;
import android.content.IntentSender;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.webkit.WebView;
import android.widget.Button;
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
    private static final int EXPORT_BLACK = 101;
    private static final int EXPORT_BROWN = 102;
    private static final int IMPORT_BLACK = 103;
    private static final int IMPORT_BROWN = 104;
    private static final int SETUP_OVERLAY = 1;
    private static final int SETUP_USAGE = 2;
    private int pendingSetup;
    private boolean editingCrop;
    private WebView replay;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved != null) pendingSetup = saved.getInt("pendingSetup");
        home();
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
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int inset = dp(22);
        content.setPadding(inset, inset, inset, inset);
        scroll.addView(content);
        setContentView(scroll);
        return content;
    }

    private void text(LinearLayout parent, String label, int size) {
        TextView view = new TextView(this);
        view.setText(label);
        view.setTextSize(size);
        view.setPadding(0, 0, 0, dp(14));
        parent.addView(view);
    }

    private Button button(LinearLayout parent, String label, View.OnClickListener click) {
        Button button = new Button(this);
        button.setText(label);
        button.setOnClickListener(click);
        parent.addView(button);
        return button;
    }

    private void home() {
        editingCrop = false;
        LinearLayout layout = screen();
        text(layout, "同款两色试穿", 27);
        text(layout, "优衣库 U 工装茄克 486816 · 黑色 / 深棕色", 16);
        button(layout, "开始试穿或查看上次结果", view -> openLiveTryOn());
        if (hasReplay()) button(layout, "查看此次 Aidge 试穿回放", view -> openReplay());
        text(layout, "淘宝原页取图", 21);
        text(layout, "在淘宝打开货号 486816，切换款色后点「试穿取图」。浮窗仅在检测到淘宝在前台时显示。", 15);
        button(layout, "开启浮窗并打开淘宝", view -> {
            if (Settings.canDrawOverlays(this) && TaobaoForeground.hasAccess(this)) openProbe();
            else new android.app.AlertDialog.Builder(this).setTitle("开启淘宝取图")
                .setMessage("悬浮窗权限用于显示取图按钮。使用情况访问权限仅用于在本机判断淘宝是否在前台，应用切换记录不会保存。你也可以直接导入系统截图。")
                .setPositiveButton("去授权", (dialog, which) -> continueProbeSetup())
                .setNegativeButton("导入截图", (dialog, which) -> openShots()).show();
        });
        button(layout, "核对、导入与裁剪", view -> openShots());
        button(layout, "停止浮窗", view -> stopService(new Intent(this, ProbeService.class)));
    }

    private void openLiveTryOn() {
        startActivity(new Intent(this, LiveTryOnActivity.class));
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
        text(layout, "核对、导入与裁剪", 24);
        text(layout, "可使用浮窗采集，也可以先在淘宝用系统截图，再按款色导入。", 15);
        LinearLayout pair = new LinearLayout(this);
        pair.setOrientation(LinearLayout.HORIZONTAL);
        layout.addView(pair);
        for (int slot = 1; slot <= 2; slot++) {
            final int current = slot;
            LinearLayout card = new LinearLayout(this);
            card.setOrientation(LinearLayout.VERTICAL);
            card.setPadding(dp(6), 0, dp(6), 0);
            pair.addView(card, new LinearLayout.LayoutParams(0, -2, 1));
            File raw = CaptureSlots.screen(this, current);
            File garment = CaptureSlots.garment(this, current);
            text(card, CaptureSlots.label(current), 17);
            text(card, garment.isFile() ? "商品图已确认" : raw.isFile() ? "已采集 · 待裁剪" : "待采集", 13);
            button(card, "导入截图", view -> importCapture(current));
            if (!raw.isFile()) continue;
            ImageView image = new ImageView(this);
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inSampleSize = 2;
            image.setImageBitmap(BitmapFactory.decodeFile((garment.isFile() ? garment : raw).getPath(), options));
            image.setScaleType(ImageView.ScaleType.FIT_CENTER);
            card.addView(image, new LinearLayout.LayoutParams(-1, dp(164)));
            button(card, garment.isFile() ? "重新裁剪" : "裁剪外套", view -> openCrop(current));
            if (garment.isFile()) button(card, "导出 JPG", view -> exportGarment(current));
        }
        if (CaptureSlots.garment(this, 1).isFile() && CaptureSlots.garment(this, 2).isFile()) {
            button(layout, "用这两张商品图试穿", view -> openLiveTryOn());
        }
        button(layout, "删除本机采集图", view -> {
            new android.app.AlertDialog.Builder(this).setMessage("删除 App 内保存的原图和裁好的商品图？")
                .setNegativeButton("取消", null).setPositiveButton("删除", (dialog, which) -> {
                    for (int slot = 1; slot <= 2; slot++) CaptureSlots.delete(this, slot);
                    openShots();
                }).show();
        });
        button(layout, "返回", view -> home());
    }

    private void openCrop(int slot) {
        Bitmap original = BitmapFactory.decodeFile(CaptureSlots.screen(this, slot).getPath());
        if (original == null) {
            Toast.makeText(this, "无法读取采集图，请重新取图", Toast.LENGTH_LONG).show();
            return;
        }
        editingCrop = true;
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        int inset = dp(14);
        layout.setPadding(inset, inset, inset, inset);
        setContentView(layout);
        text(layout, "裁剪外套 · " + CaptureSlots.label(slot), 22);
        text(layout, "从外套的一角拖到对角，把衣领、袖口和下摆框进去。", 14);

        Rect selection = new Rect();
        TextView size = new TextView(this);
        size.setText("请选择商品图区域");
        Button save = new Button(this);
        save.setText("确认保存 " + CaptureSlots.label(slot));
        save.setEnabled(false);
        CropSelectionView crop = new CropSelectionView(this, original, pixels -> {
            selection.set(pixels);
            int width = selection.width();
            int height = selection.height();
            boolean largeEnough = width >= CropSelectionView.MIN_EDGE && height >= CropSelectionView.MIN_EDGE;
            size.setText(width + " × " + height + " 像素" + (largeEnough ? "" : " · 宽高至少 256 像素"));
            save.setEnabled(largeEnough);
        });
        layout.addView(crop, new LinearLayout.LayoutParams(-1, 0, 1));
        layout.addView(size);
        layout.addView(save);
        button(layout, "返回款色核对", view -> openShots());
        save.setOnClickListener(view -> {
            Bitmap garment = Bitmap.createBitmap(original, selection.left, selection.top, selection.width(), selection.height());
            try {
                CaptureSlots.write(CaptureSlots.garment(this, slot), garment);
                openShots();
            } catch (IOException error) {
                Toast.makeText(this, "商品图保存失败", Toast.LENGTH_LONG).show();
            } finally {
                if (garment != original) garment.recycle();
            }
        });
    }

    private void exportGarment(int slot) {
        Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/jpeg");
        save.putExtra(Intent.EXTRA_TITLE, slot == 1 ? "486816-09-black.jpg" : "486816-38-dark-brown.jpg");
        startActivityForResult(save, slot == 1 ? EXPORT_BLACK : EXPORT_BROWN);
    }

    private void importCapture(int slot) {
        Intent choose = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
        try { startActivityForResult(choose, slot == 1 ? IMPORT_BLACK : IMPORT_BROWN); }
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
        if (request == IMPORT_BLACK || request == IMPORT_BROWN) {
            saveImportedCapture(data.getData(), request == IMPORT_BLACK ? 1 : 2);
            return;
        }
        if (request != EXPORT_BLACK && request != EXPORT_BROWN) return;
        int slot = request == EXPORT_BLACK ? 1 : 2;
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
