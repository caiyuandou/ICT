package cn.daleme.tryonprobe;

import android.content.res.AssetManager;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import org.tensorflow.lite.DataType;
import org.tensorflow.lite.Interpreter;

final class ArPoseModel implements AutoCloseable {
    private static final int SIZE = 192;
    private final Interpreter interpreter;
    private final ByteBuffer pixels = ByteBuffer.allocateDirect(SIZE * SIZE * 3).order(ByteOrder.nativeOrder());
    private final float[][][][] output = new float[1][1][17][3];

    ArPoseModel(AssetManager assets) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (InputStream input = assets.open("ar-movenet.tflite")) {
            byte[] buffer = new byte[16384];
            int count;
            while ((count = input.read(buffer)) != -1) bytes.write(buffer, 0, count);
        }
        ByteBuffer model = ByteBuffer.allocateDirect(bytes.size()).order(ByteOrder.nativeOrder());
        model.put(bytes.toByteArray()).rewind();
        interpreter = new Interpreter(model, new Interpreter.Options().setNumThreads(2));
        if (interpreter.getInputTensor(0).dataType() != DataType.UINT8) {
            interpreter.close();
            throw new IOException("姿态模型的输入格式不正确。");
        }
    }

    ArPose.Point[] estimate(int[] rgb, int width, int height) {
        float scale = SIZE / (float) Math.max(width, height);
        float left = (SIZE - width * scale) * .5f, top = (SIZE - height * scale) * .5f;
        pixels.rewind();
        for (int y = 0; y < SIZE; y++) {
            float sy = (y + .5f - top) / scale;
            int row = (int) sy * width;
            for (int x = 0; x < SIZE; x++) {
                float sx = (x + .5f - left) / scale;
                int color = sx >= 0 && sx < width && sy >= 0 && sy < height ? rgb[row + (int) sx] : 0;
                pixels.put((byte) (color >>> 16)).put((byte) (color >>> 8)).put((byte) color);
            }
        }
        pixels.rewind();
        interpreter.run(pixels, output);
        ArPose.Point[] result = new ArPose.Point[17];
        for (int i = 0; i < result.length; i++) {
            float[] keypoint = output[0][0][i];
            result[i] = new ArPose.Point((keypoint[1] * SIZE - left) / scale, (keypoint[0] * SIZE - top) / scale, keypoint[2]);
        }
        return result;
    }

    @Override public void close() { interpreter.close(); }
}
