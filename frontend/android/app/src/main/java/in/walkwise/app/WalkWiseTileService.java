package in.walkwise.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import androidx.core.content.ContextCompat;

/**
 * 1-tap Quick Settings Tile to toggle route-free Ambient Guard from any app.
 */
public class WalkWiseTileService extends TileService {

    @Override
    public void onStartListening() {
        super.onStartListening();
        syncTileState();
    }

    @Override
    public void onClick() {
        super.onClick();
        if (WalkWiseSafetyService.isRunning) {
            stopService(new Intent(this, WalkWiseSafetyService.class));
            syncTileState(false);
            return;
        }

        boolean hasLoc = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED;

        if (!hasLoc) {
            Intent openApp = new Intent(this, MainActivity.class);
            openApp.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startActivityAndCollapse(
                    android.app.PendingIntent.getActivity(
                        this,
                        0,
                        openApp,
                        android.app.PendingIntent.FLAG_IMMUTABLE
                    )
                );
            } else {
                startActivityAndCollapse(openApp);
            }
            return;
        }

        Intent svc = new Intent(this, WalkWiseSafetyService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ContextCompat.startForegroundService(this, svc);
        } else {
            startService(svc);
        }
        syncTileState(true);
    }

    private void syncTileState() {
        syncTileState(WalkWiseSafetyService.isRunning);
    }

    private void syncTileState(boolean active) {
        Tile tile = getQsTile();
        if (tile == null) return;
        tile.setState(active ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        tile.setLabel("WalkWise Guard");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.setSubtitle(active ? "Ambient ON" : "Tap to arm");
        }
        tile.updateTile();
    }
}
