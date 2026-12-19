package in.walkwise.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {
    private static final Pattern LAT_LON_PATTERN = Pattern.compile("(-?\\d{1,2}\\.\\d{3,}),\\s*(-?\\d{1,3}\\.\\d{3,})");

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
        if (!m.find()) return;

        try {
            double lat = Double.parseDouble(m.group(1));
            double lon = Double.parseDouble(m.group(2));
            JSObject pin = new JSObject();
            pin.put("lat", lat);
            pin.put("lon", lon);
            pin.put("label", label);
            WalkWiseSafetyPlugin.setPendingSharedPin(pin);
            if (bridge != null) {
                bridge.triggerJSEvent("walkwise:sharedPin", "window", pin.toString());
            }
        } catch (NumberFormatException ignored) {
            // Ignore malformed shared text
        }
    }
}
