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
import java.util.ArrayDeque;

/**
 * Background Crossing & Hazard Guard Foreground Service.
 * Runs silently over Google Maps or when screen is locked using GPS + step cadence.
 */
public class WalkWiseSafetyService extends Service implements SensorEventListener, LocationListener {
    public static final String CHANNEL_BG = "walkwise_guard_bg";
    public static final String CHANNEL_ALERT = "walkwise_guard_alert";
    private static final int BG_NOTIF_ID = 101;
    private static final int ALERT_NOTIF_ID = 102;
    private static final long[] SOS_PATTERN = new long[]{0, 80, 60, 80, 60, 160};

    private SensorManager sensorManager;
    private LocationManager locationManager;
    private final ArrayDeque<Long> stepTimestamps = new ArrayDeque<>();
    private float lastSpeedMs = 0f;
    private float lastAccuracyM = 99f;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels();
        sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification notification = new NotificationCompat.Builder(this, CHANNEL_BG)
            .setContentTitle("WalkWise Guard active")
            .setContentText("Watching crossings and hazards in the background")
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                BG_NOTIF_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            );
        } else {
            startForeground(BG_NOTIF_ID, notification);
        }

        registerSensors();
        return START_STICKY;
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
        lastSpeedMs = location.hasSpeed() ? location.getSpeed() : 0f;
        lastAccuracyM = location.hasAccuracy() ? location.getAccuracy() : 99f;

        boolean walking = lastSpeedMs >= 0.4f && lastSpeedMs <= 2.6f && stepTimestamps.size() >= 4;
        if (!walking) {
            return; // Passenger in BEST bus / auto / train — stay silent
        }
        if (lastAccuracyM > 20f) {
            sendAlert(
                this,
                "Low GPS precision",
                "Flyover or building interference (±" + Math.round(lastAccuracyM) + " m). Stay alert."
            );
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
