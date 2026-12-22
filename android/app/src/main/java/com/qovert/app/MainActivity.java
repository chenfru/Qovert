package com.qovert.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Android 16 draws edge to edge and routes the system back gesture through
 * OnBackPressedDispatcher. Camera permission is requested only when the page
 * asks to capture video for the room QR scanner.
 */
public class MainActivity extends BridgeActivity {
    private static final int CAMERA_REQUEST = 4108;
    private static final String MISSION_CHANNEL_ID = "qovert_mission_alerts_v2";
    private static final long[] STRONG_VIBRATION_TIMINGS = new long[] {0, 320, 120, 360, 120, 320};
    private static final int[] STRONG_VIBRATION_AMPLITUDES = new int[] {0, 255, 0, 255, 0, 255};

    private PermissionRequest pendingCamera;
    private volatile boolean isForeground = true;

    private final Object monitorLock = new Object();
    private ScheduledExecutorService monitorExecutor;
    private ScheduledFuture<?> monitorTask;
    private volatile String monitorUrl;
    private volatile String monitorAnonKey;
    private volatile String monitorAccessToken;
    private volatile String monitorRoomId;
    private volatile String monitorSelfId;
    private volatile String monitorLang = "he";
    private volatile int monitorLastSeq = 0;
    private final Set<String> notifiedMissionIds = Collections.synchronizedSet(new LinkedHashSet<>());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Before the window exists, drop the launch splash so it cannot stay
        // stretched in an action bar. The WebView then sits on the solid background.
        setTheme(R.style.AppTheme_NoActionBar);
        EdgeToEdge.enable(this);
        super.onCreate(savedInstanceState);
        ensureBuzzChannel();
        lockWebViewScale();
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new QovertVibrator(), "QovertVibrator");
            getBridge().getWebView().addJavascriptInterface(new QovertAlerts(), "QovertAlerts");
            getBridge().getWebView().setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
                @Override
                public void onPermissionRequest(PermissionRequest request) {
                    boolean video = false;
                    for (String resource : request.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) video = true;
                    }
                    if (!video) {
                        request.deny();
                        return;
                    }
                    if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
                        return;
                    }
                    pendingCamera = request;
                    ActivityCompat.requestPermissions(MainActivity.this, new String[] { Manifest.permission.CAMERA }, CAMERA_REQUEST);
                }
            });
        }
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() == null ? null : getBridge().getWebView();
                if (webView == null) {
                    finishAfterBack();
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){return window.__qovertHardwareBack ? window.__qovertHardwareBack() : 'exit';})()",
                    value -> {
                        if (value != null && value.contains("exit")) finishAfterBack();
                    }
                );
            }

            private void finishAfterBack() {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        isForeground = true;
        lockWebViewScale();
    }

    @Override
    public void onPause() {
        isForeground = false;
        super.onPause();
    }

    @Override
    public void onDestroy() {
        stopBackgroundMonitor();
        super.onDestroy();
    }

    /**
     * Android display-size and system-font settings multiply WebView text.
     * Keep CSS pixels in charge: text zoom stays at 100, and the wide viewport
     * matches viewport-fit=cover.
     */
    private void lockWebViewScale() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        WebView webView = getBridge().getWebView();
        webView.getSettings().setTextZoom(100);
        webView.getSettings().setUseWideViewPort(true);
        webView.getSettings().setLoadWithOverviewMode(true);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != CAMERA_REQUEST || pendingCamera == null) return;
        PermissionRequest request = pendingCamera;
        pendingCamera = null;
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (granted) request.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
        else request.deny();
    }

    /** Ensure a high-importance mission alert channel with strong vibration exists. */
    private void ensureBuzzChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        if (manager.getNotificationChannel(MISSION_CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            MISSION_CHANNEL_ID,
            "Mission Alerts",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Alerts when a player completes a mission");
        channel.enableVibration(true);
        channel.setVibrationPattern(STRONG_VIBRATION_TIMINGS);
        AudioAttributes soundAttrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), soundAttrs);
        manager.createNotificationChannel(channel);
    }

    private Vibrator resolveVibrator() {
        if (Build.VERSION.SDK_INT >= 31) {
            VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            return vm != null ? vm.getDefaultVibrator() : null;
        }
        return (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
    }

    @SuppressWarnings("deprecation")
    private void vibrateStrong() {
        Vibrator vibrator = resolveVibrator();
        if (vibrator == null || !vibrator.hasVibrator()) return;
        if (Build.VERSION.SDK_INT >= 26) {
            VibrationEffect effect = vibrator.hasAmplitudeControl()
                ? VibrationEffect.createWaveform(STRONG_VIBRATION_TIMINGS, STRONG_VIBRATION_AMPLITUDES, -1)
                : VibrationEffect.createWaveform(STRONG_VIBRATION_TIMINGS, -1);
            if (Build.VERSION.SDK_INT >= 33) {
                VibrationAttributes attrs = new VibrationAttributes.Builder()
                    .setUsage(VibrationAttributes.USAGE_NOTIFICATION)
                    .build();
                vibrator.vibrate(effect, attrs);
            } else {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
                vibrator.vibrate(effect, attrs);
            }
        } else {
            vibrator.vibrate(STRONG_VIBRATION_TIMINGS, -1);
        }
    }

    private void postBackgroundMissionNotification(String missionId) {
        ensureBuzzChannel();
        vibrateStrong();
        if (Build.VERSION.SDK_INT >= 33) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                return;
            }
        }
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        boolean en = "en".equalsIgnoreCase(monitorLang);
        String title = "Qovert";
        String body = en ? "Someone completed a mission!" : "מישהו ביצע משימה! חושדים במישהו?";

        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pendingIntent = PendingIntent.getActivity(this, 1001, intent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, MISSION_CHANNEL_ID)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_EVENT)
            .setDefaults(NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_LIGHTS)
            .setVibrate(STRONG_VIBRATION_TIMINGS)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent);

        int notifId = missionId != null ? (missionId.hashCode() & 0x7fffffff) : (int) (System.currentTimeMillis() % 1000000);
        manager.notify(notifId, builder.build());
    }

    private void pollRoomOnceInBackground() {
        if (isForeground) return;
        String baseUrl = monitorUrl;
        String anonKey = monitorAnonKey;
        String token = monitorAccessToken;
        String roomId = monitorRoomId;
        String selfId = monitorSelfId;
        if (baseUrl == null || anonKey == null || token == null || roomId == null || selfId == null) return;

        HttpURLConnection conn = null;
        try {
            String endpoint = baseUrl + "/rest/v1/rooms?id=eq." + roomId
                + "&select=status,last_completed_seq,last_completed_by,last_completed_mission_id";
            conn = (HttpURLConnection) new URL(endpoint).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(5000);
            conn.setRequestProperty("apikey", anonKey);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Accept", "application/json");
            if (conn.getResponseCode() != 200) return;

            StringBuilder sb = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) sb.append(line);
            }
            JSONArray arr = new JSONArray(sb.toString());
            if (arr.length() == 0) {
                stopBackgroundMonitor();
                return;
            }
            JSONObject row = arr.getJSONObject(0);
            String status = row.optString("status", "");
            if (!"playing".equals(status)) {
                stopBackgroundMonitor();
                return;
            }
            int seq = row.optInt("last_completed_seq", 0);
            String completedBy = row.isNull("last_completed_by") ? null : row.optString("last_completed_by", null);
            String missionId = row.isNull("last_completed_mission_id") ? null : row.optString("last_completed_mission_id", null);
            if (seq > monitorLastSeq) {
                monitorLastSeq = seq;
                if (completedBy != null && !completedBy.equals(selfId) && missionId != null && !missionId.isEmpty()) {
                    if (notifiedMissionIds.add(missionId)) {
                        postBackgroundMissionNotification(missionId);
                    }
                }
            }
        } catch (Exception ignored) {
            // Network may be momentarily unavailable while transitioning to background.
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void startBackgroundMonitor(
        String supabaseUrl,
        String anonKey,
        String accessToken,
        String roomId,
        String selfId,
        int lastSeq,
        String lang
    ) {
        synchronized (monitorLock) {
            boolean sameRoom = roomId != null && roomId.equals(monitorRoomId);
            monitorUrl = supabaseUrl;
            monitorAnonKey = anonKey;
            monitorAccessToken = accessToken;
            monitorRoomId = roomId;
            monitorSelfId = selfId;
            monitorLang = lang != null ? lang : "he";
            monitorLastSeq = sameRoom ? Math.max(monitorLastSeq, lastSeq) : lastSeq;
            if (!sameRoom) notifiedMissionIds.clear();

            if (monitorExecutor == null || monitorExecutor.isShutdown()) {
                monitorExecutor = Executors.newSingleThreadScheduledExecutor(r -> {
                    Thread t = new Thread(r, "qovert-bg-alert-monitor");
                    t.setDaemon(true);
                    return t;
                });
            }
            if (monitorTask == null || monitorTask.isCancelled()) {
                monitorTask = monitorExecutor.scheduleWithFixedDelay(
                    this::pollRoomOnceInBackground,
                    4,
                    4,
                    TimeUnit.SECONDS
                );
            }
        }
    }

    private void stopBackgroundMonitor() {
        synchronized (monitorLock) {
            if (monitorTask != null) {
                monitorTask.cancel(true);
                monitorTask = null;
            }
            if (monitorExecutor != null) {
                monitorExecutor.shutdownNow();
                monitorExecutor = null;
            }
            monitorRoomId = null;
            monitorAccessToken = null;
            notifiedMissionIds.clear();
        }
    }

    public class QovertVibrator {
        @JavascriptInterface
        public void pulse() {
            vibrateStrong();
        }
    }

    public class QovertAlerts {
        @JavascriptInterface
        public void startMonitor(
            String supabaseUrl,
            String anonKey,
            String accessToken,
            String roomId,
            String selfId,
            int lastSeq,
            String lang
        ) {
            startBackgroundMonitor(supabaseUrl, anonKey, accessToken, roomId, selfId, lastSeq, lang);
        }

        @JavascriptInterface
        public void updateMonitor(String accessToken, int lastSeq, String lang) {
            synchronized (monitorLock) {
                if (accessToken != null && !accessToken.isEmpty()) monitorAccessToken = accessToken;
                if (lastSeq > monitorLastSeq) monitorLastSeq = lastSeq;
                if (lang != null && !lang.isEmpty()) monitorLang = lang;
            }
        }

        @JavascriptInterface
        public void stopMonitor() {
            stopBackgroundMonitor();
        }

        @JavascriptInterface
        public String consumeNotifiedIds() {
            JSONArray arr = new JSONArray();
            synchronized (notifiedMissionIds) {
                for (String id : notifiedMissionIds) arr.put(id);
                notifiedMissionIds.clear();
            }
            return arr.toString();
        }
    }
}
