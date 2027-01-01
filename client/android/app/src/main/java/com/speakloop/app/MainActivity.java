package com.speakloop.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.OpenableColumns;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.WebView;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;
import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Random;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "SpeakLoop";
    private static final String BACKEND_ASSETS = "speakloop_backend";
    private static final int BACKEND_PORT = 8765;
    private static final int STARTUP_PERMISSIONS_REQUEST_CODE = 1001;
    private static final int ALBUM_PERMISSION_REQUEST_CODE = 1002;
    private static final int VIDEO_PICK_REQUEST_CODE = 1003;
    private volatile String backendState = "starting";
    private volatile boolean videoPickPending = false;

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
            bridge.getWebView().addJavascriptInterface(new VideoLibraryBridge(), "SpeakLoopVideo");
        }
    }

    // Local example videos: the system picker returns a temporary content://
    // URI, so we copy the chosen video into the app's own files directory right
    // away (no size limit, no second copy in IndexedDB) and hand the absolute
    // path back to the page. The page then plays it through Capacitor's
    // /_capacitor_file_/ route. Removing a saved entry deletes the copy.
    private class VideoLibraryBridge {
        @JavascriptInterface
        public void pick() {
            runOnUiThread(() -> startVideoPick());
        }

        @JavascriptInterface
        public boolean remove(String path) {
            if (path == null || path.isEmpty()) {
                return false;
            }
            try {
                File root = videoLibraryDir();
                File target = new File(path).getCanonicalFile();
                String rootPath = root.getCanonicalPath();
                if (!target.getPath().startsWith(rootPath + File.separator)) {
                    return false;
                }
                return target.delete();
            } catch (Exception e) {
                return false;
            }
        }
    }

    private File videoLibraryDir() {
        File base = getExternalFilesDir(Environment.DIRECTORY_MOVIES);
        if (base == null) {
            base = getFilesDir();
        }
        File dir = new File(base, "library");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private void startVideoPick() {
        if (videoPickPending) {
            return;
        }
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.setType("video/*");
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            videoPickPending = true;
            startActivityForResult(Intent.createChooser(intent, "选择视频"), VIDEO_PICK_REQUEST_CODE);
        } catch (ActivityNotFoundException e) {
            videoPickPending = false;
            notifyVideoPick(false, "no_picker");
        } catch (Exception e) {
            videoPickPending = false;
            notifyVideoPick(false, "pick_failed");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == VIDEO_PICK_REQUEST_CODE) {
            videoPickPending = false;
            handleVideoPickResult(resultCode, data);
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private void handleVideoPickResult(int resultCode, Intent data) {
        Uri source = null;
        if (resultCode == Activity.RESULT_OK && data != null) {
            source = data.getData();
            if (source == null && data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                source = data.getClipData().getItemAt(0).getUri();
            }
        }
        if (source == null) {
            JSONObject payload = new JSONObject();
            try {
                payload.put("ok", false);
                payload.put("cancelled", true);
            } catch (Exception ignored) {
                // JSONObject.put only throws on non-string keys, which cannot happen here.
            }
            notifyVideoPickJson(payload.toString());
            return;
        }
        final Uri uri = source;
        Thread worker = new Thread(() -> copyPickedVideo(uri), "speakloop-video-copy");
        worker.setDaemon(true);
        worker.start();
    }

    private void copyPickedVideo(Uri uri) {
        File target = null;
        try {
            String mime = getContentResolver().getType(uri);
            String displayName = queryDisplayName(uri);
            String ext = mime != null ? MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) : null;
            if (ext == null || ext.isEmpty()) {
                ext = "mp4";
            }
            File dir = videoLibraryDir();
            if (!dir.exists() && !dir.mkdirs()) {
                notifyVideoPick(false, "storage");
                return;
            }
            long stamp = System.currentTimeMillis();
            int salt = 1000 + new Random().nextInt(9000);
            target = new File(dir, "lib-" + stamp + "-" + salt + "." + ext);
            InputStream opened = getContentResolver().openInputStream(uri);
            if (opened == null) {
                notifyVideoPick(false, "read_failed");
                return;
            }
            long total = 0;
            try (InputStream input = opened; OutputStream out = new FileOutputStream(target)) {
                byte[] buffer = new byte[128 * 1024];
                int read;
                while ((read = input.read(buffer)) > 0) {
                    out.write(buffer, 0, read);
                    total += read;
                }
            }
            if (total <= 0) {
                target.delete();
                notifyVideoPick(false, "read_failed");
                return;
            }
            JSONObject payload = new JSONObject();
            payload.put("ok", true);
            payload.put("path", target.getAbsolutePath());
            payload.put("name", displayName != null && !displayName.isEmpty() ? displayName : target.getName());
            payload.put("size", total);
            payload.put("mime", mime != null ? mime : "video/mp4");
            notifyVideoPickJson(payload.toString());
        } catch (Throwable e) {
            if (target != null) {
                target.delete();
            }
            Log.e(TAG, "Failed to import picked video", e);
            notifyVideoPick(false, "read_failed");
        }
    }

    private String queryDisplayName(Uri uri) {
        Cursor cursor = null;
        try {
            cursor = getContentResolver().query(
                    uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) {
                    return cursor.getString(index);
                }
            }
        } catch (Exception ignored) {
            // Display name is optional; the generated file name is used instead.
        } finally {
            if (cursor != null) {
                cursor.close();
            }
        }
        return null;
    }

    private void notifyVideoPick(boolean ok, String error) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("ok", ok);
            if (error != null) {
                payload.put("error", error);
            }
            notifyVideoPickJson(payload.toString());
        } catch (Exception ignored) {
            // Never crash the UI thread while reporting a picker failure.
        }
    }

    private void notifyVideoPickJson(String json) {
        if (bridge == null) {
            return;
        }
        final WebView webView = bridge.getWebView();
        if (webView == null) {
            return;
        }
        final String script =
                "window.__speakloopVideoPicked && window.__speakloopVideoPicked((" + json + "));";
        runOnUiThread(() -> {
            try {
                webView.evaluateJavascript(script, null);
            } catch (Exception ignored) {
                // WebView may already be destroyed when the copy finishes.
            }
        });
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
