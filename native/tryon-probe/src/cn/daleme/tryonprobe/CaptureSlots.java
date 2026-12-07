package cn.daleme.tryonprobe;

import android.content.Context;
import android.graphics.Bitmap;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

final class CaptureSlots {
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

    static void saveCapture(Context context, int slot, Bitmap bitmap) throws IOException {
        write(screen(context, slot), bitmap);
        new AtomicFile(garment(context, slot)).delete();
    }

    static void delete(Context context, int slot) {
        new AtomicFile(screen(context, slot)).delete();
        new AtomicFile(garment(context, slot)).delete();
    }

    static void write(File destination, Bitmap bitmap) throws IOException {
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
