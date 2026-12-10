package cn.daleme.tryonprobe;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

final class OutfitReviewClient {
    private static final String PATH = "/api/outfit-reviews";
    private final URI origin;

    OutfitReviewClient(String entered) throws IOException {
        try {
            origin = new URI(entered.trim());
            String host = origin.getHost();
            boolean loopback = "localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host);
            boolean supported = "https".equalsIgnoreCase(origin.getScheme())
                || (loopback && "http".equalsIgnoreCase(origin.getScheme()));
            if (host != null && supported && origin.getRawUserInfo() == null
                && origin.getRawQuery() == null && origin.getRawFragment() == null
                && (origin.getPath().isEmpty() || "/".equals(origin.getPath()))
                && (origin.getPort() == -1 || (origin.getPort() > 0 && origin.getPort() <= 65535))) return;
        } catch (Exception ignored) { /* Show the same field error. */ }
        throw new IOException("请填写买前点评服务的 HTTPS 根地址，或本机调试地址。");
    }

    JSONArray scenes() throws Exception { return request(PATH + "/scenes", null).getJSONArray("scenes"); }

    JSONObject review(JSONObject input) throws Exception { return request(PATH, input); }

    JSONObject chat(JSONObject input) throws Exception { return request("/api/outfit-chat", input); }

    JSONArray dayScenes() throws Exception { return request("/api/outfit-chat/day-plan/scenes", null).getJSONArray("scenes"); }

    JSONObject dayPlan(JSONObject input) throws Exception { return request("/api/outfit-chat/day-plan", input); }

    JSONObject shopping(JSONObject input) throws Exception { return request("/api/shopping-insights", input); }

    JSONArray weatherCities() throws Exception { return request("/api/outfit-chat/weather-cities", null).getJSONArray("cities"); }

    private JSONObject request(String path, JSONObject input) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) origin.resolve(path).toURL().openConnection();
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(300000);
        connection.setInstanceFollowRedirects(false);
        try {
            if (input != null) {
                byte[] payload = input.toString().getBytes(StandardCharsets.UTF_8);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(payload.length);
                try (OutputStream output = connection.getOutputStream()) { output.write(payload); }
            }
            int status = connection.getResponseCode();
            InputStream stream = status == 200 ? connection.getInputStream() : connection.getErrorStream();
            if (stream == null) throw new IOException("点评服务返回 HTTP " + status + "。");
            try (InputStream response = stream; ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[4096];
                int count;
                while ((count = response.read(buffer)) != -1) {
                    if (bytes.size() + count > 1024 * 1024) throw new IOException("点评响应过大。");
                    bytes.write(buffer, 0, count);
                }
                JSONObject data = new JSONObject(new String(bytes.toByteArray(), StandardCharsets.UTF_8));
                if (status != 200) throw new IOException(data.optString("error", "点评服务暂时不可用。"));
                return data;
            }
        } finally {
            connection.disconnect();
        }
    }
}
