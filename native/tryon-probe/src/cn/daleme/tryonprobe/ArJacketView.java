package cn.daleme.tryonprobe;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.view.View;
import java.io.IOException;
import java.io.InputStream;

final class ArJacketView extends View {
    private static final float[] BODY_OUTLINE = {180, 51, 240, 51, 259, 76, 299, 92, 322, 117,
        309, 199, 313, 459, 108, 459, 110, 195, 98, 119, 117, 98, 157, 78};
    private static final float[] LEFT_UPPER = {128, 113, 88, 111, 78, 300, 117, 300};
    private static final float[] RIGHT_UPPER = {332, 111, 292, 113, 304, 300, 344, 300};
    private static final float[] LEFT_LOWER = {117, 289, 78, 289, 68, 464, 112, 464};
    private static final float[] RIGHT_LOWER = {344, 289, 304, 289, 309, 464, 357, 464};
    private final Paint bitmapPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Paint guidePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Matrix warp = new Matrix();
    private final Path clip = new Path();
    private final Bitmap jacket;
    private final Bitmap body;
    private final float[] bodyPoints = new float[18];
    private final float[] sourceTriangle = new float[6], targetTriangle = new float[6];
    private Bitmap camera;
    private Bitmap handPatch;
    private int[] handPixels = new int[0];
    private ArPose.Fit fit;
    private boolean enabled = true;

    ArJacketView(Context context) throws IOException {
        super(context);
        try (InputStream asset = context.getAssets().open("ar-jacket-486816-38.png")) {
            jacket = BitmapFactory.decodeStream(asset);
        }
        if (jacket == null || jacket.getWidth() != 420 || jacket.getHeight() != 546) {
            throw new IOException("486816 商品图加载失败。");
        }
        body = Bitmap.createBitmap(420, 546, Bitmap.Config.ARGB_8888);
        Canvas part = new Canvas(body);
        path(BODY_OUTLINE);
        part.clipPath(clip);
        part.drawBitmap(jacket, 0, 0, bitmapPaint);
        guidePaint.setColor(0xaadbcfc5);
        guidePaint.setStyle(Paint.Style.STROKE);
        guidePaint.setStrokeWidth(1.7f);
        setContentDescription("相机试穿预览");
    }

    synchronized void frame(int[] rgb, int width, int height, ArPose.Fit pose) {
        if (camera == null || camera.getWidth() != width || camera.getHeight() != height) {
            camera = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        }
        camera.setPixels(rgb, 0, width, 0, 0, width, height);
        fit = pose;
        postInvalidateOnAnimation();
    }

    synchronized void clear() { camera = null; fit = null; invalidate(); }
    synchronized void overlay(boolean show) { enabled = show; invalidate(); }

    @Override protected synchronized void onDraw(Canvas canvas) {
        canvas.drawColor(0xff201b1d);
        if (camera == null) return;
        int width = camera.getWidth(), height = camera.getHeight();
        // Show the complete captured frame so the displayed geometry and model are in the same coordinates.
        float scale = Math.min(getWidth() / (float) width, getHeight() / (float) height);
        canvas.save();
        canvas.translate((getWidth() - width * scale) * .5f, (getHeight() - height * scale) * .5f);
        canvas.scale(scale, scale);
        canvas.clipRect(0, 0, width, height);
        canvas.drawBitmap(camera, 0, 0, bitmapPaint);
        if (enabled && fit != null) {
            drawArm(canvas, fit.left, true, false);
            drawArm(canvas, fit.right, false, false);
            torso(canvas, fit.torso);
            drawArm(canvas, fit.left, true, true);
            drawArm(canvas, fit.right, false, true);
            hand(canvas, fit.left, fit.width);
            hand(canvas, fit.right, fit.width);
        } else if (enabled) {
            canvas.drawRoundRect(new RectF(width * .18f, height * .19f, width * .82f, height * .84f),
                width * .08f, width * .08f, guidePaint);
        }
        canvas.restore();
    }

    private void drawArm(Canvas canvas, ArPose.Arm arm, boolean left, boolean front) {
        if (arm == null || arm.crossesTorso != front) return;
        float[] upper = left ? LEFT_UPPER : RIGHT_UPPER;
        float[] lower = left ? LEFT_LOWER : RIGHT_LOWER;
        sleeve(canvas, upper, arm.upper);
        if (arm.lower != null) sleeve(canvas, lower, arm.lower);
    }

    private void torso(Canvas canvas, float[] target) {
        for (int row = 0; row <= 2; row++) {
            float t = (row * 273 - 100) / 330f;
            float leftX = mix(target[0], target[6], t), rightX = mix(target[2], target[4], t);
            float leftY = mix(target[1], target[7], t), rightY = mix(target[3], target[5], t);
            float sourceLeft = mix(118, 113, t), sourceRight = mix(302, 308, t);
            for (int col = 0; col <= 2; col++) {
                float u = (col * 210 - sourceLeft) / (sourceRight - sourceLeft);
                int index = (row * 3 + col) * 2;
                bodyPoints[index] = mix(leftX, rightX, u);
                bodyPoints[index + 1] = mix(leftY, rightY, u);
            }
        }
        canvas.drawBitmapMesh(body, 2, 2, bodyPoints, 0, null, 0, bitmapPaint);
    }

    private static float mix(float a, float b, float t) { return a + (b - a) * t; }

    private void sleeve(Canvas canvas, float[] source, float[] target) {
        triangle(canvas, source, target, 0, 2, 4);
        triangle(canvas, source, target, 0, 4, 6);
    }

    private void triangle(Canvas canvas, float[] source, float[] target, int a, int b, int c) {
        copyTriangle(source, sourceTriangle, a, b, c);
        copyTriangle(target, targetTriangle, a, b, c);
        if (!warp.setPolyToPoly(sourceTriangle, 0, targetTriangle, 0, 3)) return;
        path(targetTriangle);
        canvas.save();
        canvas.clipPath(clip);
        canvas.concat(warp);
        canvas.drawBitmap(jacket, 0, 0, bitmapPaint);
        canvas.restore();
    }

    private static void copyTriangle(float[] from, float[] to, int a, int b, int c) {
        System.arraycopy(from, a, to, 0, 2);
        System.arraycopy(from, b, to, 2, 2);
        System.arraycopy(from, c, to, 4, 2);
    }

    private void path(float[] coordinates) {
        clip.rewind();
        clip.moveTo(coordinates[0], coordinates[1]);
        for (int i = 2; i < coordinates.length; i += 2) clip.lineTo(coordinates[i], coordinates[i + 1]);
        clip.close();
    }

    private void hand(Canvas canvas, ArPose.Arm arm, float width) {
        if (arm == null || arm.wrist == null || !arm.crossesTorso) return;
        ArPose.Point direction = arm.handDirection;
        ArPose.Point center = arm.wrist.plus(direction.scale(width * .11f));
        float radius = width * .18f, across = width * .116f;
        int left = Math.max(0, (int) Math.floor(center.x - radius));
        int top = Math.max(0, (int) Math.floor(center.y - radius));
        int patchWidth = Math.min(camera.getWidth(), (int) Math.ceil(center.x + radius)) - left;
        int patchHeight = Math.min(camera.getHeight(), (int) Math.ceil(center.y + radius)) - top;
        if (patchWidth <= 0 || patchHeight <= 0) return;
        if (handPixels.length < patchWidth * patchHeight) handPixels = new int[patchWidth * patchHeight];
        if (handPatch == null || handPatch.getWidth() != patchWidth || handPatch.getHeight() != patchHeight) {
            handPatch = Bitmap.createBitmap(patchWidth, patchHeight, Bitmap.Config.ARGB_8888);
        }
        camera.getPixels(handPixels, 0, patchWidth, left, top, patchWidth, patchHeight);
        for (int y = 0; y < patchHeight; y++) {
            float dy = top + y - center.y;
            for (int x = 0; x < patchWidth; x++) {
                float dx = left + x - center.x;
                float along = (direction.x * dx + direction.y * dy) / radius;
                float acrossHand = (direction.x * dy - direction.y * dx) / across;
                float edge = unitInterval((1 - along * along - acrossHand * acrossHand) * 4f);
                int index = y * patchWidth + x;
                int pixel = handPixels[index], red = pixel >>> 16 & 255, green = pixel >>> 8 & 255, blue = pixel & 255;
                // Keep the visible hand without pasting an oval of the original shirt over the jacket.
                float chroma = unitInterval((red - blue - 7) / 14f) * unitInterval((red - green - 1) / 8f);
                handPixels[index] = (Math.round(255 * edge * chroma) << 24) | (pixel & 0xffffff);
            }
        }
        handPatch.setPixels(handPixels, 0, patchWidth, 0, 0, patchWidth, patchHeight);
        canvas.drawBitmap(handPatch, left, top, bitmapPaint);
    }

    private static float unitInterval(float value) { return Math.max(0, Math.min(1, value)); }
}
