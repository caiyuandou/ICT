package cn.daleme.tryonprobe;

public final class ForegroundStateCheck {
    private static void expect(ForegroundState state, boolean visible, String step) {
        if (state.isTaobao() != visible) throw new AssertionError(step);
    }

    public static void main(String[] args) {
        ForegroundState state = new ForegroundState();
        expect(state, false, "Startup must keep overlay hidden");
        state.resumed("cn.daleme.tryonprobe", "MainActivity");
        expect(state, false, "Starting on the tester must not display the overlay");
        state.resumed(ForegroundState.TAOBAO, "Home");
        expect(state, true, "Official Taobao can display the overlay");
        state.resumed(ForegroundState.TAOBAO, "Product");
        state.paused(ForegroundState.TAOBAO, "Home");
        expect(state, true, "An old Taobao activity must not hide a newer activity");
        state.resumed("cn.daleme.tryonprobe", "CaptureActivity");
        expect(state, false, "Permission flow must hide the overlay");
        state.resumed(ForegroundState.TAOBAO, "Product");
        state.paused("cn.daleme.tryonprobe", "CaptureActivity");
        expect(state, true, "Returning from capture consent must wait for Taobao");
        state.paused(ForegroundState.TAOBAO, "Product");
        expect(state, false, "Leaving Taobao hides the overlay even before the next launch event");
        state.resumed("com.taobao.taobao.clone", "Product");
        expect(state, false, "Unknown packages must keep the overlay hidden");
        state.resumed(ForegroundState.TAOBAO, "Product");
        state.clear();
        expect(state, false, "Lock or permission loss clears visibility");
        System.out.println("Foreground transition checks passed.");
    }
}
