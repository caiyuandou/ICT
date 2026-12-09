package cn.daleme.tryonprobe;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Log;
import android.util.Size;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.Collections;

public final class ArCameraActivity extends Activity {
    private static final int CAMERA_PERMISSION = 81;
    private ArJacketView preview;
    private TextView status;
    private Button permission;
    private boolean front = true, overlay = true, asked, resumed;
    private Capture capture;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        LinearLayout page = AppStyle.vertical(this);
        page.setPadding(AppStyle.dp(this, 12), 0, AppStyle.dp(this, 12), AppStyle.dp(this, 8));
        page.setBackgroundColor(AppStyle.PAPER);
        setContentView(page);

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.addView(AppStyle.button(this, "‹ 返回", AppStyle.Action.QUIET, view -> finish()));
        header.addView(AppStyle.label(this, "相机试穿", 21, AppStyle.INK, true), new LinearLayout.LayoutParams(0, -2, 1));
        header.addView(AppStyle.button(this, "切换镜头", AppStyle.Action.QUIET, view -> {
            front = !front;
            stopCamera();
            startCamera();
        }));
        page.addView(header);
        AppStyle.text(page, "优衣库 U 工装茄克 486816 · 38 深棕色", 14, AppStyle.PLUM, true, 8);
        try {
            preview = new ArJacketView(this);
        } catch (IOException error) {
            AppStyle.text(page, error.getMessage(), 15, AppStyle.DANGER, false, 0);
            return;
        }
        page.addView(preview, new LinearLayout.LayoutParams(-1, 0, 1));
        AppStyle.space(page, 10);
        status = AppStyle.text(page, "让肩膀、双手和腰进入画面。", 14, AppStyle.INK, true, 4);
        AppStyle.text(page, "正面对镜，再慢慢抬手或轻微转身。", 13, AppStyle.MUTED, false, 5);
        AppStyle.action(page, "查看原相机画面", AppStyle.Action.SECONDARY, view -> {
            overlay = !overlay;
            preview.overlay(overlay);
            ((Button) view).setText(overlay ? "查看原相机画面" : "恢复外套试穿");
        });
        permission = AppStyle.action(page, "允许使用相机", AppStyle.Action.PRIMARY,
            view -> requestPermissions(new String[] {Manifest.permission.CAMERA}, CAMERA_PERMISSION));
        permission.setVisibility(View.GONE);
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        if (preview == null) return;
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) startCamera();
        else if (!asked) {
            asked = true;
            requestPermissions(new String[] {Manifest.permission.CAMERA}, CAMERA_PERMISSION);
        } else showPermission();
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request != CAMERA_PERMISSION) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) startCamera();
        else showPermission();
    }

    @Override protected void onPause() {
        resumed = false;
        stopCamera();
        super.onPause();
    }

    private void showPermission() {
        if (status == null) return;
        status.setText("请允许相机权限。若已拒绝，可在系统设置中开启。");
        permission.setVisibility(View.VISIBLE);
    }

    private void startCamera() {
        if (!resumed || preview == null || capture != null) return;
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            showPermission();
            return;
        }
        permission.setVisibility(View.GONE);
        status.setText("正在打开相机…");
        capture = new Capture(front, getWindowManager().getDefaultDisplay().getRotation() * 90);
        capture.worker.post(capture::open);
    }

    private void stopCamera() {
        if (capture != null) { capture.close(); capture = null; }
        if (preview != null) preview.clear();
    }

    private final class Capture {
        final HandlerThread thread = new HandlerThread("outfit-ar-camera");
        final Handler worker;
        final boolean wantFront;
        final int displayRotation;
        final byte[][] planes = new byte[3][];
        volatile boolean closed;
        boolean opening, released;
        CameraDevice device;
        CameraCaptureSession session;
        ImageReader reader;
        ArPoseModel model;
        ArPose.Point[] previous;
        int rotation, width, height;
        boolean mirror;
        long lastFrame;
        int[] rgb;
        String lastStatus = "";

        Capture(boolean frontLens, int displayRotation) {
            this.wantFront = frontLens;
            this.displayRotation = displayRotation;
            thread.start();
            worker = new Handler(thread.getLooper());
        }

        @SuppressLint("MissingPermission")
        void open() {
            try {
                if (closed) return;
                CameraManager manager = (CameraManager) getSystemService(CAMERA_SERVICE);
                String selected = null;
                for (String id : manager.getCameraIdList()) {
                    if (selected == null) selected = id;
                    Integer facing = manager.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING);
                    if (facing != null && facing == (wantFront ? CameraCharacteristics.LENS_FACING_FRONT : CameraCharacteristics.LENS_FACING_BACK)) {
                        selected = id;
                        break;
                    }
                }
                if (selected == null) { failed("这个设备没有可用相机。", null); return; }
                CameraCharacteristics config = manager.getCameraCharacteristics(selected);
                Integer facing = config.get(CameraCharacteristics.LENS_FACING);
                mirror = facing != null && facing == CameraCharacteristics.LENS_FACING_FRONT;
                Integer sensor = config.get(CameraCharacteristics.SENSOR_ORIENTATION);
                rotation = ((sensor == null ? 0 : sensor) - displayRotation * (mirror ? 1 : -1) + 360) % 360;
                StreamConfigurationMap streams = config.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                Size size = previewSize(streams == null ? null : streams.getOutputSizes(ImageFormat.YUV_420_888));
                if (size == null) { failed("相机没有支持的预览尺寸。", null); return; }
                int w = size.getWidth(), h = size.getHeight();
                width = rotation == 90 || rotation == 270 ? h : w;
                height = rotation == 90 || rotation == 270 ? w : h;
                rgb = new int[width * height];
                model = new ArPoseModel(getAssets());
                if (closed) return;
                reader = ImageReader.newInstance(w, h, ImageFormat.YUV_420_888, 3);
                reader.setOnImageAvailableListener(this::nextFrame, worker);
                opening = true;
                manager.openCamera(selected, new CameraDevice.StateCallback() {
                    @Override public void onOpened(CameraDevice camera) {
                        opening = false;
                        if (closed) { camera.close(); release(); return; }
                        device = camera;
                        startSession(camera);
                    }
                    @Override public void onDisconnected(CameraDevice camera) {
                        opening = false;
                        camera.close(); failed("相机已断开，可以切换镜头重试。", null);
                    }
                    @Override public void onError(CameraDevice camera, int code) {
                        opening = false;
                        camera.close(); failed("相机暂时不可用，可以切换镜头重试。", null);
                    }
                }, worker);
            } catch (Exception | LinkageError error) {
                opening = false;
                failed("无法启动相机试穿。", error);
            }
        }

        void startSession(CameraDevice camera) {
            try {
                camera.createCaptureSession(Collections.singletonList(reader.getSurface()), new CameraCaptureSession.StateCallback() {
                    @Override public void onConfigured(CameraCaptureSession ready) {
                        if (closed) { ready.close(); return; }
                        session = ready;
                        try {
                            CaptureRequest.Builder request = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                            request.addTarget(reader.getSurface());
                            ready.setRepeatingRequest(request.build(), null, worker);
                            Log.i("OutfitAR", "Camera streaming " + width + "x" + height + ", mirrored=" + mirror);
                        } catch (Exception error) { failed("相机预览未能启动。", error); }
                    }
                    @Override public void onConfigureFailed(CameraCaptureSession ready) {
                        ready.close(); failed("相机预览配置失败。", null);
                    }
                }, worker);
            } catch (Exception error) { failed("相机预览配置失败。", error); }
        }

        void nextFrame(ImageReader source) {
            try {
                try (Image frame = source.acquireLatestImage()) {
                    if (frame == null || closed) return;
                    readRgb(frame);
                }
                if (closed) return;
                ArPose.Point[] pose = model.estimate(rgb, width, height);
                long now = SystemClock.elapsedRealtime();
                float amount = (float) (1 - Math.exp(-(now - lastFrame) / 54.));
                ArPose.Point[] smooth = ArPose.smooth(now - lastFrame > 230 ? null : previous, pose, amount);
                ArPose.Fit fit = ArPose.fit(smooth, width, height);
                previous = fit == null ? null : smooth;
                lastFrame = now;
                if (closed) return;
                preview.frame(rgb, width, height, fit);
                message(fit == null ? "请正对镜头，让肩膀和腰进入画面。" : "已跟踪上身 · 试着抬手或轻微转身");
            } catch (RuntimeException error) { if (!closed) failed("这台设备暂未能读取相机画面。", error); }
        }

        private void readRgb(Image frame) {
            Image.Plane[] imagePlanes = frame.getPlanes();
            for (int i = 0; i < planes.length; i++) {
                ByteBuffer buffer = imagePlanes[i].getBuffer();
                int count = buffer.remaining();
                if (planes[i] == null || planes[i].length < count) planes[i] = new byte[count];
                buffer.get(planes[i], 0, count);
            }
            int sensorWidth = frame.getWidth(), sensorHeight = frame.getHeight();
            int sy = imagePlanes[0].getRowStride(), su = imagePlanes[1].getRowStride(), sv = imagePlanes[2].getRowStride();
            int pu = imagePlanes[1].getPixelStride(), pv = imagePlanes[2].getPixelStride();
            for (int y = 0; y < sensorHeight; y++) {
                int uRow = y / 2 * su, vRow = y / 2 * sv, yRow = y * sy;
                for (int x = 0; x < sensorWidth; x++) {
                    int yValue = Math.max(0, (planes[0][yRow + x] & 255) - 16) * 298;
                    int u = (planes[1][uRow + x / 2 * pu] & 255) - 128;
                    int v = (planes[2][vRow + x / 2 * pv] & 255) - 128;
                    int ox = rotation == 90 ? sensorHeight - 1 - y : rotation == 270 ? y : rotation == 180 ? sensorWidth - 1 - x : x;
                    int oy = rotation == 90 ? x : rotation == 270 ? sensorWidth - 1 - x : rotation == 180 ? sensorHeight - 1 - y : y;
                    if (mirror) ox = width - 1 - ox;
                    rgb[oy * width + ox] = 0xff000000 | (channel(yValue + 409 * v) << 16)
                        | (channel(yValue - 100 * u - 208 * v) << 8) | channel(yValue + 516 * u);
                }
            }
        }

        void message(String value) {
            if (value.equals(lastStatus)) return;
            lastStatus = value;
            runOnUiThread(() -> { if (capture == this && resumed) status.setText(value); });
        }

        void failed(String value, Throwable error) {
            if (error != null) Log.e("OutfitAR", value, error);
            message(value);
            closed = true;
            release();
        }

        void close() {
            if (closed) return;
            closed = true;
            worker.post(this::release);
        }

        void release() {
            if (opening || released) return;
            released = true;
            if (session != null) session.close();
            if (device != null) device.close();
            if (reader != null) reader.close();
            if (model != null) model.close();
            thread.quitSafely();
        }
    }

    private static int channel(int scaled) { return Math.max(0, Math.min(255, (scaled + 128) >> 8)); }

    private static Size previewSize(Size[] sizes) {
        if (sizes == null) return null;
        Size answer = null;
        double score = Double.POSITIVE_INFINITY;
        for (Size option : sizes) {
            int width = option.getWidth(), height = option.getHeight();
            if ((width & 1) != 0 || (height & 1) != 0 || width < 320 || height < 240) continue;
            double cost = Math.abs(Math.log((width * (double) height) / (640 * 480))) + Math.abs(width / (double) height - 4. / 3.);
            if (cost < score) { answer = option; score = cost; }
        }
        return answer;
    }
}
