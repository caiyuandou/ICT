package cn.daleme.tryonprobe;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.os.Bundle;
import android.os.SystemClock;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.PrintWriter;
import java.util.Arrays;
import java.util.Locale;

public final class ArReplayCheck extends Instrumentation {
    private boolean raisedArmsOnly;

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        raisedArmsOnly = arguments != null && "raise".equals(arguments.getString("scenario"));
        start();
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            result.putString("stream", runReplay());
            finish(Activity.RESULT_OK, result);
        } catch (Exception | AssertionError | LinkageError failure) {
            result.putString("stream", failure.toString());
            android.util.Log.e("OutfitARCheck", "Replay failed", failure);
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private String runReplay() throws Exception {
        Context target = getTargetContext();
        String[] assets = getContext().getAssets().list("");
        String[] frames = assets == null ? new String[0] : Arrays.stream(assets)
            .filter(file -> file.matches("frame\\d+\\.jpg")).toArray(String[]::new);
        if (frames.length < 20) throw new AssertionError("Replay frames missing");
        Arrays.sort(frames);
        File directory = new File(target.getExternalFilesDir(null), raisedArmsOnly ? "ar-replay-raise" : "ar-replay");
        if (!directory.isDirectory() && !directory.mkdirs()) throw new AssertionError("Replay directory unavailable");
        ArJacketView[] preview = new ArJacketView[1];
        runOnMainSync(() -> {
            try { preview[0] = new ArJacketView(target); }
            catch (Exception error) { throw new IllegalStateException(error); }
        });
        int fitted = 0, raised = 0, crossed = 0;
        int bothSleeves = 0, frameNumber = 0, maxChangedPixels = 0;
        float minWidth = Float.MAX_VALUE, maxWidth = 0;
        long[] inferenceMs = new long[frames.length];
        ArPose.Point[] last = null;
        try (ArPoseModel model = new ArPoseModel(target.getAssets());
             PrintWriter csv = new PrintWriter(new File(directory, "frames.csv"), "UTF-8")) {
            csv.println("frame,fitted,raised,crossed,bothSleeves,shoulderWidth,neckX,neckY,hemX,hemY,inferenceMs");
            for (String file : frames) {
                Bitmap source;
                try (InputStream stream = getContext().getAssets().open(file)) {
                    source = BitmapFactory.decodeStream(stream);
                }
                if (source == null) throw new AssertionError("Cannot read " + file);
                int width = source.getWidth(), height = source.getHeight();
                int[] rgb = new int[width * height];
                source.getPixels(rgb, 0, width, 0, 0, width, height);
                long started = SystemClock.elapsedRealtime();
                ArPose.Point[] pose = model.estimate(rgb, width, height);
                long elapsed = SystemClock.elapsedRealtime() - started;
                inferenceMs[frameNumber++] = elapsed;
                ArPose.Point[] tracked = ArPose.smooth(last, pose, .785f);
                ArPose.Fit fit = ArPose.fit(tracked, width, height);
                last = fit == null ? null : tracked;
                boolean handsUp = false, inFront = false, both = false;
                float[] measures = new float[5];
                if (fit != null) {
                    fitted++;
                    handsUp = raised(tracked, ArPose.LEFT_WRIST, ArPose.LEFT_SHOULDER) || raised(tracked, ArPose.RIGHT_WRIST, ArPose.RIGHT_SHOULDER);
                    if (handsUp) raised++;
                    inFront = (fit.left != null && fit.left.crossesTorso) || (fit.right != null && fit.right.crossesTorso);
                    if (inFront) crossed++;
                    both = fit.left != null && fit.left.lower != null && fit.right != null && fit.right.lower != null;
                    if (both) bothSleeves++;
                    minWidth = Math.min(minWidth, fit.width);
                    maxWidth = Math.max(maxWidth, fit.width);
                    float[] q = fit.torso;
                    measures = new float[] {fit.width, (q[0] + q[2]) / 2, (q[1] + q[3]) / 2, (q[4] + q[6]) / 2, (q[5] + q[7]) / 2};
                }
                csv.printf(Locale.ROOT, "%s,%b,%b,%b,%b,%.1f,%.1f,%.1f,%.1f,%.1f,%d%n", file, fit != null,
                    handsUp, inFront, both, measures[0], measures[1], measures[2], measures[3], measures[4], elapsed);
                Bitmap composite = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
                runOnMainSync(() -> {
                    preview[0].layout(0, 0, width, height);
                    preview[0].frame(rgb, width, height, fit);
                    preview[0].draw(new Canvas(composite));
                });
                int[] rendered = new int[rgb.length];
                composite.getPixels(rendered, 0, width, 0, 0, width, height);
                int changedPixels = 0;
                for (int i = 0; i < rgb.length; i++) {
                    if (Math.abs((rgb[i] >>> 16 & 255) - (rendered[i] >>> 16 & 255)) > 24) changedPixels++;
                }
                maxChangedPixels = Math.max(maxChangedPixels, changedPixels * 100 / rgb.length);
                try (FileOutputStream output = new FileOutputStream(new File(directory, file))) {
                    composite.compress(Bitmap.CompressFormat.JPEG, 92, output);
                }
                source.recycle();
                composite.recycle();
            }
        }
        if (fitted < frames.length * .6f || raised == 0 || (!raisedArmsOnly && crossed == 0) || bothSleeves == 0) {
            throw new AssertionError("Tracking coverage: fitted=" + fitted + ", raised=" + raised + ", crossed=" + crossed + ", sleeves=" + bothSleeves);
        }
        if (maxChangedPixels > 28) throw new AssertionError("Garment warp spilled across " + maxChangedPixels + "% of a replay frame");
        Arrays.sort(inferenceMs);
        return String.format(Locale.ROOT, "%nframes=%d fitted=%d raised=%d crossed=%d bothSleeves=%d shoulderWidth=%.1f–%.1f inferenceMedianMs=%d maxChangedFramePct=%d directory=%s%n",
            frames.length, fitted, raised, crossed, bothSleeves, minWidth, maxWidth, inferenceMs[inferenceMs.length / 2], maxChangedPixels, directory.getAbsolutePath());
    }

    private static boolean raised(ArPose.Point[] pose, int wrist, int shoulder) {
        return pose[wrist].visible() && pose[wrist].y < pose[shoulder].y;
    }
}
