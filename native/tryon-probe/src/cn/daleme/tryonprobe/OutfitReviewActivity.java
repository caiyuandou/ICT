package cn.daleme.tryonprobe;

import android.app.Activity;
import android.content.Intent;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.Base64;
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
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public final class OutfitReviewActivity extends Activity {
    private static final String ORIGIN = "http://127.0.0.1:4179";
    private static final int PICK = 300;
    private final ExecutorService requests = Executors.newSingleThreadExecutor();
    private final byte[][] photos = new byte[2][];
    private final ImageView[] previews = new ImageView[2];
    private final EditText[] labels = new EditText[2];
    private final ArrayList<String> sceneIds = new ArrayList<>();
    private ScrollView scroll;
    private LinearLayout results;
    private EditText origin, product, custom;
    private Spinner scenes;
    private CheckBox confirmed;
    private TextView message;
    private Button submit;
    private boolean busy;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        scroll = new ScrollView(this);
        LinearLayout page = AppStyle.page(scroll);
        setContentView(scroll);
        AppStyle.action(page, "‹ 返回", AppStyle.Action.QUIET, view -> finish());
        AppStyle.heading(AppStyle.text(page, "买前点评", 30, AppStyle.PLUM, true, 8));

        LinearLayout service = section(page, "点评服务");
        origin = field(service, "点评服务地址");
        origin.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        origin.setText(getPreferences(MODE_PRIVATE).getString("origin", ORIGIN));
        AppStyle.action(service, "连接并加载场景", AppStyle.Action.QUIET, view -> loadScenes());
        AppStyle.space(page, 12);

        LinearLayout images = section(page, "选图和确认款色");
        product = field(images, "商品名称");
        LinearLayout row = new LinearLayout(this);
        images.addView(row);
        for (int index = 0; index < photos.length; index++) {
            final int slot = index;
            LinearLayout column = AppStyle.vertical(this);
            LinearLayout.LayoutParams width = new LinearLayout.LayoutParams(0, -2, 1);
            if (index == 1) width.leftMargin = AppStyle.dp(this, 10);
            row.addView(column, width);
            previews[index] = AppStyle.photo(this, null, 10);
            previews[index].setScaleType(ImageView.ScaleType.FIT_CENTER);
            previews[index].setContentDescription(index == 0 ? "第一款商品图" : "第二款商品图");
            column.addView(previews[index], new LinearLayout.LayoutParams(-1, AppStyle.dp(this, 108)));
            AppStyle.action(column, index == 0 ? "选第一张" : "选第二张（可选）",
                AppStyle.Action.SECONDARY, view -> pick(slot));
            labels[index] = field(column, "商家款色或色号");
            labels[index].setContentDescription(index == 0 ? "第一款商家色号" : "第二款商家色号");
        }
        AppStyle.action(images, "移除第二张", AppStyle.Action.QUIET, view -> {
            if (busy) return;
            photos[1] = null;
            previews[1].setImageDrawable(null);
            labels[1].setText("");
            confirmed.setChecked(false);
        });
        confirmed = new CheckBox(this);
        confirmed.setText("已核对商家款色，两图属于同一商品");
        images.addView(confirmed);
        TextWatcher recheck = new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence value, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence value, int start, int before, int count) { confirmed.setChecked(false); }
            @Override public void afterTextChanged(Editable value) { }
        };
        product.addTextChangedListener(recheck);
        for (EditText label : labels) label.addTextChangedListener(recheck);
        AppStyle.space(page, 12);

        LinearLayout occasion = section(page, "选场景");
        scenes = new Spinner(this);
        scenes.setContentDescription("点评场景");
        occasion.addView(scenes, new LinearLayout.LayoutParams(-1, AppStyle.dp(this, 48)));
        custom = field(occasion, "输入你的场景");
        scenes.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                custom.setVisibility(sceneIds.get(position).isEmpty() ? View.VISIBLE : View.GONE);
            }
            @Override public void onNothingSelected(AdapterView<?> parent) { }
        });
        setScenes(new JSONArray());
        submit = AppStyle.action(occasion, "查看点评", AppStyle.Action.PRIMARY, view -> submit());
        message = AppStyle.text(occasion, "", 13, AppStyle.MUTED, false, 4);
        results = AppStyle.vertical(this);
        page.addView(results);
        loadScenes();
    }

    private LinearLayout section(LinearLayout page, String title) {
        LinearLayout card = AppStyle.surface(this, 14);
        page.addView(card, new LinearLayout.LayoutParams(-1, -2));
        AppStyle.heading(AppStyle.text(card, title, 18, AppStyle.INK, true, 6));
        return card;
    }

    private EditText field(LinearLayout parent, String hint) {
        EditText input = new EditText(this);
        input.setHint(hint);
        input.setSingleLine(true);
        input.setTextSize(15);
        parent.addView(input, new LinearLayout.LayoutParams(-1, -2));
        return input;
    }

    private void setScenes(JSONArray catalog) {
        ArrayList<String> names = new ArrayList<>();
        sceneIds.clear();
        for (int index = 0; index < catalog.length(); index++) {
            JSONObject scene = catalog.optJSONObject(index);
            if (scene == null) continue;
            sceneIds.add(scene.optString("id"));
            names.add(scene.optString("label"));
        }
        sceneIds.add("");
        names.add("自定义场景");
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, names);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        scenes.setAdapter(adapter);
        custom.setVisibility(catalog.length() == 0 ? View.VISIBLE : View.GONE);
    }

    private void loadScenes() {
        if (busy) return;
        String address = origin.getText().toString().trim();
        message.setText("正在加载场景…");
        run(() -> new OutfitReviewClient(address).scenes(), catalog -> {
            if (!address.equals(origin.getText().toString().trim())) return;
            setScenes(catalog);
            getPreferences(MODE_PRIVATE).edit().putString("origin", address).apply();
            if (!busy) message.setText("场景已加载。");
        }, "暂时无法加载场景。确认服务地址后重试，也可填写自定义场景。");
    }

    private void pick(int slot) {
        if (busy) return;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                startActivityForResult(new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*"), PICK + slot);
                return;
            } catch (android.content.ActivityNotFoundException ignored) { }
        }
        try { startActivityForResult(intent, PICK + slot); }
        catch (android.content.ActivityNotFoundException error) { message.setText("系统未能打开相册。"); }
    }

    @Override protected void onActivityResult(int request, int status, Intent data) {
        super.onActivityResult(request, status, data);
        int slot = request - PICK;
        if (slot < 0 || slot >= photos.length || status != RESULT_OK || data == null || data.getData() == null) return;
        setBusy(true, "正在读取商品图…");
        run(() -> {
            byte[] image = LiveTryOnActivity.readAlbumPhoto(getContentResolver(), data.getData());
            if (image.length > 6 * 1024 * 1024) throw new IllegalArgumentException("请使用小于 6 MB 的商品图。");
            return image;
        }, bytes -> {
            photos[slot] = bytes;
            previews[slot].setImageBitmap(BitmapFactory.decodeByteArray(bytes, 0, bytes.length));
            confirmed.setChecked(false);
            setBusy(false, "已选图，请核对商品款色。");
        }, null);
    }

    private void submit() {
        if (busy) return;
        try {
            String name = product.getText().toString().trim();
            if (name.isEmpty() || photos[0] == null) throw new IllegalArgumentException("请填写商品名称并选第一张图。");
            String first = labels[0].getText().toString().trim();
            String second = labels[1].getText().toString().trim();
            if (first.isEmpty() || (photos[1] != null && (second.isEmpty() || first.equalsIgnoreCase(second)))) {
                throw new IllegalArgumentException("请填写并核对对应的商家款色。");
            }
            if (!confirmed.isChecked()) throw new IllegalArgumentException("请确认商品图和款色。");
            String selected = sceneIds.get(scenes.getSelectedItemPosition());
            String scene = selected.isEmpty() ? custom.getText().toString().trim() : selected;
            if (scene.isEmpty()) throw new IllegalArgumentException("请选择或填写场景。");
            OutfitReviewClient client = new OutfitReviewClient(origin.getText().toString());
            byte[] firstPhoto = photos[0], secondPhoto = photos[1];
            results.removeAllViews();
            setBusy(true, "正在识图和生成点评…");
            run(() -> {
                JSONArray images = new JSONArray().put(upload(first, firstPhoto));
                if (secondPhoto != null) images.put(upload(second, secondPhoto));
                return client.review(new JSONObject().put("product", name).put("photos", images)
                    .put("confirmed", true).put("scene", scene));
            }, result -> {
                setBusy(false, "");
                showResult(result);
            }, null);
        } catch (Exception error) {
            message.setText(error.getMessage());
        }
    }

    private JSONObject upload(String label, byte[] bytes) throws Exception {
        return new JSONObject().put("merchantColor", label)
            .put("dataUrl", "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP));
    }

    private void showResult(JSONObject response) {
        AppStyle.space(results, 12);
        LinearLayout card = section(results, response.optString("product"));
        JSONArray variants = response.optJSONArray("variants");
        ArrayList<String> names = new ArrayList<>();
        for (int i = 0; variants != null && i < variants.length(); i++) names.add(variants.optJSONObject(i).optString("label"));
        detail(card, "商家款色  " + android.text.TextUtils.join(" · ", names));
        detail(card, response.optString("summary"));
        JSONArray reviews = response.optJSONArray("reviews");
        for (int i = 0; reviews != null && i < reviews.length(); i++) {
            JSONObject review = reviews.optJSONObject(i);
            AppStyle.heading(AppStyle.text(card, review.optString("label"), 17, AppStyle.INK, true, 6));
            JSONArray options = review.optJSONArray("options");
            for (int j = 0; options != null && j < options.length(); j++) {
                JSONObject item = options.optJSONObject(j);
                String condition = item.isNull("condition") ? "" : item.optString("condition") + " · ";
                AppStyle.text(card, condition + item.optString("recommendation"), 15, AppStyle.PLUM, true, 4);
                detail(card, item.optString("reason"));
                detail(card, item.optString("pairing"));
            }
        }
        addMessages(card, response.optJSONArray("colorNotices"), false);
        JSONArray imageDetails = response.optJSONArray("imageDetails");
        if (imageDetails != null && imageDetails.length() > 0) {
            LinearLayout details = AppStyle.vertical(this);
            AppStyle.action(card, "图片详情", AppStyle.Action.QUIET,
                view -> details.setVisibility(details.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE));
            addMessages(details, imageDetails, true);
            details.setVisibility(View.GONE);
            card.addView(details);
        }
        JSONArray followUp = response.optJSONArray("followUp");
        for (int index = 0; followUp != null && index < followUp.length(); index++) detail(card, followUp.optString(index));
        scroll.post(() -> scroll.smoothScrollTo(0, results.getTop()));
    }

    private void addMessages(LinearLayout parent, JSONArray entries, boolean showLabel) {
        for (int i = 0; entries != null && i < entries.length(); i++) {
            JSONObject item = entries.optJSONObject(i);
            String text = item.optString("message");
            if (showLabel) detail(parent, item.optString("label") + " · " + text);
            else AppStyle.text(parent, text, 14, AppStyle.DANGER, false, 8);
        }
    }

    private void detail(LinearLayout card, String value) {
        AppStyle.text(card, value, 14, AppStyle.INK, false, 8);
    }

    private void setBusy(boolean value, String text) {
        busy = value;
        submit.setEnabled(!value);
        origin.setEnabled(!value);
        product.setEnabled(!value);
        confirmed.setEnabled(!value);
        scenes.setEnabled(!value);
        custom.setEnabled(!value);
        for (EditText label : labels) label.setEnabled(!value);
        message.setText(text);
    }

    private interface Task<T> { T perform() throws Exception; }
    private interface Success<T> { void accept(T value); }

    private <T> void run(Task<T> task, Success<T> success, String failure) {
        requests.execute(() -> {
            try {
                T value = task.perform();
                runOnUiThread(() -> { if (!isDestroyed()) success.accept(value); });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    if (failure != null) {
                        if (!busy) message.setText(failure);
                        return;
                    }
                    setBusy(false, error instanceof java.net.SocketTimeoutException ? "点评超时，请重试。"
                        : error instanceof java.net.ConnectException ? "连接不到点评服务，请核对服务地址。"
                        : error.getMessage() == null ? "操作未完成，请重试。" : error.getMessage());
                });
            }
        });
    }

    @Override protected void onDestroy() {
        requests.shutdownNow();
        super.onDestroy();
    }
}
