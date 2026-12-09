package cn.daleme.tryonprobe;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import java.io.IOException;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public final class OutfitChatActivity extends Activity {
    private static final int PHOTO = 320;
    private static final String SAVED_CHAT = "outfitChat";
    private static final String[] IDS = {"outerwear", "top", "bottom", "shoes", "bag", "accessories"};
    private static final String[] LABELS = {"外套", "上衣", "下装", "鞋", "包", "饰品"};
    private static final String[] DAY_PERIODS = {"上午", "下午", "晚上"};
    private static final String[] DAY_DEFAULTS = {"client-casual", "rain", "date"};
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private JSONArray turns = new JSONArray();
    private JSONArray card = new JSONArray();
    private JSONArray changed = new JSONArray();
    private JSONObject dayPlan;
    private ScrollView scroll;
    private LinearLayout transcript, outfit, attachment;
    private EditText composer, title, merchant;
    private TextView status;
    private Button edit, send, weatherButton, dayButton;
    private ImageView photoView;
    private Spinner slot;
    private byte[] photo;
    private String target;
    private String weatherCity = "", weatherCityName = "", lastWeather = "";
    private boolean busy;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout page = AppStyle.vertical(this);
        page.setBackgroundColor(AppStyle.PAPER);
        setContentView(page);
        LinearLayout header = new LinearLayout(this);
        header.addView(AppStyle.button(this, "‹ 返回", AppStyle.Action.QUIET, view -> finish()));
        TextView heading = AppStyle.label(this, "穿搭聊天", 22, AppStyle.PLUM, true);
        header.addView(heading, new LinearLayout.LayoutParams(0, -2, 1));
        header.addView(AppStyle.button(this, "更多", AppStyle.Action.QUIET, view -> options()));
        page.addView(header);

        scroll = new ScrollView(this);
        LinearLayout content = AppStyle.page(scroll);
        page.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        transcript = AppStyle.vertical(this);
        content.addView(transcript);
        welcome();
        outfit = AppStyle.vertical(this);
        content.addView(outfit);

        LinearLayout controls = AppStyle.surface(this, 12);
        page.addView(controls, new LinearLayout.LayoutParams(-1, -2));
        attachment = AppStyle.vertical(this);
        controls.addView(attachment);
        LinearLayout photoRow = new LinearLayout(this);
        attachment.addView(photoRow);
        photoView = AppStyle.photo(this, null, 8);
        photoView.setScaleType(ImageView.ScaleType.FIT_CENTER);
        photoRow.addView(photoView, new LinearLayout.LayoutParams(AppStyle.dp(this, 64), AppStyle.dp(this, 72)));
        LinearLayout photoFields = AppStyle.vertical(this);
        photoRow.addView(photoFields, new LinearLayout.LayoutParams(0, -2, 1));
        title = field(photoFields, "商品名称（可选）");
        merchant = field(photoFields, "商家款色或色号（可选）");
        slot = new Spinner(this);
        slot.setContentDescription("商品图部位");
        ArrayAdapter<String> areas = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, LABELS);
        areas.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        slot.setAdapter(areas);
        attachment.addView(slot);
        AppStyle.action(attachment, "移除图片", AppStyle.Action.QUIET, view -> {
            if (!busy) clearPhoto();
        });
        attachment.setVisibility(View.GONE);
        edit = AppStyle.action(controls, "", AppStyle.Action.QUIET, view -> {
            if (!busy) clearTarget();
        });
        edit.setVisibility(View.GONE);
        weatherCity = getPreferences(MODE_PRIVATE).getString("weatherCity", "");
        weatherCityName = getPreferences(MODE_PRIVATE).getString("weatherCityName", "");
        LinearLayout shortcuts = new LinearLayout(this);
        controls.addView(shortcuts);
        weatherButton = AppStyle.button(this, weatherButtonText(), AppStyle.Action.QUIET, view -> chooseWeather());
        shortcuts.addView(weatherButton, new LinearLayout.LayoutParams(0, -2, 1));
        dayButton = AppStyle.button(this, "安排一天的搭配", AppStyle.Action.SECONDARY, view -> chooseDayScenes());
        shortcuts.addView(dayButton, new LinearLayout.LayoutParams(0, -2, 1));
        composer = field(controls, "说说你想怎么穿");
        composer.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        composer.setMaxLines(3);
        LinearLayout buttons = new LinearLayout(this);
        controls.addView(buttons);
        buttons.addView(AppStyle.button(this, "发商品图", AppStyle.Action.SECONDARY, view -> pick()),
            new LinearLayout.LayoutParams(0, -2, 1));
        send = AppStyle.button(this, "发送", AppStyle.Action.PRIMARY, view -> submit());
        buttons.addView(send, new LinearLayout.LayoutParams(0, -2, 1));
        status = AppStyle.text(controls, "", 13, AppStyle.MUTED, false, 0);
        restoreChat();
    }

    private EditText field(LinearLayout parent, String hint) {
        EditText input = new EditText(this);
        input.setHint(hint);
        input.setSingleLine(true);
        input.setTextSize(15);
        parent.addView(input, new LinearLayout.LayoutParams(-1, -2));
        return input;
    }

    private void settings() {
        if (busy) return;
        EditText input = new EditText(this);
        input.setSingleLine();
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(origin());
        new AlertDialog.Builder(this).setTitle("穿搭服务地址").setView(input)
            .setNegativeButton("取消", null).setPositiveButton("保存", (dialog, which) ->
                getPreferences(MODE_PRIVATE).edit().putString("origin", input.getText().toString().trim()).apply()).show();
    }

    private void options() {
        if (busy) return;
        new AlertDialog.Builder(this).setItems(new String[] {"服务地址", "新聊天"}, (dialog, choice) -> {
            if (choice == 0) settings();
            else new AlertDialog.Builder(this).setTitle("开始新聊天？")
                .setMessage("当前设备上的聊天和搭配会被清空。")
                .setNegativeButton("取消", null).setPositiveButton("开始", (confirm, which) -> resetChat()).show();
        }).show();
    }

    private String origin() {
        return getPreferences(MODE_PRIVATE).getString("origin", "http://127.0.0.1:4179");
    }

    private String weatherButtonText() {
        return weatherCityName.isEmpty() ? "参考今天的天气" : "天气 · " + weatherCityName + " · 今天";
    }

    private void chooseWeather() {
        if (busy) return;
        String address = origin();
        setBusy(true, "正在加载可选城市…");
        work.execute(() -> {
            try {
                JSONArray cities = new OutfitReviewClient(address).weatherCities();
                ArrayList<String> names = new ArrayList<>();
                ArrayList<String> ids = new ArrayList<>();
                names.add("不参考当天预报");
                ids.add("");
                for (int i = 0; i < cities.length(); i++) {
                    JSONObject city = cities.getJSONObject(i);
                    names.add(city.getString("name"));
                    ids.add(city.getString("id"));
                }
                onScreen(() -> {
                    setBusy(false, "");
                    new AlertDialog.Builder(this).setTitle("参考哪个城市的当日天气？")
                        .setSingleChoiceItems(names.toArray(new String[0]), ids.indexOf(weatherCity), (dialog, choice) -> {
                            setWeather(ids.get(choice), choice == 0 ? "" : names.get(choice));
                            dialog.dismiss();
                        }).setNegativeButton("取消", null).show();
                });
            } catch (Exception error) {
                onScreen(() -> {
                    setBusy(false, "暂时无法加载城市。");
                    new AlertDialog.Builder(this).setTitle("暂时无法加载城市")
                        .setPositiveButton("不参考天气", (dialog, choice) -> setWeather("", ""))
                        .setNegativeButton("返回", null).show();
                });
            }
        });
    }

    private void setWeather(String id, String name) {
        weatherCity = id;
        weatherCityName = name;
        getPreferences(MODE_PRIVATE).edit().putString("weatherCity", id).putString("weatherCityName", name).apply();
        weatherButton.setText(weatherButtonText());
    }

    private void welcome() {
        bubble("穿搭助手", "告诉我场合和喜欢的风格，也可以发一张商品图来配整套。");
    }

    private void restoreChat() {
        String saved = getPreferences(MODE_PRIVATE).getString(SAVED_CHAT, "");
        if (saved.isEmpty()) return;
        try {
            JSONObject snapshot = new JSONObject(saved);
            JSONArray savedTurns = snapshot.getJSONArray("turns");
            JSONArray savedCard = snapshot.getJSONArray("card");
            JSONArray savedChanges = snapshot.getJSONArray("changed");
            for (int index = 0; index < savedTurns.length(); index++) {
                JSONObject turn = savedTurns.getJSONObject(index);
                turn.getString("user");
                turn.getString("assistant");
            }
            for (int index = 0; index < savedCard.length(); index++) savedCard.getJSONObject(index);
            turns = savedTurns;
            card = savedCard;
            changed = savedChanges;
            lastWeather = snapshot.optString("weatherNote", "");
            dayPlan = snapshot.optJSONObject("dayPlan");
            for (int index = 0; index < turns.length(); index++) {
                JSONObject turn = turns.getJSONObject(index);
                LinearLayout sent = bubble("你", turn.getString("user"));
                if (turn.optBoolean("hadPhoto")) {
                    AppStyle.text(sent, "本轮已发商品图", 13, AppStyle.MUTED, false, 0);
                }
                bubble("穿搭助手", turn.getString("assistant"));
            }
            if (card.length() > 0 || dayPlan != null) {
                renderCard();
                showCard();
            }
        } catch (org.json.JSONException error) {
            status.setText("上一次聊天无法恢复，可从「更多」开始新聊天。");
        }
    }

    private boolean saveChat() {
        try {
            JSONObject snapshot = new JSONObject().put("turns", turns).put("card", card).put("changed", changed)
                .put("weatherNote", lastWeather).put("dayPlan", dayPlan);
            return getPreferences(MODE_PRIVATE).edit().putString(SAVED_CHAT, snapshot.toString()).commit();
        } catch (org.json.JSONException error) {
            return false;
        }
    }

    private void resetChat() {
        if (!getPreferences(MODE_PRIVATE).edit().remove(SAVED_CHAT).commit()) {
            status.setText("暂时无法清空聊天，请重试。");
            return;
        }
        turns = new JSONArray();
        card = new JSONArray();
        changed = new JSONArray();
        dayPlan = null;
        lastWeather = "";
        transcript.removeAllViews();
        outfit.removeAllViews();
        welcome();
        composer.setText("");
        clearPhoto();
        clearTarget();
        status.setText("");
        scroll.scrollTo(0, 0);
    }

    private void showCard() {
        scroll.post(() -> scroll.smoothScrollTo(0, outfit.getTop()));
    }

    private void pick() {
        if (busy) return;
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                startActivityForResult(new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*"), PHOTO);
                return;
            } catch (android.content.ActivityNotFoundException ignored) { }
        }
        try {
            startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("image/*"), PHOTO);
        } catch (android.content.ActivityNotFoundException error) { status.setText("系统未能打开相册。"); }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PHOTO || result != RESULT_OK || data == null || data.getData() == null) return;
        setBusy(true, "正在读取商品图…");
        work.execute(() -> {
            try {
                byte[] selected = LiveTryOnActivity.readAlbumPhoto(getContentResolver(), data.getData());
                if (selected.length > 6 * 1024 * 1024) throw new IOException("请使用小于 6 MB 的商品图。");
                onScreen(() -> {
                    photo = selected;
                    title.setText("");
                    merchant.setText("");
                    clearTarget();
                    photoView.setImageBitmap(BitmapFactory.decodeByteArray(selected, 0, selected.length));
                    attachment.setVisibility(View.VISIBLE);
                    setBusy(false, "");
                });
            } catch (Exception error) { failed(error); }
        });
    }

    private void clearPhoto() {
        photo = null;
        title.setText("");
        merchant.setText("");
        photoView.setImageDrawable(null);
        attachment.setVisibility(View.GONE);
    }

    private void clearTarget() {
        target = null;
        edit.setVisibility(View.GONE);
        composer.setHint("说说你想怎么穿");
    }

    private void submit() {
        if (busy) return;
        String text = composer.getText().toString().trim();
        if (text.isEmpty() && photo == null && target == null) {
            status.setText("写一句搭配需求，或发商品图。");
            return;
        }
        final String message = text.isEmpty() ? (photo == null ? "按当前场合换一个同部位搭配" : "保留这件商品，配一套全身穿搭") : text;
        String address = origin();
        String only = target;
        String requestCity = weatherCity;
        byte[] selectedPhoto = photo;
        String photoTitle = title.getText().toString().trim(), photoColor = merchant.getText().toString().trim();
        String photoSlot = IDS[slot.getSelectedItemPosition()];
        JSONArray previous = card;
        JSONArray recent = new JSONArray();
        for (int index = Math.max(0, turns.length() - 6); index < turns.length(); index++) {
            recent.put(turns.optJSONObject(index).optString("user"));
        }
        ((InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(composer.getWindowToken(), 0);
        setBusy(true, "正在搭配…");
        work.execute(() -> {
            try {
                JSONObject body = new JSONObject().put("message", message).put("history", recent).put("card", previous);
                if (only != null) body.put("target", only);
                if (!requestCity.isEmpty()) body.put("weatherCity", requestCity);
                if (selectedPhoto != null) {
                    body.put("photo", new JSONObject().put("slot", photoSlot).put("title", photoTitle)
                        .put("merchantColor", photoColor)
                        .put("dataUrl", "data:image/jpeg;base64," + Base64.encodeToString(selectedPhoto, Base64.NO_WRAP)));
                }
                JSONObject response = new OutfitReviewClient(address).chat(body);
                String reply = response.getString("reply");
                JSONArray next = response.getJSONArray("card");
                JSONArray updates = response.optJSONArray("changed");
                String weatherNote = response.optString("weatherNote", "");
                JSONObject turn = new JSONObject().put("user", message).put("assistant", reply)
                    .put("hadPhoto", selectedPhoto != null);
                onScreen(() -> {
                    turns.put(turn);
                    LinearLayout sent = bubble("你", message);
                    if (selectedPhoto != null) {
                        BitmapFactory.Options thumbnail = new BitmapFactory.Options();
                        thumbnail.inSampleSize = 4;
                        ImageView picture = AppStyle.photo(this, BitmapFactory.decodeByteArray(selectedPhoto, 0, selectedPhoto.length, thumbnail), 8);
                        picture.setScaleType(ImageView.ScaleType.FIT_CENTER);
                        picture.setContentDescription("已发送的商品图");
                        sent.addView(picture, new LinearLayout.LayoutParams(-1, AppStyle.dp(this, 96)));
                    }
                    bubble("穿搭助手", reply);
                    card = next;
                    changed = updates == null ? new JSONArray() : updates;
                    lastWeather = weatherNote;
                    renderCard();
                    composer.setText("");
                    clearPhoto();
                    clearTarget();
                    setBusy(false, saveChat() ? "" : "本轮只保留在当前页面，本机保存失败。");
                    showCard();
                });
            } catch (Exception error) { failed(error); }
        });
    }

    private LinearLayout bubble(String speaker, String text) {
        LinearLayout panel = AppStyle.surface(this, 12);
        transcript.addView(panel, new LinearLayout.LayoutParams(-1, -2));
        AppStyle.text(panel, speaker, 13, AppStyle.PLUM, true, 4);
        AppStyle.text(panel, text, 15, AppStyle.INK, false, 0);
        AppStyle.space(transcript, 8);
        return panel;
    }

    private void renderCard() {
        outfit.removeAllViews();
        if (dayPlan != null) renderDayPlan();
        if (card.length() == 0) return;
        AppStyle.heading(AppStyle.text(outfit, "整套搭配", 21, AppStyle.INK, true, 6));
        if (!lastWeather.isEmpty()) AppStyle.text(outfit, lastWeather, 14, AppStyle.MUTED, false, 8);
        ArrayList<String> updates = new ArrayList<>();
        if (changed.length() > 0 && changed.length() < card.length()) {
            for (int index = 0; index < card.length(); index++) {
                JSONObject entry = card.optJSONObject(index);
                for (int change = 0; change < changed.length(); change++) {
                    if (entry.optString("slot").equals(changed.optString(change))) updates.add(entry.optString("label"));
                }
            }
        }
        if (!updates.isEmpty()) {
            AppStyle.text(outfit, "本次更新 · " + android.text.TextUtils.join("、", updates), 14, AppStyle.PLUM, true, 8);
        }
        for (int index = 0; index < card.length(); index++) {
            JSONObject entry = card.optJSONObject(index);
            LinearLayout panel = AppStyle.surface(this, 12);
            outfit.addView(panel, new LinearLayout.LayoutParams(-1, -2));
            String name = entry.optString("label");
            AppStyle.text(panel, name + (entry.optBoolean("fixed") ? " · 已锁定" : updates.contains(name) ? " · 本次更换" : ""),
                13, AppStyle.PLUM, true, 4);
            AppStyle.text(panel, entry.optString("item"), 17, AppStyle.INK, true, 4);
            AppStyle.text(panel, entry.optString("tip"), 14, AppStyle.MUTED, false, 3);
            AppStyle.action(panel, "换" + name, AppStyle.Action.QUIET, view -> {
                if (busy) return;
                clearPhoto();
                target = entry.optString("slot");
                edit.setText("只换" + name + " · 取消");
                edit.setVisibility(View.VISIBLE);
                composer.setHint("想把" + name + "换成什么样？");
                composer.requestFocus();
            });
            AppStyle.space(outfit, 6);
        }
    }

    private void chooseDayScenes() {
        if (busy) return;
        String address = origin();
        setBusy(true, "正在加载行程…");
        work.execute(() -> {
            try {
                JSONArray scenes = new OutfitReviewClient(address).dayScenes();
                ArrayList<String> ids = new ArrayList<>(), names = new ArrayList<>();
                for (int i = 0; i < scenes.length(); i++) {
                    ids.add(scenes.getJSONObject(i).getString("id"));
                    names.add(scenes.getJSONObject(i).getString("label"));
                }
                if (ids.isEmpty()) throw new IOException("暂时没有可选的场合。");
                onScreen(() -> { setBusy(false, ""); showDayForm(ids, names); });
            } catch (Exception error) { failed(error); }
        });
    }

    private void showDayForm(ArrayList<String> ids, ArrayList<String> names) {
        LinearLayout form = AppStyle.vertical(this);
        int pad = AppStyle.dp(this, 20);
        form.setPadding(pad, pad / 2, pad, 0);
        AppStyle.text(form, "全天保留的外套", 14, AppStyle.PLUM, true, 2);
        EditText anchor = field(form, "外套名称和款色");
        String outerwear = "";
        JSONArray locked = dayPlan == null ? card : dayPlan.optJSONArray("locked");
        for (int i = 0; locked != null && i < locked.length(); i++) {
            JSONObject item = locked.optJSONObject(i);
            if (item != null && "outerwear".equals(item.optString("slot"))) outerwear = item.optString("item");
        }
        if (photo != null && "outerwear".equals(IDS[slot.getSelectedItemPosition()]) && title.length() > 0) {
            outerwear = title.getText().toString().trim();
            if (merchant.length() > 0) outerwear += " · " + merchant.getText().toString().trim();
        }
        anchor.setText(outerwear);
        ArrayAdapter<String> choices = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, names);
        choices.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        Spinner[] fields = new Spinner[DAY_PERIODS.length];
        JSONArray priorStages = dayPlan == null ? null : dayPlan.optJSONArray("stages");
        for (int i = 0; i < fields.length; i++) {
            AppStyle.text(form, DAY_PERIODS[i], 14, AppStyle.INK, true, 1);
            fields[i] = new Spinner(this);
            fields[i].setContentDescription(DAY_PERIODS[i]);
            fields[i].setAdapter(choices);
            JSONObject stage = priorStages == null ? null : priorStages.optJSONObject(i);
            String preferred = stage == null ? DAY_DEFAULTS[i] : stage.optString("scene");
            fields[i].setSelection(Math.max(0, ids.indexOf(preferred)));
            form.addView(fields[i], new LinearLayout.LayoutParams(-1, AppStyle.dp(this, 44)));
        }
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("安排一天的搭配").setView(form)
            .setNegativeButton("取消", null).setPositiveButton("生成", null).create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String name = anchor.getText().toString().trim();
            if (name.isEmpty()) { anchor.setError("请填写外套名称和款色"); return; }
            JSONArray selected = new JSONArray();
            for (Spinner field : fields) selected.put(ids.get(field.getSelectedItemPosition()));
            dialog.dismiss();
            submitDayPlan(name, selected);
        }));
        dialog.show();
    }

    private void submitDayPlan(String anchor, JSONArray scenes) {
        String address = origin();
        JSONArray previous = card;
        setBusy(true, "正在安排一天的搭配…");
        work.execute(() -> {
            try {
                JSONObject input = new JSONObject().put("anchor", anchor).put("scenes", scenes).put("card", previous);
                JSONObject result = new OutfitReviewClient(address).dayPlan(input);
                onScreen(() -> {
                    dayPlan = result;
                    renderCard();
                    setBusy(false, saveChat() ? "" : "一天的搭配只保留在当前页面。");
                    showCard();
                });
            } catch (Exception error) { failed(error); }
        });
    }

    private void renderDayPlan() {
        AppStyle.heading(AppStyle.text(outfit, "一天的搭配", 21, AppStyle.INK, true, 6));
        boolean current = dayPlan.optBoolean("usesCurrentCard");
        String total = "全天换 " + dayPlan.optInt("totalChanges") + " 件 · " + (current ? "从当前搭配出发" : "从上午搭配出发");
        AppStyle.text(outfit, total, 14, AppStyle.PLUM, true, 5);
        JSONArray locked = dayPlan.optJSONArray("locked");
        for (int i = 0; locked != null && i < locked.length(); i++) {
            JSONObject item = locked.optJSONObject(i);
            if (item != null) AppStyle.text(outfit, "已锁定 · " + item.optString("item"), 14, AppStyle.INK, true, 6);
        }
        JSONArray stages = dayPlan.optJSONArray("stages");
        for (int i = 0; stages != null && i < stages.length(); i++) {
            JSONObject stage = stages.optJSONObject(i);
            if (stage == null) continue;
            LinearLayout panel = AppStyle.surface(this, 12);
            outfit.addView(panel, new LinearLayout.LayoutParams(-1, -2));
            AppStyle.text(panel, stage.optString("period") + " · " + stage.optString("label"), 17, AppStyle.INK, true, 6);
            JSONArray changes = stage.optJSONArray("changes");
            if (changes == null || changes.length() == 0) {
                AppStyle.text(panel, i == 0 && !current ? "当天起始搭配" : "这段沿用，不用换", 14, AppStyle.MUTED, false, 4);
            }
            for (int j = 0; changes != null && j < changes.length(); j++) {
                JSONObject piece = changes.optJSONObject(j);
                if (piece != null) AppStyle.text(panel, piece.optString("label") + " · " + piece.optString("from") + " → " + piece.optString("to"),
                    15, AppStyle.PLUM, true, 5);
            }
            JSONArray conflicts = stage.optJSONArray("conflicts");
            for (int j = 0; conflicts != null && j < conflicts.length(); j++) {
                AppStyle.text(panel, conflicts.optString(j), 14, AppStyle.DANGER, true, 4);
            }
            String carry = stage.optString("carry");
            if (!carry.isEmpty()) AppStyle.text(panel, carry, 14, AppStyle.INK, false, 4);
            AppStyle.text(panel, stage.optString("note"), 13, AppStyle.MUTED, false, 4);
            LinearLayout pieces = AppStyle.vertical(this);
            pieces.setVisibility(View.GONE);
            AppStyle.action(panel, "查看本段全身搭配", AppStyle.Action.QUIET, view -> {
                boolean show = pieces.getVisibility() != View.VISIBLE;
                pieces.setVisibility(show ? View.VISIBLE : View.GONE);
                ((TextView) view).setText(show ? "收起全身搭配" : "查看本段全身搭配");
            });
            panel.addView(pieces);
            JSONArray look = stage.optJSONArray("card");
            for (int j = 0; look != null && j < look.length(); j++) {
                JSONObject item = look.optJSONObject(j);
                if (item != null) AppStyle.text(pieces, item.optString("label") + " · " + item.optString("item"),
                    14, AppStyle.INK, false, 4);
            }
            AppStyle.space(outfit, 8);
        }
    }

    private void setBusy(boolean value, String text) {
        busy = value;
        send.setEnabled(!value);
        composer.setEnabled(!value);
        title.setEnabled(!value);
        merchant.setEnabled(!value);
        slot.setEnabled(!value);
        weatherButton.setEnabled(!value);
        dayButton.setEnabled(!value);
        status.setText(text);
    }

    private void onScreen(Runnable update) {
        runOnUiThread(() -> { if (!isDestroyed()) update.run(); });
    }

    private void failed(Exception error) {
        onScreen(() -> setBusy(false, error instanceof java.net.ConnectException ? "无法连接穿搭服务，请核对地址。"
            : error.getMessage() == null ? "操作未完成，请重试。" : error.getMessage()));
    }

    @Override protected void onDestroy() {
        work.shutdownNow();
        super.onDestroy();
    }
}
