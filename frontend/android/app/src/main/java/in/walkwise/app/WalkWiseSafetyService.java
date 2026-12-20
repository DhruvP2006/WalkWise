package in.walkwise.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.IBinder;
import android.os.VibrationEffect;
import android.os.Vibrator;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Background Crossing & Hazard Guard Foreground Service.
 * Runs silently over Google Maps or when screen is locked using GPS + step cadence.
 */
public class WalkWiseSafetyService extends Service implements SensorEventListener, LocationListener {
    public static final String CHANNEL_BG = "walkwise_guard_bg";
    public static final String CHANNEL_ALERT = "walkwise_guard_alert";
    public static final String EXTRA_CROSSINGS = "crossings_json";
    public static final String EXTRA_HAZARDS = "hazards_json";
    public static final String EXTRA_NIGHT_MODE = "night_mode";
    public static volatile boolean isRunning = false;

    private static final int BG_NOTIF_ID = 101;
    private static final int ALERT_NOTIF_ID = 102;
    private static final long ALERT_COOLDOWN_MS = 45_000L;
    private static final long[] SOS_PATTERN = new long[]{0, 80, 60, 80, 60, 160};

    private static class WatchTarget {
        final String id;
        final double lat;
        final double lon;
        final String title;
        final String body;
        final boolean isHazard;

        WatchTarget(String id, double lat, double lon, String title, String body, boolean isHazard) {
            this.id = id;
            this.lat = lat;
            this.lon = lon;
            this.title = title;
            this.body = body;
            this.isHazard = isHazard;
        }
    }

    private SensorManager sensorManager;
    private LocationManager locationManager;
    private final ArrayDeque<Long> stepTimestamps = new ArrayDeque<>();
    private final List<WatchTarget> watchTargets = new ArrayList<>();
    private final Map<String, Long> lastAlertedAt = new HashMap<>();
    private boolean nightMode = false;
    private boolean ambientMode = false;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels();
        sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            if (intent.hasExtra(EXTRA_NIGHT_MODE)) {
                nightMode = intent.getBooleanExtra(EXTRA_NIGHT_MODE, false);
            }
            if (intent.hasExtra(EXTRA_CROSSINGS) || intent.hasExtra(EXTRA_HAZARDS)) {
                parseWatchTargets(
                    intent.getStringExtra(EXTRA_CROSSINGS),
                    intent.getStringExtra(EXTRA_HAZARDS)
                );
                ambientMode = false;
            }
        }

        // Route-free Ambient Guard: auto-load bundled offline corridor pack if no route targets supplied
        if (watchTargets.isEmpty()) {
            loadAmbientAsset();
            ambientMode = true;
        }

        String notifTitle = ambientMode ? "WalkWise Ambient Guard active" : "WalkWise Guard active";
        String notifText = ambientMode
            ? "No route needed — watching " + watchTargets.size() + " crossings & hazards"
            : "Monitoring " + watchTargets.size() + " crossing/hazard point(s)";

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_BG)
            .setContentTitle(notifTitle)
            .setContentText(notifText)
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();

        if (!hasLocationPermission()) {
            stopSelf();
            return START_NOT_STICKY;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                BG_NOTIF_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            );
        } else {
            startForeground(BG_NOTIF_ID, notification);
        }

        isRunning = true;
        registerSensors();
        return START_STICKY;
    }

    private void loadAmbientAsset() {
        watchTargets.clear();
        try (InputStream is = getAssets().open("ambient_watch.json");
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) != -1) {
                bos.write(buf, 0, n);
            }
            JSONObject root = new JSONObject(bos.toString(StandardCharsets.UTF_8.name()));
            JSONArray cr = root.optJSONArray("crossings");
            JSONArray hz = root.optJSONArray("hazards");
            parseWatchTargets(
                cr != null ? cr.toString() : null,
                hz != null ? hz.toString() : null,
                2000
            );
        } catch (Exception ignored) {
            // Keep service alive even if asset is unavailable
        }
    }

    private void parseWatchTargets(@Nullable String crossingsJson, @Nullable String hazardsJson) {
        parseWatchTargets(crossingsJson, hazardsJson, 80);
    }

    private void parseWatchTargets(@Nullable String crossingsJson, @Nullable String hazardsJson, int maxItems) {
        watchTargets.clear();
        try {
            if (crossingsJson != null && !crossingsJson.isEmpty()) {
                JSONArray arr = new JSONArray(crossingsJson);
                for (int i = 0; i < Math.min(arr.length(), maxItems); i++) {
                    JSONObject o = arr.getJSONObject(i);
                    double lat = o.getDouble("lat");
                    double lon = o.getDouble("lon");
                    boolean signal = o.optBoolean("signal", false);
                    boolean litYes = o.optBoolean("lit_yes", false);
                    String id = "cr_" + o.optString("node_id", String.valueOf(i));
                    String title = (!litYes || nightMode) ? "Unlit crossing ahead" : "Crossing ahead — look up";
                    String body = signal
                        ? "Check pedestrian signal before stepping off the curb."
                        : "Uncontrolled junction nearby. Watch traffic both ways.";
                    watchTargets.add(new WatchTarget(id, lat, lon, title, body, false));
                }
            }
        } catch (Exception ignored) {
            // Keep service alive even if malformed JSON passed
        }

        try {
            if (hazardsJson != null && !hazardsJson.isEmpty()) {
                JSONArray arr = new JSONArray(hazardsJson);
                for (int i = 0; i < Math.min(arr.length(), maxItems); i++) {
                    JSONObject o = arr.getJSONObject(i);
                    double lat = o.getDouble("lat");
                    double lon = o.getDouble("lon");
                    String type = o.optString("type", "hazard").replace('_', ' ');
                    String street = o.optString("street_name", "ahead");
                    String id = "hz_" + o.optString("id", String.valueOf(i));
                    watchTargets.add(
                        new WatchTarget(
                            id,
                            lat,
                            lon,
                            "Caution: " + type,
                            "Reported near " + street + ". Watch your step.",
                            true
                        )
                    );
                }
            }
        } catch (Exception ignored) {
            // Ignore malformed hazard list
        }
    }

    private void registerSensors() {
        if (sensorManager != null) {
            Sensor step = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR);
            if (step != null) {
                sensorManager.registerListener(this, step, SensorManager.SENSOR_DELAY_NORMAL);
            }
        }
        if (locationManager != null && hasLocationPermission()) {
            try {
                locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    2500L,
                    3f,
                    this
                );
            } catch (SecurityException ignored) {
                // Permission revoked mid-session
            }
        }
    }

    private boolean hasLocationPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm == null) return;
            NotificationChannel bg = new NotificationChannel(
                CHANNEL_BG,
                "WalkWise Background Guard",
                NotificationManager.IMPORTANCE_LOW
            );
            NotificationChannel alert = new NotificationChannel(
                CHANNEL_ALERT,
                "WalkWise Crossing Alerts",
                NotificationManager.IMPORTANCE_HIGH
            );
            alert.enableVibration(true);
            alert.setVibrationPattern(SOS_PATTERN);
            nm.createNotificationChannel(bg);
            nm.createNotificationChannel(alert);
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event.sensor.getType() == Sensor.TYPE_STEP_DETECTOR) {
            long now = System.currentTimeMillis();
            stepTimestamps.addLast(now);
            while (!stepTimestamps.isEmpty() && now - stepTimestamps.peekFirst() > 10_000L) {
                stepTimestamps.removeFirst();
            }
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    @Override
    public void onLocationChanged(Location location) {
        float speedMs = location.hasSpeed() ? location.getSpeed() : 0f;
        float accuracyM = location.hasAccuracy() ? location.getAccuracy() : 99f;

        boolean walking = speedMs >= 0.4f && speedMs <= 2.6f && stepTimestamps.size() >= 4;
        if (!walking) {
            return; // Passenger in BEST bus / auto / train — stay silent
        }

        long now = System.currentTimeMillis();
        if (accuracyM > 20f) {
            Long last = lastAlertedAt.get("low_gps");
            if (last == null || now - last > ALERT_COOLDOWN_MS) {
                lastAlertedAt.put("low_gps", now);
                sendAlert(
                    this,
                    "Low GPS precision",
                    "Flyover or building drift (±" + Math.round(accuracyM) + " m). Stay alert."
                );
            }
            return;
        }

        double triggerRadiusM = Math.min(45.0, 25.0 + 1.5 * accuracyM);
        double curLat = location.getLatitude();
        double curLon = location.getLongitude();
        // Fast ~66m bounding-box pre-filter before calling distanceBetween across 1,200+ ambient points
        double degPad = 0.0006;
        float[] distOut = new float[1];
        for (WatchTarget t : watchTargets) {
            if (Math.abs(t.lat - curLat) > degPad || Math.abs(t.lon - curLon) > degPad) {
                continue;
            }
            double rad = t.isHazard ? Math.min(triggerRadiusM, 25.0) : triggerRadiusM;
            Location.distanceBetween(curLat, curLon, t.lat, t.lon, distOut);
            if (distOut[0] <= rad) {
                Long last = lastAlertedAt.get(t.id);
                if (last == null || now - last > ALERT_COOLDOWN_MS) {
                    lastAlertedAt.put(t.id, now);
                    sendAlert(this, t.title, t.body + " (" + Math.round(distOut[0]) + " m)");
                    break;
                }
            }
        }
    }

    public static void sendAlert(Context ctx, String title, String body) {
        Vibrator v = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
        if (v != null && v.hasVibrator()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createWaveform(SOS_PATTERN, -1));
            } else {
                v.vibrate(SOS_PATTERN, -1);
            }
        }
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        Notification n = new NotificationCompat.Builder(ctx, CHANNEL_ALERT)
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
            .setAutoCancel(true)
            .build();
        nm.notify(ALERT_NOTIF_ID, n);
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        if (sensorManager != null) sensorManager.unregisterListener(this);
        if (locationManager != null) locationManager.removeUpdates(this);
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
