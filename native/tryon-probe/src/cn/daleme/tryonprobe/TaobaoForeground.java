package cn.daleme.tryonprobe;

import android.app.AppOpsManager;
import android.app.KeyguardManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.os.Build;
import android.os.PowerManager;
import android.os.Process;

/** Uses activity events transiently to show controls only over Taobao. */
final class TaobaoForeground {
    private final Context context;
    private final UsageStatsManager usage;
    private final PowerManager power;
    private final KeyguardManager keyguard;
    private final ForegroundState state = new ForegroundState();
    private long lastRead;

    TaobaoForeground(Context context) {
        this.context = context;
        usage = context.getSystemService(UsageStatsManager.class);
        power = context.getSystemService(PowerManager.class);
        keyguard = context.getSystemService(KeyguardManager.class);
    }

    static boolean hasAccess(Context context) {
        AppOpsManager ops = context.getSystemService(AppOpsManager.class);
        if (ops == null) return false;
        int mode = Build.VERSION.SDK_INT >= 29
            ? ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.getPackageName())
            : ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.getPackageName());
        return mode == AppOpsManager.MODE_ALLOWED;
    }

    boolean isActive() {
        if (!hasAccess(context) || usage == null || !power.isInteractive() || keyguard.isKeyguardLocked()) {
            state.clear();
            lastRead = 0;
            return false;
        }
        long now = System.currentTimeMillis();
        if (now < lastRead) { state.clear(); lastRead = 0; }
        // Re-read a short overlap because some devices deliver usage events slightly late.
        long from = lastRead == 0 ? now - 30_000 : lastRead - 1_200;
        try {
            UsageEvents events = usage.queryEvents(from, now + 1);
            if (events == null) { state.clear(); lastRead = 0; return false; }
            UsageEvents.Event event = new UsageEvents.Event();
            while (events.hasNextEvent()) {
                events.getNextEvent(event);
                switch (event.getEventType()) {
                    // These event values are MOVE_TO_FOREGROUND/BACKGROUND on Android 8 and 9.
                    case UsageEvents.Event.ACTIVITY_RESUMED:
                        state.resumed(event.getPackageName(), event.getClassName());
                        break;
                    case UsageEvents.Event.ACTIVITY_PAUSED:
                    case UsageEvents.Event.ACTIVITY_STOPPED:
                        state.paused(event.getPackageName(), event.getClassName());
                        break;
                    case UsageEvents.Event.SCREEN_NON_INTERACTIVE:
                    case UsageEvents.Event.KEYGUARD_SHOWN:
                    case UsageEvents.Event.DEVICE_SHUTDOWN:
                        state.clear();
                        break;
                    default:
                        break;
                }
            }
            lastRead = now;
            return state.isTaobao();
        } catch (RuntimeException error) {
            state.clear();
            lastRead = 0;
            return false;
        }
    }
}
