package cn.daleme.tryonprobe;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

final class AppStyle {
    static final int PAPER = 0xfff8f5f1;
    static final int WHITE = 0xfffffdfa;
    static final int INK = 0xff2b2226;
    static final int MUTED = 0xff665b61;
    static final int PLUM = 0xff59394f;
    static final int TINT = 0xffefe3eb;
    static final int BORDER = 0xffe5dbde;
    static final int PHOTO = 0xffeee9e4;
    static final int DANGER = 0xff953d48;

    enum Action { PRIMARY, SECONDARY, QUIET, DANGER }

    private AppStyle() { }

    static int dp(Context context, float amount) {
        return Math.round(context.getResources().getDisplayMetrics().density * amount);
    }

    static GradientDrawable shape(Context context, int fill, float radius, int stroke) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(fill);
        drawable.setCornerRadius(dp(context, radius));
        if (stroke != Color.TRANSPARENT) drawable.setStroke(dp(context, 1), stroke);
        return drawable;
    }

    static LinearLayout vertical(Context context) {
        LinearLayout layout = new LinearLayout(context);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    static LinearLayout page(ScrollView scroll) {
        Context context = scroll.getContext();
        scroll.setBackgroundColor(PAPER);
        scroll.setClipToPadding(false);
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(false);
        FrameLayout frame = new FrameLayout(context);
        LinearLayout content = vertical(context);
        int side = dp(context, 20);
        content.setPadding(side, dp(context, 12), side, dp(context, 24));
        int width = dp(context, Math.min(500, context.getResources().getConfiguration().screenWidthDp));
        frame.addView(content, new FrameLayout.LayoutParams(width, -2, Gravity.TOP | Gravity.CENTER_HORIZONTAL));
        scroll.addView(frame);
        return content;
    }

    static TextView label(Context context, String value, float size, int color, boolean bold) {
        TextView view = new TextView(context);
        view.setText(value);
        view.setTextColor(color);
        view.setTextSize(size);
        view.setIncludeFontPadding(false);
        view.setTypeface(Typeface.create(bold ? "sans-serif-medium" : "sans-serif", Typeface.NORMAL));
        view.setLineSpacing(dp(context, 3), 1);
        return view;
    }

    static TextView text(LinearLayout parent, String value, float size, int color, boolean bold, int below) {
        Context context = parent.getContext();
        TextView label = label(context, value, size, color, bold);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.bottomMargin = dp(context, below);
        parent.addView(label, lp);
        return label;
    }

    static void heading(TextView label) {
        if (Build.VERSION.SDK_INT >= 28) label.setAccessibilityHeading(true);
    }

    static void space(LinearLayout parent, int amount) {
        Context context = parent.getContext();
        parent.addView(new View(context), new LinearLayout.LayoutParams(1, dp(context, amount)));
    }

    static LinearLayout surface(Context context, int padding) {
        LinearLayout panel = vertical(context);
        panel.setBackground(shape(context, WHITE, 21, BORDER));
        int inset = dp(context, padding);
        panel.setPadding(inset, inset, inset, inset);
        return panel;
    }

    static Button button(Context context, String value, Action style, View.OnClickListener click) {
        Button button = new Button(context);
        boolean primary = style == Action.PRIMARY;
        int fill = primary ? PLUM : style == Action.SECONDARY ? WHITE : Color.TRANSPARENT;
        int stroke = style == Action.SECONDARY ? BORDER : Color.TRANSPARENT;
        int ink = primary ? WHITE : style == Action.DANGER ? DANGER : PLUM;
        button.setText(value);
        button.setAllCaps(false);
        button.setTextSize(14);
        button.setLetterSpacing(0);
        button.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        button.setTextColor(new ColorStateList(
            new int[][] { new int[] { -android.R.attr.state_enabled }, new int[] { } },
            new int[] { MUTED, ink }));
        StateListDrawable faces = new StateListDrawable();
        faces.addState(new int[] { -android.R.attr.state_enabled }, shape(context, PHOTO, 15, Color.TRANSPARENT));
        faces.addState(new int[] { }, shape(context, fill, 15, stroke));
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(primary ? 0x30ffffff : 0x1b59394f),
            faces, shape(context, Color.WHITE, 15, Color.TRANSPARENT)));
        button.setStateListAnimator(null);
        button.setMinimumHeight(dp(context, 48));
        button.setMinimumWidth(0);
        button.setMinWidth(0);
        button.setMinHeight(dp(context, 48));
        button.setPadding(dp(context, 10), dp(context, 6), dp(context, 10), dp(context, 6));
        button.setOnClickListener(click);
        return button;
    }

    static Button action(LinearLayout parent, String value, Action style, View.OnClickListener click) {
        Context context = parent.getContext();
        Button button = button(context, value, style, click);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(context, 8);
        parent.addView(button, lp);
        return button;
    }

    static ImageView photo(Context context, Bitmap bitmap, float radius) {
        ImageView view = new ImageView(context);
        view.setScaleType(ImageView.ScaleType.FIT_CENTER);
        view.setBackground(shape(context, PHOTO, radius, Color.TRANSPARENT));
        view.setClipToOutline(true);
        view.setImageBitmap(bitmap);
        return view;
    }
}
