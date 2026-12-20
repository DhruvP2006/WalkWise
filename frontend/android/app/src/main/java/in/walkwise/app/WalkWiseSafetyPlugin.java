package in.walkwise.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.os.Build;
import android.provider.Settings;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "WalkWiseSafety",
    permissions = {
        @Permission(
            alias = "location",
            strings = {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}
        )
    }
)
public class WalkWiseSafetyPlugin extends Plugin {
    private static volatile JSObject pendingSharedPin = null;
    private static final ExecutorService VISION_EXECUTOR = Executors.newSingleThreadExecutor();
    private OnDeviceVisionAnalyzer visionAnalyzer = null;

    @PluginMethod
    public void analyzeVisionFrame(PluginCall call) {
        String imageBase64 = call.getString("imageBase64", "");
        float conf = call.getFloat("conf", 0.30f);
        if (imageBase64 == null || imageBase64.isEmpty()) {
            call.reject("Missing image data.");
            return;
        }
        if (visionAnalyzer == null) {
            visionAnalyzer = new OnDeviceVisionAnalyzer(getContext());
        }
        final OnDeviceVisionAnalyzer analyzer = visionAnalyzer;
        VISION_EXECUTOR.execute(() -> {
            try {
                JSObject result = analyzer.analyzeBase64(imageBase64, conf);
                call.resolve(result);
            } catch (Exception ex) {
                call.reject("On-device vision failed: " + ex.getMessage());
            }
        });
    }

    public static void setPendingSharedPin(JSObject pin) {
        pendingSharedPin = pin;
    }

    private boolean hasLocationPermission(Context ctx) {
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void startGuard(PluginCall call) {
        Context ctx = getContext();
        if (!hasLocationPermission(ctx)) {
            requestPermissionForAlias("location", call, "locationPermsCallback");
            return;
        }
        launchGuardService(call);
    }

    @PermissionCallback
    private void locationPermsCallback(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED || hasLocationPermission(getContext())) {
            launchGuardService(call);
        } else {
            call.reject("Location permission is required for background crossing alerts.");
        }
    }

    private void launchGuardService(PluginCall call) {
        Context ctx = getContext();
        Intent svc = new Intent(ctx, WalkWiseSafetyService.class);
        svc.putExtra(WalkWiseSafetyService.EXTRA_CROSSINGS, call.getString("crossingsJson", "[]"));
        svc.putExtra(WalkWiseSafetyService.EXTRA_HAZARDS, call.getString("hazardsJson", "[]"));
        svc.putExtra(WalkWiseSafetyService.EXTRA_NIGHT_MODE, Boolean.TRUE.equals(call.getBoolean("nightMode", false)));
        svc.putExtra(WalkWiseSafetyService.EXTRA_RIDER_MODE, Boolean.TRUE.equals(call.getBoolean("riderMode", false)));
        svc.putExtra(WalkWiseSafetyService.EXTRA_LANG, call.getString("lang", "en"));
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(svc);
            } else {
                ctx.startService(svc);
            }
        } catch (IllegalStateException ex) {
            call.reject("Could not start guard in background: " + ex.getMessage());
            return;
        }
        JSObject ret = new JSObject();
        ret.put("running", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void updateWatchlist(PluginCall call) {
        // Never start a foreground service silently when the user hasn't enabled Guard
        if (!WalkWiseSafetyService.isRunning || !hasLocationPermission(getContext())) {
            call.resolve();
            return;
        }
        Context ctx = getContext();
        Intent svc = new Intent(ctx, WalkWiseSafetyService.class);
        svc.putExtra(WalkWiseSafetyService.EXTRA_CROSSINGS, call.getString("crossingsJson", "[]"));
        svc.putExtra(WalkWiseSafetyService.EXTRA_HAZARDS, call.getString("hazardsJson", "[]"));
        svc.putExtra(WalkWiseSafetyService.EXTRA_NIGHT_MODE, Boolean.TRUE.equals(call.getBoolean("nightMode", false)));
        svc.putExtra(WalkWiseSafetyService.EXTRA_RIDER_MODE, Boolean.TRUE.equals(call.getBoolean("riderMode", false)));
        svc.putExtra(WalkWiseSafetyService.EXTRA_LANG, call.getString("lang", "en"));
        try {
            ctx.startService(svc);
        } catch (IllegalStateException ignored) {
        }
        call.resolve();
    }

    @PluginMethod
    public void stopGuard(PluginCall call) {
        Context ctx = getContext();
        ctx.stopService(new Intent(ctx, WalkWiseSafetyService.class));
        JSObject ret = new JSObject();
        ret.put("running", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void triggerSosAlert(PluginCall call) {
        String title = call.getString("title", "Crossing ahead — look up");
        String body = call.getString("body", "Please watch traffic before stepping off the curb.");
        WalkWiseSafetyService.sendAlert(getContext(), title, body);
        call.resolve();
    }

    @PluginMethod
    public void setTorchBeacon(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        try {
            CameraManager cm = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
            if (cm != null) {
                for (String camId : cm.getCameraIdList()) {
                    CameraCharacteristics chars = cm.getCameraCharacteristics(camId);
                    Boolean hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                    Integer facing = chars.get(CameraCharacteristics.LENS_FACING);
                    if (Boolean.TRUE.equals(hasFlash) && Integer.valueOf(CameraCharacteristics.LENS_FACING_BACK).equals(facing)) {
                        cm.setTorchMode(camId, enabled);
                        JSObject ret = new JSObject();
                        ret.put("enabled", enabled);
                        call.resolve(ret);
                        return;
                    }
                }
            }
            call.reject("No rear flash torch available on this device.");
        } catch (Exception ex) {
            call.reject("Torch unavailable: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void cancelSos(PluginCall call) {
        if (WalkWiseSafetyService.isRunning) {
            Intent svc = new Intent(getContext(), WalkWiseSafetyService.class);
            svc.setAction(WalkWiseSafetyService.ACTION_CANCEL_SOS);
            try {
                getContext().startService(svc);
            } catch (IllegalStateException ignored) {
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception ex) {
            call.reject("Could not open battery settings: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void consumePendingSharedPin(PluginCall call) {
        JSObject out = pendingSharedPin;
        pendingSharedPin = null;
        if (out == null) {
            JSObject empty = new JSObject();
            empty.put("hasPin", false);
            call.resolve(empty);
            return;
        }
        out.put("hasPin", true);
        call.resolve(out);
    }
}
