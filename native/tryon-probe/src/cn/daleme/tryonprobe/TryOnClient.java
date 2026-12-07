package cn.daleme.tryonprobe;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

final class TryOnClient {
    static final class HttpError extends IOException {
        final int status;

        HttpError(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    private static final String PATH = "/api/tryon-comparisons";
    private static final String COOKIE = "daleme_tryon_session";
    private static final long SESSION_LIFETIME = 86_400_000L;
    private static final int RESPONSE_LIMIT = 16 * 1024 * 1024;
    private static final String KEY_ALIAS = "daleme-tryon-android-session";
    private final URI origin;
    private final SharedPreferences preferences;

    TryOnClient(Context context, String entered) throws IOException {
        try {
            URI requested = new URI(entered.trim());
            String path = requested.getRawPath();
            if (!"https".equalsIgnoreCase(requested.getScheme()) || requested.getHost() == null
                    || requested.getRawUserInfo() != null || requested.getRawQuery() != null
                    || requested.getRawFragment() != null || (path != null && !path.isEmpty() && !"/".equals(path))) {
                throw new IllegalArgumentException();
            }
            int port = requested.getPort() == 443 ? -1 : requested.getPort();
            if (port == 0 || port > 65535) throw new IllegalArgumentException();
            origin = new URI("https", null, requested.getHost().toLowerCase(Locale.ROOT), port, null, null, null);
        } catch (Exception error) {
            throw new IOException("请填写试穿服务的 HTTPS 根地址。");
        }
        preferences = context.getSharedPreferences("tryon-sessions", Context.MODE_PRIVATE);
    }

    String address() { return origin.toString(); }
    boolean hasSession() { return readSession() != null; }

    JSONObject latest() throws Exception {
        if (!hasSession()) return null;
        return latest(collection());
    }

    private JSONObject latest(JSONObject collection) throws Exception {
        JSONArray previous = collection.optJSONArray("comparisons");
        return previous == null || previous.length() == 0 ? null : comparison(previous.getJSONObject(0).getString("id"));
    }

    JSONObject submit(String product, String reference, byte[] person, String[] labels, byte[][] garments) throws Exception {
        JSONObject status = collection();
        if (!hasSession()) throw new IOException("试穿服务未返回可恢复的安全会话。");
        JSONObject existing = latest(status);
        if (existing != null) return existing;
        List<String> staged = new ArrayList<>();
        String submittedPerson = null;
        try {
            JSONObject personInput = new JSONObject().put("kind", "person");
            if (person == null) personInput.put("source", "reference").put("referenceId", reference);
            else personInput.put("source", "photo").put("consent", true).put("dataUrl", dataUrl(person));
            String personId = json(PATH + "/assets", "POST", personInput).getString("id");
            staged.add(personId);
            JSONArray colors = new JSONArray();
            for (int index = 0; index < garments.length; index++) {
                JSONObject input = new JSONObject().put("kind", "garment").put("dataUrl", dataUrl(garments[index]));
                String garment = json(PATH + "/assets", "POST", input).getString("id");
                staged.add(garment);
                colors.put(new JSONObject().put("label", labels[index]).put("garmentId", garment));
            }
            JSONObject input = new JSONObject().put("productName", product).put("personId", personId)
                    .put("colors", colors).put("confirmed", true);
            submittedPerson = personId;
            return json(PATH, "POST", input).getJSONObject("comparison");
        } catch (Exception error) {
            if (submittedPerson != null && !rejectedBeforeCreation(error)) {
                try {
                    JSONObject saved = latest();
                    if (saved != null && submittedPerson.equals(saved.optString("personId"))) return saved;
                } catch (Exception ignored) {
                    // Keep the uploaded inputs until a later lookup can confirm the outcome.
                }
                throw new IOException("提交状态待确认。请先恢复上次试穿，再决定是否重新提交。", error);
            }
            for (String asset : staged) {
                try { deleteAsset(asset); } catch (Exception ignored) { /* Server expiration covers remaining assets. */ }
            }
            throw error;
        }
    }

    private static boolean rejectedBeforeCreation(Exception error) {
        if (!(error instanceof HttpError)) return false;
        int status = ((HttpError) error).status;
        return status >= 400 && status < 500 && status != 408;
    }

    JSONObject comparison(String id) throws Exception {
        return json(PATH + "/" + validID(id), "GET", null).getJSONObject("comparison");
    }

    JSONObject retry(String id, String shade) throws Exception {
        String path = PATH + "/" + validID(id) + "/colors/" + validID(shade) + "/retry";
        return json(path, "POST", new JSONObject()).getJSONObject("comparison");
    }

    void deleteAsset(String id) throws Exception {
        if (!json(PATH + "/assets/" + validID(id), "DELETE", null).optBoolean("deleted")) {
            throw new IOException("服务端未确认删除。");
        }
    }

    byte[] image(String path) throws Exception {
        if (path == null || !path.startsWith(PATH + "/assets/")) throw new IOException("试穿图片地址无效。");
        validID(path.substring((PATH + "/assets/").length()));
        return request(path, "GET", null);
    }

    private JSONObject collection() throws Exception {
        JSONObject value = json(PATH, "GET", null);
        if (!value.optBoolean("enabled")) throw new IOException("服务端尚未启用私有双款色试穿。");
        return value;
    }

    private JSONObject json(String path, String method, JSONObject body) throws Exception {
        return new JSONObject(new String(request(path, method, body), StandardCharsets.UTF_8));
    }

    private byte[] request(String path, String method, JSONObject body) throws Exception {
        HttpsURLConnection connection = (HttpsURLConnection) origin.resolve(path).toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(12_000);
            connection.setReadTimeout(35_000);
            connection.setUseCaches(false);
            connection.setRequestMethod(method);
            String token = readSession();
            if (token != null) connection.setRequestProperty("Cookie", COOKIE + "=" + token);
            if (body != null) {
                byte[] json = body.toString().getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setFixedLengthStreamingMode(json.length);
                try (OutputStream output = connection.getOutputStream()) { output.write(json); }
            }
            int status = connection.getResponseCode();
            if (status < 200 || status > 299) {
                throw new HttpError(status, errorMessage(status, read(connection.getErrorStream(), 64 * 1024)));
            }
            String setCookie = connection.getHeaderField("Set-Cookie");
            if (setCookie != null) {
                try { updateSession(setCookie); }
                catch (Exception error) {
                    if (PATH.equals(path) && "GET".equals(method) && token == null) throw error;
                }
            }
            return read(connection.getInputStream(), RESPONSE_LIMIT);
        } finally {
            connection.disconnect();
        }
    }

    private static String errorMessage(int status, byte[] bytes) {
        JSONObject reply;
        try { reply = new JSONObject(new String(bytes, StandardCharsets.UTF_8)); }
        catch (Exception error) { reply = new JSONObject(); }
        if (status == 429) {
            return reply.optString("error_msg").toLowerCase(Locale.ROOT).contains("time:1 day")
                    ? "当前调试地址的今日额度已用完。" : "试穿服务请求过于频繁，请稍后再试（429）。";
        }
        return reply.optString("error", "试穿服务请求失败（" + status + "）。");
    }

    private static byte[] read(InputStream stream, int limit) throws IOException {
        if (stream == null) return new byte[0];
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (output.size() + count > limit) throw new IOException("试穿服务返回的内容过大。");
                output.write(buffer, 0, count);
            }
            return output.toByteArray();
        }
    }

    private static String dataUrl(byte[] jpeg) {
        return "data:image/jpeg;base64," + Base64.encodeToString(jpeg, Base64.NO_WRAP);
    }

    private static String validID(String id) throws IOException {
        if (!id.matches("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")) {
            throw new IOException("试穿记录无效。");
        }
        return id;
    }

    private String readSession() {
        String saved = preferences.getString(address(), null);
        if (saved == null) return null;
        try {
            byte[] bytes = Base64.decode(saved, Base64.NO_WRAP);
            if (bytes.length <= 12) return null;
            SecretKey key = sessionKey(false);
            if (key == null) return null;
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, bytes, 0, 12));
            cipher.updateAAD(address().getBytes(StandardCharsets.UTF_8));
            JSONObject value = new JSONObject(new String(cipher.doFinal(bytes, 12, bytes.length - 12), StandardCharsets.UTF_8));
            if (System.currentTimeMillis() >= value.getLong("expires")) {
                preferences.edit().remove(address()).apply();
                return null;
            }
            String token = value.getString("token");
            return token.matches("[A-Za-z0-9_-]{43}") ? token : null;
        } catch (Exception error) {
            return null;
        }
    }

    private void updateSession(String header) throws Exception {
        String[] fields = header.split(";");
        if (!fields[0].startsWith(COOKIE + "=")) return;
        String token = fields[0].substring(COOKIE.length() + 1);
        if (!token.matches("[A-Za-z0-9_-]{43}")) throw new IOException("试穿服务返回了无效会话。");
        boolean secure = false;
        boolean scoped = false;
        long lifetime = SESSION_LIFETIME;
        for (String field : fields) {
            String attribute = field.trim();
            if ("Secure".equalsIgnoreCase(attribute)) secure = true;
            if (("Path=" + PATH).equalsIgnoreCase(attribute)) scoped = true;
            if (attribute.regionMatches(true, 0, "Max-Age=", 0, 8)) {
                long seconds = Long.parseLong(attribute.substring(8));
                lifetime = Math.min(Math.max(0, seconds), 86_400) * 1000;
            }
        }
        if (!secure || !scoped) throw new IOException("试穿服务没有返回安全会话。");
        JSONObject value = new JSONObject().put("token", token).put("expires", System.currentTimeMillis() + lifetime);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, sessionKey(true));
        cipher.updateAAD(address().getBytes(StandardCharsets.UTF_8));
        ByteArrayOutputStream encrypted = new ByteArrayOutputStream();
        encrypted.write(cipher.getIV());
        encrypted.write(cipher.doFinal(value.toString().getBytes(StandardCharsets.UTF_8)));
        if (!preferences.edit().putString(address(), Base64.encodeToString(encrypted.toByteArray(), Base64.NO_WRAP)).commit()) {
            throw new IOException("无法在本机保存试穿会话。");
        }
    }

    private static synchronized SecretKey sessionKey(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey key = (SecretKey) store.getKey(KEY_ALIAS, null);
        if (key != null || !create) return key;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
}
