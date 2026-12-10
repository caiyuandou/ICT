package cn.daleme.tryonprobe;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.util.AtomicFile;
import android.util.Log;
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
        if (bounds == null) return false;
        try {
            saveCrop(context, slot, bitmap, bounds, true);
            return true;
        } catch (IOException error) {
            Log.w("DalemeCapture", "Could not save the suggested crop", error);
            return false;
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
