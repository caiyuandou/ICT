package cn.daleme.tryonprobe;

import android.app.Activity;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;
import android.os.Bundle;
import android.widget.Toast;

public final class CaptureActivity extends Activity {
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved == null) {
            try {
                MediaProjectionManager manager = getSystemService(MediaProjectionManager.class);
                startActivityForResult(manager.createScreenCaptureIntent(), 1);
            } catch (RuntimeException error) {
                Toast.makeText(this, "系统无法打开抓屏授权，可在弹窗内直接选图或粘贴商品链接", Toast.LENGTH_LONG).show();
                cancelAuthorization();
                finishAndRemoveTask();
            }
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != 1) return;
        if (result == RESULT_OK && data != null) {
            Intent capture = new Intent(this, ProbeService.class).setAction(ProbeService.CAPTURE);
            capture.putExtra("grant", data);
            capture.putExtra("slot", getIntent().getIntExtra("slot", 1));
            capture.putExtra("immediate", getIntent().getBooleanExtra("immediate", true));
            try {
                startForegroundService(capture);
            } catch (RuntimeException error) {
                Toast.makeText(this, "系统未能启动抓屏，可在弹窗内直接上传商品图", Toast.LENGTH_LONG).show();
                cancelAuthorization();
            }
        } else {
            cancelAuthorization();
            Toast.makeText(this, "已跳过抓屏授权，悬浮试穿窗仍可正常使用", Toast.LENGTH_SHORT).show();
        }
        finishAndRemoveTask();
    }

    private void cancelAuthorization() {
        try {
            startService(new Intent(this, ProbeService.class).setAction(ProbeService.CANCEL_AUTHORIZATION));
        } catch (RuntimeException ignored) {
            // Service may already be stopped.
        }
    }
}
