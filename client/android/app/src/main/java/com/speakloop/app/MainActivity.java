package com.speakloop.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int STARTUP_PERMISSIONS_REQUEST_CODE = 1001;
    private static final int ALBUM_PERMISSION_REQUEST_CODE = 1002;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        registerAlbumBridge();
        requestStartupPermissions();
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
