package cn.daleme.tryonprobe;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.view.MotionEvent;
import android.view.View;

final class CropSelectionView extends View {
    static final int MIN_EDGE = 256;

    interface Listener { void onSelection(Rect pixels); }

    private final Bitmap bitmap;
    private final Listener listener;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final RectF imageBounds = new RectF();
    private final Rect selection = new Rect();
    private int anchorX;
    private int anchorY;

    CropSelectionView(Context context, Bitmap bitmap, Listener listener) {
        super(context);
        this.bitmap = bitmap;
        this.listener = listener;
        setContentDescription("原始采集图，在外套两角之间拖动选区");
    }

    @Override protected void onSizeChanged(int width, int height, int priorWidth, int priorHeight) {
        float scale = Math.min((float) width / bitmap.getWidth(), (float) height / bitmap.getHeight());
        float imageWidth = bitmap.getWidth() * scale;
        float imageHeight = bitmap.getHeight() * scale;
        float left = (width - imageWidth) / 2;
        float top = (height - imageHeight) / 2;
        imageBounds.set(left, top, left + imageWidth, top + imageHeight);
    }

    @Override protected void onDraw(Canvas canvas) {
        canvas.drawBitmap(bitmap, null, imageBounds, paint);
        if (selection.isEmpty()) return;
        float scaleX = imageBounds.width() / bitmap.getWidth();
        float scaleY = imageBounds.height() / bitmap.getHeight();
        float left = imageBounds.left + selection.left * scaleX;
        float top = imageBounds.top + selection.top * scaleY;
        float right = imageBounds.left + selection.right * scaleX;
        float bottom = imageBounds.top + selection.bottom * scaleY;
        paint.setColor(0x992b2226);
        canvas.drawRect(imageBounds.left, imageBounds.top, imageBounds.right, top, paint);
        canvas.drawRect(imageBounds.left, bottom, imageBounds.right, imageBounds.bottom, paint);
        canvas.drawRect(imageBounds.left, top, left, bottom, paint);
        canvas.drawRect(right, top, imageBounds.right, bottom, paint);
        paint.setColor(0xfffdf5fa);
        paint.setStyle(Paint.Style.STROKE);
        float density = getResources().getDisplayMetrics().density;
        paint.setStrokeWidth(1.5f * density);
        canvas.drawRect(left, top, right, bottom, paint);
        paint.setColor(0x83ffffff);
        paint.setStrokeWidth(density);
        for (int guide = 1; guide <= 2; guide++) {
            float x = left + (right - left) * guide / 3;
            float y = top + (bottom - top) * guide / 3;
            canvas.drawLine(x, top, x, bottom, paint);
            canvas.drawLine(left, y, right, y, paint);
        }
        paint.setStyle(Paint.Style.FILL);
    }

    private static int pixel(float position, float offset, float displayedSize, int sourceSize) {
        return Math.max(0, Math.min(sourceSize, Math.round((position - offset) * sourceSize / displayedSize)));
    }

    @Override public boolean onTouchEvent(MotionEvent event) {
        if (imageBounds.isEmpty()) return false;
        int x = pixel(event.getX(), imageBounds.left, imageBounds.width(), bitmap.getWidth());
        int y = pixel(event.getY(), imageBounds.top, imageBounds.height(), bitmap.getHeight());
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                if (!imageBounds.contains(event.getX(), event.getY())) return false;
                anchorX = x;
                anchorY = y;
                getParent().requestDisallowInterceptTouchEvent(true);
                break;
            case MotionEvent.ACTION_MOVE:
            case MotionEvent.ACTION_UP:
                break;
            case MotionEvent.ACTION_CANCEL:
                getParent().requestDisallowInterceptTouchEvent(false);
                selection.setEmpty();
                listener.onSelection(new Rect());
                invalidate();
                return true;
            default:
                return true;
        }
        selection.set(Math.min(anchorX, x), Math.min(anchorY, y), Math.max(anchorX, x), Math.max(anchorY, y));
        listener.onSelection(new Rect(selection));
        invalidate();
        if (event.getActionMasked() == MotionEvent.ACTION_UP) {
            getParent().requestDisallowInterceptTouchEvent(false);
            performClick();
        }
        return true;
    }

    @Override public boolean performClick() { return super.performClick(); }
}
