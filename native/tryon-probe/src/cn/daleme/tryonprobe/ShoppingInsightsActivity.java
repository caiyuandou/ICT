package cn.daleme.tryonprobe;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public final class ShoppingInsightsActivity extends Activity {
    private static final int PICK_REVIEW = 350;
    private final ExecutorService jobs = Executors.newSingleThreadExecutor();
    private ScrollView scroll;
    private EditText share, query, price, material, reviews, origin;
    private TextView attachment, status;
    private LinearLayout results;
    private Button submit;
    private byte[] screenshot;
    private boolean busy;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        scroll = new ScrollView(this);
        LinearLayout page = AppStyle.page(scroll);
        setContentView(scroll);
        AppStyle.action(page, "‹ 返回", AppStyle.Action.QUIET, view -> finish());
        AppStyle.heading(AppStyle.text(page, "商品对比与评价", 28, AppStyle.PLUM, true, 10));
        share = field(page, "粘贴淘宝分享（可选）", true);
        query = field(page, "相似款关键词，例如深棕翻领工装外套", false);
        price = field(page, "当前商品标价（可选，元）", false);
        price.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        material = field(page, "粘贴商家面料成分或详情（可选）", true);
        reviews = field(page, "粘贴买家评价，每条一行（可选）", true);
        AppStyle.action(page, "选择评价截图", AppStyle.Action.SECONDARY, view -> pick());
        attachment = AppStyle.text(page, "", 13, AppStyle.MUTED, false, 0);
        AppStyle.action(page, "移除评价截图", AppStyle.Action.QUIET, view -> {
            if (!busy) { screenshot = null; attachment.setText(""); }
        });
        origin = field(page, "点评服务地址", false);
        origin.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        origin.setText(getPreferences(MODE_PRIVATE).getString("origin", "http://127.0.0.1:4179"));
        submit = AppStyle.action(page, "生成买前对比", AppStyle.Action.PRIMARY, view -> submit());
        status = AppStyle.text(page, "", 14, AppStyle.MUTED, false, 6);
        results = AppStyle.vertical(this);
        page.addView(results);
        if (Intent.ACTION_SEND.equals(getIntent().getAction())) {
            CharSequence shared = getIntent().getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (shared != null) share.setText(shared.toString());
        }
    }

    private EditText field(LinearLayout page, String hint, boolean multiline) {
        EditText input = new EditText(this);
        input.setHint(hint);
        input.setSingleLine(!multiline);
        if (multiline) input.setMaxLines(4);
        page.addView(input, new LinearLayout.LayoutParams(-1, -2));
        return input;
    }

    private void pick() {
        if (busy) return;
        try {
            Intent picker = Build.VERSION.SDK_INT >= 33 ? new Intent(MediaStore.ACTION_PICK_IMAGES)
                : new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
            startActivityForResult(picker.setType("image/*"), PICK_REVIEW);
        } catch (android.content.ActivityNotFoundException error) {
            status.setText("系统未能打开相册。请粘贴评价文字。");
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_REVIEW || result != RESULT_OK || data == null || data.getData() == null) return;
        setBusy(true, "正在读取评价截图…");
        jobs.execute(() -> {
            try {
                byte[] image = LiveTryOnActivity.readAlbumPhoto(getContentResolver(), data.getData());
                if (image.length > 6 * 1024 * 1024) throw new IllegalArgumentException("请选择小于 6 MB 的截图。");
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    screenshot = image;
                    attachment.setText("已附上 1 张评价截图");
                    setBusy(false, "");
                });
            } catch (Exception error) { fail(error); }
        });
    }

    private void submit() {
        if (busy) return;
        String address = origin.getText().toString().trim();
        try {
            JSONObject input = new JSONObject().put("share", share.getText().toString()).put("query", query.getText().toString())
                .put("currentPrice", price.getText().toString()).put("material", material.getText().toString())
                .put("reviews", reviews.getText().toString());
            byte[] image = screenshot;
            ((InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(submit.getWindowToken(), 0);
            setBusy(true, "正在整理相似款和评价…");
            jobs.execute(() -> {
                try {
                    if (image != null) input.put("reviewScreenshot", "data:image/jpeg;base64," + Base64.encodeToString(image, Base64.NO_WRAP));
                    JSONObject response = new OutfitReviewClient(address).shopping(input);
                    runOnUiThread(() -> {
                        if (isDestroyed()) return;
                        getPreferences(MODE_PRIVATE).edit().putString("origin", address).apply();
                        setBusy(false, "");
                        render(response);
                    });
                } catch (Exception error) { fail(error); }
            });
        } catch (Exception error) { fail(error); }
    }

    private void render(JSONObject response) {
        results.removeAllViews();
        AppStyle.heading(AppStyle.text(results, "对比结果", 22, AppStyle.INK, true, 7));
        link("打开原分享", response, "originalUrl");
        link("去淘宝搜相似款", response, "searchUrl");
        if (!response.isNull("currentPrice")) detail("当前标价（你填写的） ¥" + response.optString("currentPrice"));
        JSONObject candidates = response.optJSONObject("candidates");
        if (candidates != null) {
            JSONArray products = candidates.optJSONArray("products");
            if (products != null && products.length() > 0) {
                detail("淘宝联盟候选 · 价格为预估到手价");
                for (int index = 0; index < products.length(); index++) {
                    JSONObject product = products.optJSONObject(index);
                    String title = product.optString("title");
                    if (!product.isNull("estimatedPrice")) title += " · ¥" + product.optString("estimatedPrice");
                    link(title, product, "url");
                    if (!product.optString("shop").isEmpty()) detail(product.optString("shop"));
                    if (!product.isNull("priceDifference")) detail("预估价减当前标价：¥" + product.optString("priceDifference"));
                }
            } else if (!response.isNull("searchUrl")) {
                detail("可以打开淘宝搜索结果查看实时商品与价格。");
            }
        }
        String copiedMaterial = response.optString("merchantMaterial");
        if (!copiedMaterial.isEmpty()) detail("商家面料资料（你提供的）\n" + copiedMaterial);
        JSONObject analysis = response.optJSONObject("analysis");
        if (analysis != null && "available".equals(analysis.optString("status"))) {
            String materialSummary = analysis.optString("materialSummary");
            if (!materialSummary.isEmpty()) detail("面料分析\n" + materialSummary);
            int count = analysis.optInt("sampleCount");
            detail(count > 0 ? "评价总结 · 基于 " + count + " 条可识别评价" : "本次没有识别到可总结的买家评价。");
            JSONArray topics = analysis.optJSONArray("topics");
            for (int index = 0; topics != null && index < topics.length(); index++) {
                JSONObject topic = topics.optJSONObject(index);
                detail(topic.optString("label") + "：正面 " + topic.optInt("positive")
                    + "，负面 " + topic.optInt("negative") + "，有分歧 " + topic.optInt("mixed"));
            }
            JSONArray samples = analysis.optJSONArray("samples");
            for (int index = 0; samples != null && index < samples.length(); index++)
                detail("评价片段 · " + samples.optJSONObject(index).optString("quote"));
        } else if (analysis != null && "unavailable".equals(analysis.optString("status"))) {
            detail("评价或面料分析暂时不可用，原资料仍可用来重试。");
        }
        scroll.post(() -> scroll.smoothScrollTo(0, results.getTop()));
    }

    private void link(String title, JSONObject data, String field) {
        if (data.isNull(field)) return;
        Uri url = Uri.parse(data.optString(field));
        if (!"https".equals(url.getScheme()) || url.getHost() == null) return;
        AppStyle.action(results, title, AppStyle.Action.SECONDARY, view -> {
            try { startActivity(new Intent(Intent.ACTION_VIEW, url)); }
            catch (android.content.ActivityNotFoundException error) { status.setText("设备未安装可打开该链接的应用。"); }
        });
    }

    private void detail(String value) { AppStyle.text(results, value, 14, AppStyle.INK, false, 8); }

    private void setBusy(boolean value, String message) {
        busy = value;
        submit.setEnabled(!value);
        for (EditText field : new EditText[] {share, query, price, material, reviews, origin}) field.setEnabled(!value);
        status.setText(message);
    }

    private void fail(Exception error) {
        runOnUiThread(() -> {
            if (!isDestroyed()) setBusy(false, error.getMessage() == null ? "提交未完成，请重试。" : error.getMessage());
        });
    }

    @Override protected void onDestroy() {
        jobs.shutdownNow();
        super.onDestroy();
    }
}
