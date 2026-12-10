package cn.daleme.tryonprobe;

import java.util.Objects;

final class ForegroundState {
    static final String TAOBAO = "com.taobao.taobao";
    private String packageName;
    private String activity;

    void resumed(String nextPackage, String nextActivity) {
        packageName = nextPackage;
        activity = nextActivity;
    }

    void paused(String previousPackage, String previousActivity) {
        if (Objects.equals(packageName, previousPackage) && Objects.equals(activity, previousActivity)) clear();
    }

    void clear() { resumed(null, null); }

    boolean isTaobao() { return TAOBAO.equals(packageName); }
}
