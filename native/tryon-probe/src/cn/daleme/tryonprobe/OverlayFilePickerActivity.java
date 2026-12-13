package cn.daleme.tryonprobe;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

/** Translucent helper so <input type="file"> works inside the floating overlay WebView. */
public final class OverlayFilePickerActivity extends Activity {
    private static final int REQ_PICK = 901;
    private boolean delivered;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved == null) {
            try {
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("image/*");
                startActivityForResult(Intent.createChooser(pick, "选择照片"), REQ_PICK);
            } catch (RuntimeException error) {
                Toast.makeText(this, "无法打开相册，请点右上角「全屏」上传", Toast.LENGTH_SHORT).show();
                deliver(null);
                finishAndRemoveTask();
            }
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_PICK) return;
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            Uri uri = data.getData();
            if (uri != null) {
                try {
                    getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (RuntimeException ignored) {
                    // Temporary read permission is still valid for the immediate WebView read.
                }
                result = new Uri[] { uri };
            }
        }
        deliver(result);
        finishAndRemoveTask();
    }

    @Override protected void onDestroy() {
        if (!delivered) deliver(null);
        super.onDestroy();
    }

    private void deliver(Uri[] uris) {
        delivered = true;
        ProbeService.deliverFileResult(uris);
    }
}
