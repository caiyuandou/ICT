package cn.daleme.tryonprobe;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.util.AtomicFile;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

final class CaptureSlots {
    private static final int SAMPLE_EDGE = 280;

    static String label(int slot) { return "款色 " + slot; }

    static int nextEmpty(Context context) {
        for (int slot = 1; slot <= 2; slot++) {
            if (!screen(context, slot).isFile()) return slot;
        }
        return 0;
    }

    static File screen(Context context, int slot) {
        return new File(context.getFilesDir(), "taobao-slot-" + slot + ".jpg");
    }

    static File garment(Context context, int slot) {
        return new File(context.getFilesDir(), "taobao-garment-" + slot + ".jpg");
    }

    static boolean saveCapture(Context context, int slot, Bitmap bitmap) throws IOException {
        clearCrop(context, slot);
        write(screen(context, slot), bitmap);
        Rect bounds = autoBounds(bitmap);
        if (bounds == null) {
            bounds = taobaoHeroFallbackBounds(bitmap);
        }
        if (bounds == null) return false;
        try {
            saveCrop(context, slot, bitmap, bounds, true);
            return true;
        } catch (IOException error) {
            Log.w("DalemeCapture", "Could not save the suggested crop", error);
            return false;
        }
    }

    /**
     * When capturing directly on a Taobao/Tmall product detail page (not full-screen gallery viewer),
     * the hero product photo occupies the upper-middle square/3:4 area below the status bar and above price/cart UI.
     */
    private static Rect taobaoHeroFallbackBounds(Bitmap original) {
        int w = original.getWidth();
        int h = original.getHeight();
        if (w < CropSelectionView.MIN_EDGE || h < CropSelectionView.MIN_EDGE) return null;
        if (h < w * 1.25f) return null;
        int top = Math.round(h * 0.07f);
        int cropH = Math.min(Math.round(w * 1.15f), Math.round(h * 0.54f));
        if (top + cropH > h) cropH = h - top;
        if (cropH < CropSelectionView.MIN_EDGE) return null;
        return new Rect(0, top, w, top + cropH);
    }

    /** Reads the best available image for a slot, resized to max 1080px JPEG for fast WebView injection. */
    static byte[] readBestJpegBytes(Context context, int slot) throws IOException {
        File file = garment(context, slot);
        if (!file.isFile()) file = screen(context, slot);
        if (!file.isFile()) return null;
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(file.getPath(), opts);
        int maxEdge = Math.max(opts.outWidth, opts.outHeight);
        opts.inJustDecodeBounds = false;
        opts.inSampleSize = maxEdge > 1200 ? Math.max(1, maxEdge / 1080) : 1;
        Bitmap bmp = BitmapFactory.decodeFile(file.getPath(), opts);
        if (bmp == null) throw new IOException("Cannot decode captured image");
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 90, out);
            return out.toByteArray();
        } finally {
            bmp.recycle();
        }
    }

    static void delete(Context context, int slot) {
        new AtomicFile(screen(context, slot)).delete();
        clearCrop(context, slot);
    }

    private static void clearCrop(Context context, int slot) {
        new AtomicFile(garment(context, slot)).delete();
        crops(context).edit().remove("bounds-" + slot).remove("auto-" + slot).apply();
    }

    static boolean isAutomatic(Context context, int slot) {
        return crops(context).getBoolean("auto-" + slot, false);
    }

    static Rect cropBounds(Context context, int slot, Bitmap original) {
        String value = crops(context).getString("bounds-" + slot, "");
        Rect bounds = Rect.unflattenFromString(value);
        Rect frame = new Rect(0, 0, original.getWidth(), original.getHeight());
        return bounds != null && frame.contains(bounds) ? bounds : null;
    }

    static void saveCrop(Context context, int slot, Bitmap original, Rect bounds, boolean automatic) throws IOException {
        Bitmap garment = Bitmap.createBitmap(original, bounds.left, bounds.top, bounds.width(), bounds.height());
        try {
            write(garment(context, slot), garment);
            crops(context).edit().putString("bounds-" + slot, bounds.flattenToString())
                .putBoolean("auto-" + slot, automatic).apply();
        } finally {
            if (garment != original) garment.recycle();
        }
    }

    private static SharedPreferences crops(Context context) {
        return context.getSharedPreferences("local-crop-bounds", Context.MODE_PRIVATE);
    }

    private static Rect autoBounds(Bitmap original) {
        float scale = Math.min(1f, SAMPLE_EDGE / (float) Math.max(original.getWidth(), original.getHeight()));
        int width = Math.max(1, Math.round(original.getWidth() * scale));
        int height = Math.max(1, Math.round(original.getHeight() * scale));
        Bitmap sample = Bitmap.createScaledBitmap(original, width, height, true);
        try {
            int[] pixels = new int[width * height];
            sample.getPixels(pixels, 0, width, 0, 0, width, height);
            int[] bounds = GarmentCrop.find(pixels, width, height);
            if (bounds == null) return null;
            float horizontal = original.getWidth() / (float) width;
            float vertical = original.getHeight() / (float) height;
            Rect result = new Rect(Math.round(bounds[0] * horizontal), Math.round(bounds[1] * vertical),
                Math.round(bounds[2] * horizontal), Math.round(bounds[3] * vertical));
            return result.width() >= CropSelectionView.MIN_EDGE && result.height() >= CropSelectionView.MIN_EDGE ? result : null;
        } finally {
            if (sample != original) sample.recycle();
        }
    }

    private static void write(File destination, Bitmap bitmap) throws IOException {
        AtomicFile file = new AtomicFile(destination);
        FileOutputStream output = file.startWrite();
        try {
            if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 95, output)) throw new IOException("JPEG encoding failed");
            file.finishWrite(output);
        } catch (IOException | RuntimeException error) {
            file.failWrite(output);
            throw error;
        }
    }
}
