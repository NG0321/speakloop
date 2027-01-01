package com.speakloop.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;
import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "SpeakLoop";
    private static final String BACKEND_ASSETS = "speakloop_backend";
    private static final int BACKEND_PORT = 8765;
    private static final int STARTUP_PERMISSIONS_REQUEST_CODE = 1001;
    private static final int ALBUM_PERMISSION_REQUEST_CODE = 1002;
    private volatile String backendState = "starting";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        registerAlbumBridge();
        startOfflineBackend();
        requestStartupPermissions();
    }

    // Copy the bundled Python backend into private app storage and start a
    // loopback FastAPI service. All diagnosis runs on-device with no network.
    // Startup errors are kept in backendState so the WebView can show the real
    // cause instead of a generic "Failed to fetch".
    private void startOfflineBackend() {
        backendState = "starting";
        try {
            if (!Python.isStarted()) {
                Python.start(new AndroidPlatform(getApplicationContext()));
            }
            Python python = Python.getInstance();
            Thread worker = new Thread(() -> {
                try {
                    File root = new File(getFilesDir(), BACKEND_ASSETS);
                    copyAssetTree(BACKEND_ASSETS, root);
                    python.getModule("server").callAttr(
                            "start", root.getAbsolutePath(), BACKEND_PORT);
                } catch (Throwable e) {
                    backendState = "error: " + describeThrowable(e);
                    Log.e(TAG, "Offline backend failed to start", e);
                }
            }, "speakloop-backend");
            worker.setDaemon(true);
            worker.start();
        } catch (Throwable e) {
            backendState = "error: " + describeThrowable(e);
            Log.e(TAG, "Python runtime failed to initialize", e);
        }
    }

    private static String describeThrowable(Throwable error) {
        StringBuilder description = new StringBuilder();
        Throwable current = error;
        while (current != null && description.length() < 400) {
            if (description.length() > 0) description.append(" | ");
            description.append(current.getClass().getSimpleName())
                    .append(": ").append(current.getMessage());
            current = current.getCause();
        }
        return description.toString();
    }

    private void copyAssetTree(String assetPath, File targetDir) throws Exception {
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            throw new Exception("Cannot create " + targetDir);
        }
        String[] children = getAssets().list(assetPath);
        if (children == null) {
            return;
        }
        for (String child : children) {
            String childAsset = assetPath + "/" + child;
            File childFile = new File(targetDir, child);
            String[] nested = getAssets().list(childAsset);
            if (nested != null && nested.length > 0) {
                copyAssetTree(childAsset, childFile);
            } else {
                try (InputStream in = getAssets().open(childAsset);
                     OutputStream out = new FileOutputStream(childFile)) {
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = in.read(buffer)) > 0) {
                        out.write(buffer, 0, read);
                    }
                }
            }
        }
    }

    // Exposes a tiny permission helper to the avatar picker: the web UI asks
    // the user first, then calls requestPermission()/hasPermission() before
    // opening the system gallery chooser. No image data crosses this bridge.
    private void registerAlbumBridge() {
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().addJavascriptInterface(new AlbumPermissionBridge(), "SpeakLoopAlbum");
            bridge.getWebView().addJavascriptInterface(new BackendStatusBridge(), "SpeakLoopBackend");
        }
    }

    // Lets the WebView surface real Python startup errors and ask for a restart
    // without leaving the app or reading Android logs.
    private class BackendStatusBridge {
        @JavascriptInterface
        public String status() {
            return backendState;
        }

        @JavascriptInterface
        public void restart() {
            runOnUiThread(MainActivity.this::startOfflineBackend);
        }
    }

    private String albumPermission() {
        return Build.VERSION.SDK_INT >= 33
                ? Manifest.permission.READ_MEDIA_IMAGES
                : Manifest.permission.READ_EXTERNAL_STORAGE;
    }

    private boolean hasAlbumPermission() {
        return ContextCompat.checkSelfPermission(this, albumPermission())
                == PackageManager.PERMISSION_GRANTED;
    }

    private class AlbumPermissionBridge {
        @JavascriptInterface
        public boolean hasPermission() {
            return hasAlbumPermission();
        }

        @JavascriptInterface
        public void requestPermission() {
            runOnUiThread(() -> {
                if (!hasAlbumPermission()) {
                    ActivityCompat.requestPermissions(
                            MainActivity.this,
                            new String[]{albumPermission()},
                            ALBUM_PERMISSION_REQUEST_CODE);
                }
            });
        }
    }

    // The web app owns the whole back behaviour: it answers
    //   "back" -> walk one page back in its own navigation stack,
    //   "hint" -> we are on the 演讲测试 home page: the in-page toast
    //             "再按一次退出软件" is showing, keep the app open,
    //   "exit" -> a quick second press on the home page: finish the app.
    @Override
    public void onBackPressed() {
        if (bridge != null) {
            WebView webView = bridge.getWebView();
            if (webView != null) {
                webView.evaluateJavascript(
                        "(window.__speakloopBackPressed && window.__speakloopBackPressed()) || 'exit'",
                        value -> {
                            if (value == null || value.isEmpty() || value.contains("exit")) {
                                finish();
                            } else if (value.contains("back")) {
                                webView.goBack();
                            }
                        });
                return;
            }
        }
        finish();
    }

    // Ask for microphone and camera once at launch. Both are optional for the
    // app to open: the microphone is needed for recording, the camera only for
    // the optional visual analysis. If the user declines the camera here,
    // WebView's getUserMedia() asks again the moment they turn the camera
    // feature on (Capacitor's BridgeWebChromeClient requests CAMERA at runtime).
    private void requestStartupPermissions() {
        boolean needsAudio = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED;
        boolean needsCamera = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED;
        if (!needsAudio && !needsCamera) {
            return;
        }
        if (needsAudio && needsCamera) {
            ActivityCompat.requestPermissions(
                    this,
                    new String[]{Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA},
                    STARTUP_PERMISSIONS_REQUEST_CODE);
        } else if (needsAudio) {
            ActivityCompat.requestPermissions(
                    this,
                    new String[]{Manifest.permission.RECORD_AUDIO},
                    STARTUP_PERMISSIONS_REQUEST_CODE);
        } else {
            ActivityCompat.requestPermissions(
                    this,
                    new String[]{Manifest.permission.CAMERA},
                    STARTUP_PERMISSIONS_REQUEST_CODE);
        }
    }
}
