package cn.daleme.tryonprobe;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.ImageDecoder;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputType;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONObject;

public final class LiveTryOnActivity extends Activity {
    static final String USE_CAPTURES = "use-captures";
    static final String RESTORE_COMPARISON = "restore-comparison";
    private static final int PICK_PERSON = 201;
    private static final int PICK_FIRST_COLOR = 202;
    private static final int MAX_EDGE = 2048;
    private static final int MAX_JPEG = 8 * 1024 * 1024;
    private static final String[] MODELS = {
        "female-slim", "female-standard", "female-athletic", "female-curvy",
        "male-slim", "male-standard", "male-athletic", "male-curvy"
    };
    private static final String[] MODEL_LABELS = {
        "女 · 纤细", "女 · 中等", "女 · 较宽", "女 · 宽厚",
        "男 · 纤细", "男 · 中等", "男 · 较宽", "男 · 宽厚"
    };

    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<String, Bitmap> images = new HashMap<>();
    private final Map<String, String> imageErrors = new HashMap<>();
    private final Set<String> loading = new HashSet<>();
    private final byte[][] garments = new byte[2][];
    private final String[] labels = {"", ""};
    private ScrollView scroll;
    private EditText originField;
    private EditText productField;
    private final EditText[] shadeFields = new EditText[2];
    private String origin;
    private String product = "";
    private String message = "";
    private boolean foreground;
    private boolean busy;
    private boolean approved;
    private boolean confirmed;
    private int reference = 1;
    private byte[] person;
    private TryOnClient client;
    private JSONObject comparison;
    private String selectedShade;
    private int pollVersion;
    private int imageVersion;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        origin = getPreferences(MODE_PRIVATE).getString("tryon-origin", "");
        if (getIntent().getBooleanExtra(USE_CAPTURES, false)) loadCaptures();
        showForm();
        if (getIntent().getBooleanExtra(RESTORE_COMPARISON, false)) restore();
    }

    private void loadCaptures() {
        for (int index = 0; index < garments.length; index++) {
            java.io.File file = CaptureSlots.garment(this, index + 1);
            if (!file.isFile()) continue;
            try {
                garments[index] = prepare(BitmapFactory.decodeFile(file.getAbsolutePath()));
            } catch (IOException ignored) {
                // Leave this slot empty so the user can choose a replacement.
            }
        }
    }

    @Override protected void onStart() {
        super.onStart();
        foreground = true;
        if (comparison != null) {
            showResults(true);
            startPolling();
        }
    }

    @Override protected void onStop() {
        foreground = false;
        cancelPolling();
        super.onStop();
    }

    @Override protected void onDestroy() {
        network.shutdownNow();
        super.onDestroy();
    }

    private void showForm() {
        LinearLayout form = page(false);
        text(form, "同款两色试穿", 26);
        if (!message.isEmpty()) text(form, message, 14);

        text(form, "人物底图", 19);
        if (person == null) {
            ImageView modelPreview = image(form, null, 148);
            Spinner models = new Spinner(this);
            ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, MODEL_LABELS);
            adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
            models.setAdapter(adapter);
            models.setSelection(reference);
            models.setEnabled(!busy);
            models.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
                @Override public void onItemSelected(AdapterView<?> parent, View item, int position, long id) {
                    reference = position;
                    showReference(modelPreview, MODELS[position]);
                }
                @Override public void onNothingSelected(AdapterView<?> parent) { }
            });
            form.addView(models);
            button(form, "选择本人全身照", () -> pick(PICK_PERSON));
        } else {
            image(form, BitmapFactory.decodeByteArray(person, 0, person.length), 174);
            button(form, "更换全身照", () -> pick(PICK_PERSON));
            button(form, "改用参考模特", () -> {
                readForm();
                person = null;
                approved = false;
                showForm();
            });
            CheckBox consent = new CheckBox(this);
            consent.setText("同意将全身照交给阿里云 Aidge 处理。原图和结果保存 24 小时，可提前删除。");
            consent.setChecked(approved);
            consent.setEnabled(!busy);
            consent.setOnCheckedChangeListener((view, checked) -> approved = checked);
            form.addView(consent);
        }
        productField = input(form, "商品名称", product, InputType.TYPE_CLASS_TEXT);
        LinearLayout pair = columns(form);
        for (int index = 0; index < garments.length; index++) {
            final int slot = index;
            LinearLayout column = column(pair);
            text(column, CaptureSlots.label(index + 1), 15);
            shadeFields[index] = input(column, "填写款色名", labels[index], InputType.TYPE_CLASS_TEXT);
            byte[] bytes = garments[index];
            image(column, bytes == null ? null : BitmapFactory.decodeByteArray(bytes, 0, bytes.length), 128);
            button(column, "选商品图", () -> pick(PICK_FIRST_COLOR + slot));
        }
        CheckBox confirm = new CheckBox(this);
        confirm.setText("已核对两张图属于同一商品，款色和图片对应");
        confirm.setChecked(confirmed);
        confirm.setEnabled(!busy);
        confirm.setOnCheckedChangeListener((view, checked) -> confirmed = checked);
        TextWatcher resetConfirmation = new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence value, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence value, int start, int before, int count) {
                if (confirmed) confirm.setChecked(false);
            }
            @Override public void afterTextChanged(Editable value) { }
        };
        productField.addTextChangedListener(resetConfirmation);
        for (EditText shadeField : shadeFields) shadeField.addTextChangedListener(resetConfirmation);
        form.addView(confirm);
        text(form, "试穿服务", 19);
        originField = input(form, "HTTPS 服务地址", origin, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        button(form, "恢复上次试穿", this::restore);
        button(form, busy ? "正在处理…" : "提交两色试穿", this::submit);
    }

    private void submit() {
        readForm();
        if (product.isEmpty() || product.length() > 100 || labels[0].isEmpty() || labels[1].isEmpty()
                || labels[0].length() > 36 || labels[1].length() > 36 || labels[0].equalsIgnoreCase(labels[1])
                || garments[0] == null || garments[1] == null || !confirmed) {
            formMessage("请填写商品和两个不同的款色名，选图后核对确认。");
            return;
        }
        if (Arrays.equals(garments[0], garments[1])) {
            formMessage("两色需要各自的商品图，请替换其中一张。");
            return;
        }
        if (person != null && !approved) {
            formMessage("请先确认本人照片的处理和保存说明。");
            return;
        }
        final TryOnClient submitting;
        try { submitting = new TryOnClient(this, origin); }
        catch (IOException error) { formMessage(error.getMessage()); return; }
        final String[] named = labels.clone();
        final byte[][] pictures = garments.clone();
        final byte[] original = person;
        final String item = product;
        final String model = MODELS[reference];
        remember(submitting);
        busy = true;
        message = "";
        showForm();
        work(() -> submitting.submit(item, model, original, named, pictures),
                value -> openComparison(submitting, value), error -> formFailure(error));
    }

    private void restore() {
        readForm();
        if (busy) return;
        final TryOnClient restoring;
        try { restoring = new TryOnClient(this, origin); }
        catch (IOException error) { formMessage(error.getMessage()); return; }
        remember(restoring);
        busy = true;
        showForm();
        work(restoring::latest, value -> {
            if (value != null) openComparison(restoring, value);
            else {
                busy = false;
                message = "这个地址没有可恢复的试穿。";
                showForm();
            }
        }, this::formFailure);
    }

    private void remember(TryOnClient source) {
        origin = source.address();
        getPreferences(MODE_PRIVATE).edit().putString("tryon-origin", origin).apply();
    }

    private void openComparison(TryOnClient source, JSONObject value) {
        busy = false;
        selectedShade = null;
        client = source;
        comparison = value;
        message = "";
        showResults(false);
        startPolling();
    }

    private void showResults(boolean keepPosition) {
        LinearLayout page = page(keepPosition);
        text(page, "两色试穿结果", 25);
        text(page, comparison.optString("productName"), 19);
        JSONArray colors = comparison.optJSONArray("colors");
        if (colors == null || colors.length() == 0) return;
        JSONObject shade = null;
        LinearLayout row = columns(page);
        for (int index = 0; index < colors.length(); index++) {
            JSONObject candidate = colors.optJSONObject(index);
            if (candidate == null) continue;
            LinearLayout cell = column(row);
            button(cell, candidate.optString("label") + "\n" + status(candidate), () -> {
                selectedShade = candidate.optString("id");
                showResults(true);
            });
            resultImage(cell, imagePath(candidate, "garmentUrl"), 84, false);
            if (candidate.optString("id").equals(selectedShade)) shade = candidate;
        }
        if (shade == null) {
            for (int index = 0; index < colors.length(); index++) {
                JSONObject candidate = colors.optJSONObject(index);
                if (candidate != null && !candidate.isNull("resultUrl")) { shade = candidate; break; }
            }
        }
        if (shade == null) shade = colors.optJSONObject(0);
        if (shade != null) {
            JSONObject shown = shade;
            text(page, shown.optString("label") + " · AI 试穿", 18);
            String path = imagePath(shown, "resultUrl");
            if (!path.isEmpty()) resultImage(page, path, 390, true);
            else text(page, "succeeded".equals(shown.optString("status")) ? "结果图暂时无法读取，请刷新状态。" : status(shown), 15);
            if (!shown.isNull("error")) text(page, shown.optString("error"), 14);
            if ("failed".equals(shown.optString("status"))) {
                button(page, "只重试 " + shown.optString("label"), () -> retry(shown.optString("id")));
            }
        }
        if (!message.isEmpty()) text(page, message, 14);
        button(page, "刷新试穿状态", this::startPolling);
        button(page, "删除照片和试穿结果", () -> new AlertDialog.Builder(this)
                .setMessage("删除这次试穿的人物底图和结果？")
                .setNegativeButton("取消", null)
                .setPositiveButton("删除", (dialog, which) -> deleteResults()).show());
        button(page, "返回首页", this::finish);
    }

    private void retry(String colorID) {
        busy = true;
        message = "";
        showResults(true);
        String id = comparison.optString("id");
        work(() -> client.retry(id, colorID), value -> {
            busy = false;
            comparison = value;
            showResults(true);
            startPolling();
        }, this::resultFailure);
    }

    private void deleteResults() {
        busy = true;
        cancelPolling();
        showResults(true);
        String personID = comparison.optString("personId");
        work(() -> { client.deleteAsset(personID); return null; }, ignored -> {
            resetResults();
            person = null;
            approved = false;
            confirmed = false;
            message = "已删除本次人物照片和结果。";
            showForm();
        }, this::resultFailure);
    }

    private void resetResults() {
        busy = false;
        comparison = null;
        client = null;
        selectedShade = null;
        imageVersion++;
        images.clear();
        imageErrors.clear();
        loading.clear();
    }

    private void startPolling() {
        cancelPolling();
        if (!foreground || comparison == null || busy) return;
        if (!message.isEmpty()) {
            message = "";
            showResults(true);
        }
        poll(pollVersion, SystemClock.elapsedRealtime() + 120_000, 2_500);
    }

    private void cancelPolling() {
        pollVersion++;
        handler.removeCallbacksAndMessages(null);
    }

    private void poll(int version, long deadline, long interval) {
        if (!foreground || comparison == null || version != pollVersion || busy) return;
        if (SystemClock.elapsedRealtime() >= deadline) {
            message = "生成任务仍在继续，稍后可点「刷新试穿状态」。";
            showResults(true);
            return;
        }
        String id = comparison.optString("id");
        TryOnClient source = client;
        work(() -> source.comparison(id), update -> {
            if (!foreground || comparison == null || version != pollVersion || busy) return;
            if (!comparison.toString().equals(update.toString())) {
                comparison = update;
                showResults(true);
            }
            if (pending(update)) {
                long delay = Math.min(interval, Math.max(0, deadline - SystemClock.elapsedRealtime()));
                handler.postDelayed(() -> poll(version, deadline, Math.min(2 * interval, 10_000)), delay);
            }
        }, error -> {
            if (!foreground || comparison == null || version != pollVersion) return;
            if (error instanceof TryOnClient.HttpError && ((TryOnClient.HttpError) error).status == 410) {
                resetResults();
                formMessage("试穿照片已过期。");
            } else resultFailure(error);
        });
    }

    private void resultImage(LinearLayout page, String path, int height, boolean reload) {
        Bitmap current = images.get(path);
        image(page, current, height);
        if (path.isEmpty() || current != null) return;
        if (imageErrors.containsKey(path)) {
            if (reload) {
                text(page, "图片加载失败 · " + imageErrors.get(path), 14);
                button(page, "重新加载图片", () -> {
                    imageErrors.remove(path);
                    showResults(true);
                });
            }
            return;
        }
        if (reload) text(page, "正在加载试穿图…", 14);
        if (!foreground || !loading.add(path)) return;
        TryOnClient source = client;
        int version = imageVersion;
        work(() -> {
            byte[] bytes = source.image(path);
            Bitmap photo = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (photo == null) throw new IOException("服务未返回可显示的图片。");
            return photo;
        }, photo -> {
            if (version != imageVersion || comparison == null) return;
            loading.remove(path);
            images.put(path, photo);
            showResults(true);
        }, error -> {
            if (version != imageVersion || comparison == null) return;
            loading.remove(path);
            imageErrors.put(path, failure(error));
            showResults(true);
        });
    }

    private static String imagePath(JSONObject value, String key) {
        return value.isNull(key) ? "" : value.optString(key, "");
    }

    private static boolean pending(JSONObject result) {
        JSONArray colors = result.optJSONArray("colors");
        if (colors == null) return false;
        for (int index = 0; index < colors.length(); index++) {
            JSONObject shade = colors.optJSONObject(index);
            if (shade == null) continue;
            String status = shade.optString("status");
            if ("queued".equals(status) || "running".equals(status)) return true;
        }
        return false;
    }

    private void pick(int request) {
        readForm();
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
        try { startActivityForResult(intent, request); }
        catch (RuntimeException error) { formMessage("系统未能打开相册。"); }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (result != RESULT_OK || data == null || data.getData() == null) return;
        if (request != PICK_PERSON && request != PICK_FIRST_COLOR && request != PICK_FIRST_COLOR + 1) return;
        Uri uri = data.getData();
        busy = true;
        showForm();
        work(() -> prepare(decode(uri)), jpeg -> {
            if (request == PICK_PERSON) {
                person = jpeg;
                approved = false;
            } else {
                garments[request - PICK_FIRST_COLOR] = jpeg;
                confirmed = false;
            }
            busy = false;
            message = "";
            showForm();
        }, this::formFailure);
    }

    private Bitmap decode(Uri uri) throws IOException {
        if (Build.VERSION.SDK_INT >= 28) {
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(getContentResolver(), uri), (decoder, info, source) -> {
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                int width = info.getSize().getWidth(), height = info.getSize().getHeight();
                float scale = Math.min(1, (float) MAX_EDGE / Math.max(width, height));
                decoder.setTargetSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
            });
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        try (InputStream input = getContentResolver().openInputStream(uri)) { BitmapFactory.decodeStream(input, null, options); }
        options.inJustDecodeBounds = false;
        options.inSampleSize = Math.max(1, (Math.max(options.outWidth, options.outHeight) + MAX_EDGE - 1) / MAX_EDGE);
        Bitmap photo;
        try (InputStream input = getContentResolver().openInputStream(uri)) { photo = BitmapFactory.decodeStream(input, null, options); }
        if (photo == null) throw new IOException("无法读取图片。");
        int rotation = ExifInterface.ORIENTATION_NORMAL;
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            if (input != null) rotation = new ExifInterface(input).getAttributeInt(ExifInterface.TAG_ORIENTATION, rotation);
        } catch (IOException ignored) { /* Some image formats contain no EXIF. */ }
        Matrix transform = new Matrix();
        switch (rotation) {
            case ExifInterface.ORIENTATION_FLIP_HORIZONTAL: transform.setScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_180: transform.setRotate(180); break;
            case ExifInterface.ORIENTATION_FLIP_VERTICAL: transform.setScale(1, -1); break;
            case ExifInterface.ORIENTATION_TRANSPOSE: transform.setRotate(90); transform.postScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_90: transform.setRotate(90); break;
            case ExifInterface.ORIENTATION_TRANSVERSE: transform.setRotate(-90); transform.postScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_270: transform.setRotate(-90); break;
            default: return photo;
        }
        Bitmap oriented = Bitmap.createBitmap(photo, 0, 0, photo.getWidth(), photo.getHeight(), transform, true);
        if (oriented != photo) photo.recycle();
        return oriented;
    }

    private static byte[] prepare(Bitmap source) throws IOException {
        if (source == null) throw new IOException("无法读取图片。");
        Bitmap scaled = source;
        Bitmap opaque = null;
        try {
            float factor = Math.min(1, (float) MAX_EDGE / Math.max(source.getWidth(), source.getHeight()));
            int width = Math.round(source.getWidth() * factor), height = Math.round(source.getHeight() * factor);
            if (width < 256 || height < 256) throw new IOException("图片宽高都需要至少 256 像素。");
            if (factor < 1) scaled = Bitmap.createScaledBitmap(source, width, height, true);
            if (scaled.hasAlpha()) {
                opaque = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(opaque);
                canvas.drawColor(0xffffffff);
                canvas.drawBitmap(scaled, 0, 0, null);
            }
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            if (!(opaque == null ? scaled : opaque).compress(Bitmap.CompressFormat.JPEG, 94, bytes) || bytes.size() > MAX_JPEG) {
                throw new IOException("请换一张小于 8 MB 的照片。");
            }
            return bytes.toByteArray();
        } finally {
            if (opaque != null) opaque.recycle();
            if (scaled != source) scaled.recycle();
            source.recycle();
        }
    }

    private void showReference(ImageView view, String id) {
        try (InputStream input = getAssets().open("model-" + id + ".jpg")) {
            view.setImageBitmap(BitmapFactory.decodeStream(input));
        } catch (IOException ignored) {
            view.setImageResource(android.R.drawable.ic_menu_gallery);
        }
    }

    private void readForm() {
        if (originField == null) return;
        origin = originField.getText().toString().trim();
        product = productField.getText().toString().trim();
        for (int index = 0; index < labels.length; index++) labels[index] = shadeFields[index].getText().toString().trim();
    }

    private <T> void work(Callable<T> operation, Consumer<T> success, Consumer<Exception> error) {
        network.execute(() -> {
            try {
                T value = operation.call();
                runOnUiThread(() -> { if (!isFinishing() && !isDestroyed()) success.accept(value); });
            } catch (Exception failure) {
                runOnUiThread(() -> { if (!isFinishing() && !isDestroyed()) error.accept(failure); });
            }
        });
    }

    private void formMessage(String value) { message = value; showForm(); }
    private void formFailure(Exception error) { busy = false; formMessage(failure(error)); }
    private void resultFailure(Exception error) { busy = false; message = failure(error); showResults(true); }
    private static String failure(Exception error) {
        if (error instanceof java.net.SocketTimeoutException) return "连接试穿服务超时，请稍后重试。";
        if (error instanceof java.net.UnknownHostException || error instanceof java.net.ConnectException) return "无法连接试穿服务，请核对 HTTPS 地址。";
        if (error instanceof javax.net.ssl.SSLException) return "试穿服务的 HTTPS 证书校验失败。";
        return error instanceof IOException && error.getMessage() != null ? error.getMessage() : "试穿服务返回的内容无法处理。";
    }

    private static String status(JSONObject shade) {
        switch (shade.optString("status")) {
            case "queued": return "排队中";
            case "running": return "生成中";
            case "succeeded": return "已生成";
            case "failed": return "生成失败";
            case "expired": return "图片已过期";
            case "cancelled": return "已取消";
            default: return "结果待核对";
        }
    }

    private LinearLayout page(boolean keepPosition) {
        int offset = keepPosition && scroll != null ? scroll.getScrollY() : 0;
        scroll = new ScrollView(this);
        LinearLayout view = new LinearLayout(this);
        view.setOrientation(LinearLayout.VERTICAL);
        int inset = dp(18);
        view.setPadding(inset, inset, inset, inset);
        scroll.addView(view);
        setContentView(scroll);
        if (offset > 0) scroll.post(() -> scroll.scrollTo(0, offset));
        return view;
    }

    private LinearLayout columns(LinearLayout parent) {
        LinearLayout row = new LinearLayout(this);
        parent.addView(row);
        return row;
    }

    private LinearLayout column(LinearLayout row) {
        LinearLayout cell = new LinearLayout(this);
        cell.setOrientation(LinearLayout.VERTICAL);
        cell.setPadding(dp(4), 0, dp(4), 0);
        row.addView(cell, new LinearLayout.LayoutParams(0, -2, 1));
        return cell;
    }

    private void text(LinearLayout parent, String value, int size) {
        TextView label = new TextView(this);
        label.setText(value);
        label.setTextSize(size);
        label.setPadding(0, dp(6), 0, dp(6));
        parent.addView(label);
    }

    private void button(LinearLayout parent, String label, Runnable action) {
        Button view = new Button(this);
        view.setText(label);
        view.setEnabled(!busy);
        view.setOnClickListener(ignored -> action.run());
        parent.addView(view, new LinearLayout.LayoutParams(-1, -2));
    }

    private EditText input(LinearLayout parent, String hint, String value, int type) {
        EditText entry = new EditText(this);
        entry.setSingleLine(true);
        entry.setInputType(type);
        entry.setHint(hint);
        entry.setText(value);
        entry.setEnabled(!busy);
        parent.addView(entry, new LinearLayout.LayoutParams(-1, -2));
        return entry;
    }

    private ImageView image(LinearLayout parent, Bitmap photo, int height) {
        ImageView view = new ImageView(this);
        view.setScaleType(ImageView.ScaleType.FIT_CENTER);
        view.setBackgroundColor(0xfff1f2f3);
        if (photo != null) view.setImageBitmap(photo);
        parent.addView(view, new LinearLayout.LayoutParams(-1, dp(height)));
        return view;
    }

    private int dp(int amount) { return Math.round(getResources().getDisplayMetrics().density * amount); }
}
