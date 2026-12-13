package cn.daleme.tryonprobe;

import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.content.SharedPreferences;
import android.os.Build;

/** Shared configuration and shopping app launcher for both full app and floating popup. */
final class AppConfig {
    static final String DEFAULT_URL = "http://127.0.0.1:3000";
    static final String USB_LOCAL_URL = "http://127.0.0.1:3000";
    private static final String PREF_NAME = "daleme-config";
    private static final String KEY_URL = "web-demo-url";
    private static final String KEY_EPOCH = "web-demo-url-epoch";
    private static final int URL_EPOCH = 13;

    private static final String[] SHOPPING_PACKAGES = {
        "com.taobao.taobao",
        "com.tmall.wireless",
        "com.taobao.litetao"
    };

    private AppConfig() { }

    static String getBaseUrl(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        int epoch = prefs.getInt(KEY_EPOCH, 0);
        String saved = prefs.getString(KEY_URL, null);
        if (epoch < URL_EPOCH || saved == null || saved.trim().isEmpty()) {
            prefs.edit().putString(KEY_URL, DEFAULT_URL).putInt(KEY_EPOCH, URL_EPOCH).apply();
            return DEFAULT_URL;
        }
        return saved.trim().replaceAll("/+$", "");
    }

    static void setBaseUrl(Context context, String url) {
        String clean = (url == null ? DEFAULT_URL : url.trim()).replaceAll("/+$", "");
        if (clean.isEmpty()) clean = DEFAULT_URL;
        context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_URL, clean)
            .putInt(KEY_EPOCH, URL_EPOCH)
            .apply();
    }

    static boolean launchTaobao(Context context) {
        for (String pkg : SHOPPING_PACKAGES) {
            if (launchPackage(context, pkg)) return true;
        }
        return false;
    }

    private static boolean launchPackage(Context context, String pkg) {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                IntentSender sender = context.getPackageManager().getLaunchIntentSenderForPackage(pkg);
                if (sender != null) {
                    context.startIntentSender(sender, null, 0, 0, 0);
                    return true;
                }
            } catch (IntentSender.SendIntentException | RuntimeException ignored) {
                // Fall back to ordinary launch intent.
            }
        }
        try {
            Intent launch = context.getPackageManager().getLaunchIntentForPackage(pkg);
            if (launch == null) return false;
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(launch);
            return true;
        } catch (RuntimeException ignored) {
            return false;
        }
    }
}
