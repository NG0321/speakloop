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

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        registerAlbumBridge();
        startOfflineBackend();
        requestStartupPermissions();
    }

    // Copy the bundled Python backend into private app storage and start a
    // loopback FastAPI service. All diagnosis runs on-device with no network.
    private void startOfflineBackend() {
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
                } catch (Exception e) {
                    Log.e(TAG, "Offline backend failed to start", e);
                }
            }, "speakloop-backend");
            worker.setDaemon(true);
            worker.start();
        } catch (Exception e) {
            Log.e(TAG, "Python runtime failed to initialize", e);
        }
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

    // Hardware back first walks the in-app navigation stack (the React app
    // pushes a browser history entry for every page). Only when there is no
    // in-app history left does it fall back to the default exit behaviour.
    @Override
    public void onBackPressed() {
        if (bridge != null) {
            WebView webView = bridge.getWebView();
            if (webView != null && webView.canGoBack()) {
                webView.goBack();
                return;
            }
        }
        super.onBackPressed();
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
