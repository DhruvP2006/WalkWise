package in.walkwise.app;

import android.content.Context;
import android.content.Intent;
import android.hardware.camera2.CameraManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "WalkWiseSafety")
public class WalkWiseSafetyPlugin extends Plugin {
    private static JSObject pendingSharedPin = null;

    public static void setPendingSharedPin(JSObject pin) {
        pendingSharedPin = pin;
    }

    @PluginMethod
    public void startGuard(PluginCall call) {
        Context ctx = getContext();
        Intent svc = new Intent(ctx, WalkWiseSafetyService.class);
        svc.putExtra(WalkWiseSafetyService.EXTRA_CROSSINGS, call.getString("crossingsJson", "[]"));
        svc.putExtra(WalkWiseSafetyService.EXTRA_HAZARDS, call.getString("hazardsJson", "[]"));
        svc.putExtra(WalkWiseSafetyService.EXTRA_NIGHT_MODE, Boolean.TRUE.equals(call.getBoolean("nightMode", false)));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(svc);
        } else {
            ctx.startService(svc);
        }
        JSObject ret = new JSObject();
        ret.put("running", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void updateWatchlist(PluginCall call) {
        Context ctx = getContext();
        Intent svc = new Intent(ctx, WalkWiseSafetyService.class);
        svc.putExtra(WalkWiseSafetyService.EXTRA_CROSSINGS, call.getString("crossingsJson", "[]"));
        svc.putExtra(WalkWiseSafetyService.EXTRA_HAZARDS, call.getString("hazardsJson", "[]"));
        svc.putExtra(WalkWiseSafetyService.EXTRA_NIGHT_MODE, Boolean.TRUE.equals(call.getBoolean("nightMode", false)));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(svc);
        } else {
            ctx.startService(svc);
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
            if (cm != null && cm.getCameraIdList().length > 0) {
                cm.setTorchMode(cm.getCameraIdList()[0], enabled);
            }
            JSObject ret = new JSObject();
            ret.put("enabled", enabled);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("Torch unavailable: " + ex.getMessage());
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
