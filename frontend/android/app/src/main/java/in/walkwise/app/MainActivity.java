package in.walkwise.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {
    private static final Pattern LAT_LON_PATTERN = Pattern.compile("(-?\\d{1,2}\\.\\d{3,}),\\s*(-?\\d{1,3}\\.\\d{3,})");
    private static final Pattern SHORT_URL_PATTERN = Pattern.compile("(https://(?:maps\\.app\\.goo\\.gl|goo\\.gl/maps)/\\S+)");
    private static final Set<String> ALLOWED_REDIRECT_HOSTS = new HashSet<>(Arrays.asList(
        "maps.app.goo.gl", "goo.gl", "www.google.com", "maps.google.com", "google.com"
    ));
    private static final ExecutorService LINK_EXECUTOR = Executors.newSingleThreadExecutor();

    private static boolean isValidCoord(double lat, double lon) {
        return Math.abs(lat) <= 90.0 && Math.abs(lon) <= 180.0;
    }

    private static boolean isAllowedRedirectUrl(String url) {
        try {
            URI u = new URI(url);
            String host = u.getHost();
            return "https".equalsIgnoreCase(u.getScheme()) && host != null && ALLOWED_REDIRECT_HOSTS.contains(host.toLowerCase(Locale.ROOT));
        } catch (Exception ex) {
            return false;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(WalkWiseSafetyPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        handleIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void emitSharedPin(double lat, double lon, String label) {
        JSObject pin = new JSObject();
        pin.put("lat", lat);
        pin.put("lon", lon);
        pin.put("label", label);
        WalkWiseSafetyPlugin.setPendingSharedPin(pin);
        if (bridge != null) {
            runOnUiThread(() -> bridge.triggerJSEvent("walkwise:sharedPin", "window", pin.toString()));
        }
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String candidate = null;
        String label = "Shared from Maps";

        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            Uri uri = intent.getData();
            candidate = uri.toString();
            String q = uri.getQueryParameter("q");
            if (q != null && !q.isEmpty()) {
                label = q.length() > 40 ? q.substring(0, 40) : q;
            }
        } else if (Intent.ACTION_SEND.equals(action) && "text/plain".equals(intent.getType())) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            String subj = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            if (text != null) candidate = text;
            if (subj != null && !subj.isEmpty()) label = subj;
        }

        if (candidate == null) return;
        Matcher m = LAT_LON_PATTERN.matcher(candidate);
        if (m.find()) {
            try {
                double lat = Double.parseDouble(m.group(1));
                double lon = Double.parseDouble(m.group(2));
                if (isValidCoord(lat, lon)) {
                    emitSharedPin(lat, lon, label);
                }
            } catch (NumberFormatException ignored) {
            }
            return;
        }

        Matcher shortMatch = SHORT_URL_PATTERN.matcher(candidate);
        if (shortMatch.find()) {
            final String shortUrl = shortMatch.group(1);
            final String finalLabel = label;
            LINK_EXECUTOR.execute(() -> {
                HttpURLConnection conn = null;
                try {
                    String current = shortUrl;
                    for (int hop = 0; hop < 3; hop++) {
                        if (!isAllowedRedirectUrl(current)) break;
                        conn = (HttpURLConnection) new URL(current).openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(4000);
                        conn.setReadTimeout(4000);
                        conn.setRequestMethod("GET");
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || loc.isEmpty()) break;
                        Matcher lm = LAT_LON_PATTERN.matcher(loc);
                        if (lm.find()) {
                            double lat = Double.parseDouble(lm.group(1));
                            double lon = Double.parseDouble(lm.group(2));
                            if (isValidCoord(lat, lon)) {
                                emitSharedPin(lat, lon, finalLabel);
                            }
                            return;
                        }
                        if (!isAllowedRedirectUrl(loc)) break;
                        current = loc;
                    }
                } catch (Exception ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }
            });
        }
    }
}
