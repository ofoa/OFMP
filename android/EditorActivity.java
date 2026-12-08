package org.ofmp.editor;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.database.Cursor;
import android.graphics.BitmapFactory;
import android.graphics.RenderEffect;
import android.graphics.Shader;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.AtomicFile;
import android.util.Base64;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceError;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.Gravity;
import android.view.inputmethod.InputMethodManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;
import java.io.File;
import java.io.ByteArrayInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import android.system.Os;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import org.json.JSONObject;

public final class EditorActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final int STARTUP_BACKGROUND = 0xff101e24;
    private static final int DOCUMENT = 1, IMPORT = 2, GALLERY_PERMISSION = 3;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private RasterImages rasterImages;
    private FrameLayout root;
    private FrameLayout startup;
    private LinearLayout startupStatus;
    private boolean startupFailureVisible;
    private WebView web;
    private WebMessagePort channel;
    private boolean recoveringRenderer;
    private Request pendingDocument;
    private Request pendingGallery;
    private ValueCallback<Uri[]> importCallback;
    private volatile OpenDocument proposedDocument;
    private volatile String recoveryToken;
    // Accessed only by the serial file executor.
    private String recoveryUpload;
    private FileOutputStream recoveryOutput;
    private static final class OpenDocument {
        final String token = java.util.UUID.randomUUID().toString();
        final Uri uri;
        final boolean writable;
        OpenDocument(Uri uri, boolean writable) { this.uri = uri; this.writable = writable; }
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        rasterImages = new RasterImages(getCacheDir());
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams attributes = getWindow().getAttributes();
            attributes.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_NEVER;
            getWindow().setAttributes(attributes);
        }
        root = new FrameLayout(this);
        root.setBackgroundColor(STARTUP_BACKGROUND);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars() |
                    WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            }
            return insets;
        });
        setContentView(root);
        createEditor();
        if (android.os.Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::onBackPressed);
    }

    private void createEditor() {
        web = new WebView(this);
        web.setBackgroundColor(STARTUP_BACKGROUND);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(true);
        web.getSettings().setSupportZoom(false);
        java.util.regex.Matcher engine = java.util.regex.Pattern.compile("\\bChrome/(\\d+)").matcher(
            web.getSettings().getUserAgentString());
        // Chromium 89 added top-level await for the native editor modules.
        final boolean legacy = engine.find() && Integer.parseInt(engine.group(1)) < 89;
        String editorUrl = ORIGIN + "/index.html?systemLocale=" +
            Uri.encode(java.util.Locale.getDefault().toLanguageTag());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !trusted(request.getUrl()) || !"/index.html".equals(request.getUrl().getPath());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!trusted(uri)) return denied();
                if ("GET".equals(request.getMethod()) && uri.getPath().startsWith("/reference-raster/")) {
                    try {
                        byte[] png = rasterImages.read(uri.getLastPathSegment(), uri);
                        return new WebResourceResponse("image/png", null, new ByteArrayInputStream(png));
                    } catch (Exception ignored) { return denied(); }
                }
                String draftToken = recoveryToken;
                if (draftToken != null && "GET".equals(request.getMethod()) &&
                    ("/project-recovery/" + draftToken).equals(uri.getPath())) {
                    try { return projectResponse(recovery().openRead()); }
                    catch (Exception ignored) { return denied(); }
                }
                OpenDocument document = proposedDocument;
                if (document != null && request.getMethod().equals("GET") &&
                    ("/project-document/" + document.token).equals(uri.getPath())) {
                    try {
                        InputStream stream = getContentResolver().openInputStream(document.uri);
                        if (stream != null) return projectResponse(stream);
                    } catch (Exception ignored) { }
                    return denied();
                }
                String asset = uri.getPath().substring(1);
                if (!asset.equals("index.html") && !asset.startsWith("src/") && !asset.startsWith("assets/")) return denied();
                for (String part : asset.split("/")) if (part.equals("..") || part.equals(".")) return denied();
                if (legacy && (asset.equals("index.html") || (!asset.startsWith("assets/android-legacy/") &&
                        (asset.endsWith(".js") || asset.endsWith(".mjs") || asset.endsWith(".css"))))) {
                    try {
                        return new WebResourceResponse(mime(asset), null, getAssets().open("assets/android-legacy/" + asset));
                    } catch (java.io.FileNotFoundException ignored) {
                        // Data-only script files and the compatibility loader are shared.
                    } catch (Exception ignored) { return denied(); }
                }
                try {
                    return new WebResourceResponse(mime(asset), null, getAssets().open(asset));
                } catch (Exception ignored) { return denied(); }
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (view != web || !url.equals(editorUrl) || channel != null) return;
                WebMessagePort[] ports = view.createWebMessageChannel();
                channel = ports[0];
                channel.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override public void onMessage(WebMessagePort port, WebMessage message) {
                        try { handle(new Request(port, new JSONObject(message.getData()))); }
                        catch (Exception ignored) { }
                    }
                });
                try {
                    view.postWebMessage(new WebMessage("ofmp-android-port", new WebMessagePort[]{ports[1]}), Uri.parse(ORIGIN));
                } catch (RuntimeException error) {
                    showStartupFailure(view, error.toString());
                }
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showStartupFailure(view, error.getDescription().toString());
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view != web) return true;
                if (!recoveringRenderer) {
                    recoveringRenderer = true;
                    restartEditor();
                } else {
                    if (startup == null) showStartup();
                    showStartupFailure(view, "WebView renderer exited");
                    disposeEditor();
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (importCallback != null) importCallback.onReceiveValue(null);
                importCallback = callback;
                try { startActivityForResult(params.createIntent(), IMPORT); }
                catch (Exception e) { importCallback = null; callback.onReceiveValue(null); }
                return true;
            }
        });
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        showStartup();
        web.loadUrl(editorUrl);
        WebView loading = web;
        root.postDelayed(() -> showStartupFailure(loading, "Startup timed out"), 25000);
    }

    private void disposeEditor() {
        proposedDocument = null;
        recoveryToken = null;
        io.execute(this::abortRecoveryUpload);
        io.execute(rasterImages::clear);
        if (channel != null) channel.close();
        channel = null;
        if (web != null) {
            root.removeView(web);
            web.destroy();
            web = null;
        }
    }

    private void restartEditor() {
        disposeEditor();
        createEditor();
    }

    private void showStartupFailure(WebView view, String reason) {
        if (view != web || startup == null || startupFailureVisible || isDestroyed()) return;
        startupFailureVisible = true;
        android.util.Log.e("OFMP", "Editor startup failed: " + reason);
        startupStatus.removeAllViews();
        TextView message = new TextView(this);
        android.content.pm.PackageInfo provider = Build.VERSION.SDK_INT >= 26 ? WebView.getCurrentWebViewPackage() : null;
        message.setText(getString(R.string.startup_failed) + (provider == null ? "" : "\nWebView " + provider.versionName));
        message.setGravity(Gravity.CENTER);
        message.setTextColor(0xffe9f8ee);
        startupStatus.addView(message);
        android.widget.Button retry = new android.widget.Button(this);
        retry.setText(R.string.startup_retry);
        retry.setOnClickListener(button -> {
            recoveringRenderer = false;
            restartEditor();
        });
        startupStatus.addView(retry);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void showStartup() {
        startupFailureVisible = false;
        if (startup != null) root.removeView(startup);
        startup = new FrameLayout(this);
        startup.setBackgroundColor(STARTUP_BACKGROUND);
        startup.setClickable(true);
        try (InputStream source = getAssets().open("assets/welcome/map-1.png")) {
            ImageView backdrop = new ImageView(this);
            backdrop.setImageBitmap(BitmapFactory.decodeStream(source));
            backdrop.setScaleType(ImageView.ScaleType.CENTER_CROP);
            if (android.os.Build.VERSION.SDK_INT >= 31) {
                backdrop.setRenderEffect(RenderEffect.createBlurEffect(dp(12), dp(12), Shader.TileMode.CLAMP));
            }
            backdrop.setAlpha(.27f);
            startup.addView(backdrop, new FrameLayout.LayoutParams(-1, -1));
            android.view.View tint = new android.view.View(this);
            tint.setBackground(new android.graphics.drawable.GradientDrawable(
                android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{0xae101e24, 0x40101e24, 0xea101e24}));
            startup.addView(tint, new FrameLayout.LayoutParams(-1, -1));
        } catch (java.io.IOException ignored) {
            // The solid background remains available if the map asset cannot be read.
        }
        LinearLayout brand = new LinearLayout(this);
        brand.setOrientation(LinearLayout.VERTICAL);
        brand.setGravity(Gravity.CENTER);
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.ofmp_icon);
        brand.addView(logo, new LinearLayout.LayoutParams(dp(96), dp(96)));
        TextView wordmark = new TextView(this);
        wordmark.setText("OFMP");
        wordmark.setTextSize(25);
        wordmark.setLetterSpacing(.16f);
        wordmark.setTextColor(0xffe9f8ee);
        LinearLayout.LayoutParams wordmarkParams = new LinearLayout.LayoutParams(-2, -2);
        wordmarkParams.topMargin = dp(9);
        brand.addView(wordmark, wordmarkParams);
        startup.addView(brand, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

        LinearLayout status = new LinearLayout(this);
        startupStatus = status;
        status.setOrientation(LinearLayout.VERTICAL);
        status.setGravity(Gravity.CENTER);
        TextView message = new TextView(this);
        message.setText(R.string.starting);
        message.setTextSize(13);
        message.setTextColor(0xffb5cfca);
        status.addView(message);
        ProgressBar progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setIndeterminate(true);
        progress.setIndeterminateTintList(ColorStateList.valueOf(0xff91dfbb));
        status.addView(progress, new LinearLayout.LayoutParams(dp(124), dp(12)));
        FrameLayout.LayoutParams statusParams = new FrameLayout.LayoutParams(-2, -2,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        statusParams.bottomMargin = dp(28);
        startup.addView(status, statusParams);
        root.addView(startup, new FrameLayout.LayoutParams(-1, -1));
    }

    private void handle(Request request) throws Exception {
        switch (request.method) {
            case "startupReady":
                if (request.port != channel) break;
                if (startup != null) root.removeView(startup);
                startup = null;
                request.reply(true, null);
                break;
            case "startupFailed":
                if (request.port == channel) showStartupFailure(web, request.args.optString("reason"));
                request.reply(true, null);
                break;
            case "open":
                pick(request, new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"));
                break;
            case "opened":
                OpenDocument document = proposedDocument;
                if (document != null && request.args.optString("token").equals(document.token)) {
                    String projectId = request.args.optString("projectId");
                    if (projectId.matches("[\\w-]{1,100}")) {
                        android.content.SharedPreferences.Editor files = getPreferences(MODE_PRIVATE).edit();
                        if (!document.writable) files.remove(projectId);
                        else files.putString(projectId, document.uri.toString());
                        files.apply();
                    }
                    proposedDocument = null;
                }
                request.reply(true, null);
                break;
            case "saveProject":
                String uri = getPreferences(MODE_PRIVATE).getString(request.args.optString("projectId"), null);
                if (uri != null && !request.args.optBoolean("saveAs")) writeDocument(request, Uri.parse(uri));
                else pickForWrite(request);
                break;
            case "export": pickForWrite(request); break;
            case "saveToGallery":
                if (Build.VERSION.SDK_INT < 29 &&
                    checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                    if (pendingGallery != null) { request.reply(null, "Gallery export is already waiting for permission"); break; }
                    pendingGallery = request;
                    requestPermissions(new String[]{android.Manifest.permission.WRITE_EXTERNAL_STORAGE}, GALLERY_PERMISSION);
                } else writeGallery(request);
                break;
            case "beginAutosave": submit(request, () -> {
                abortRecoveryUpload();
                recoveryOutput = new FileOutputStream(recoveryStagingFile());
                recoveryUpload = java.util.UUID.randomUUID().toString();
                return recoveryUpload;
            }); break;
            case "appendAutosave": submit(request, () -> {
                requireRecoveryUpload(request);
                try {
                    String chunk = request.args.getString("chunk");
                    if (chunk.length() > 512 * 1024) throw new IllegalArgumentException("Invalid recovery chunk");
                    recoveryOutput.write(chunk.getBytes(StandardCharsets.UTF_8));
                } catch (Exception error) { abortRecoveryUpload(); throw error; }
                return true;
            }); break;
            case "finishAutosave": submit(request, () -> {
                requireRecoveryUpload(request);
                try {
                    recoveryOutput.getFD().sync();
                    recoveryOutput.close();
                    Os.rename(recoveryStagingFile().getAbsolutePath(), recovery().getBaseFile().getAbsolutePath());
                } catch (Exception error) { abortRecoveryUpload(); throw error; }
                recoveryOutput = null;
                recoveryUpload = null;
                recoveryToken = null;
                return new JSONObject().put("savedToProject", false);
            }); break;
            case "abortAutosave": submit(request, () -> {
                if (request.args.optString("token").equals(recoveryUpload)) abortRecoveryUpload();
                return true;
            }); break;
            case "recover": submit(request, () -> {
                AtomicFile recovery = recovery();
                if (!recovery.getBaseFile().exists()) return null;
                recoveryToken = java.util.UUID.randomUUID().toString();
                return new JSONObject().put("token", recoveryToken).put("time", recovery.getBaseFile().lastModified());
            }); break;
            case "clearRecovery": submit(request, () -> {
                recoveryToken = null;
                abortRecoveryUpload();
                recovery().delete();
                return true;
            }); break;
            case "beginRaster": submit(request, () -> rasterImages.begin()); break;
            case "appendRaster": submit(request, () -> {
                rasterImages.append(request.args.getString("token"), request.args.getString("chunk"));
                return true;
            }); break;
            case "finishRaster": submit(request, () -> rasterImages.finish(request.args.getString("token"), request.args.optBoolean("jpeg"))); break;
            case "closeRaster": submit(request, () -> {
                rasterImages.close(request.args.getString("token"));
                return true;
            }); break;
            case "clipboardWrite":
                clipboard().setPrimaryClip(ClipData.newPlainText("OFMP", request.args.getString("text")));
                request.reply(true, null);
                break;
            case "clipboardRead":
                ClipData data = clipboard().getPrimaryClip();
                request.reply(data == null ? "" : data.getItemAt(0).coerceToText(this).toString(), null);
                break;
            case "hideKeyboard":
                InputMethodManager keyboard = getSystemService(InputMethodManager.class);
                if (keyboard != null) keyboard.hideSoftInputFromWindow(web.getWindowToken(), 0);
                request.reply(true, null);
                break;
            default: request.reply(null, "Unsupported Android operation");
        }
    }

    private void pickForWrite(Request request) {
        String name = request.args.optString("name", "OFMP.ofmp");
        pick(request, new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mime(name)).putExtra(Intent.EXTRA_TITLE, name));
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] result) {
        super.onRequestPermissionsResult(code, permissions, result);
        if (code != GALLERY_PERMISSION || pendingGallery == null) return;
        Request request = pendingGallery;
        pendingGallery = null;
        if (result.length > 0 && result[0] == PackageManager.PERMISSION_GRANTED) writeGallery(request);
        else request.reply(false, null);
    }

    private void writeGallery(Request request) {
        submit(request, () -> {
            String name = request.args.getString("name");
            String type = mime(name);
            String data = request.args.getString("data");
            String prefix = "data:" + type + ";base64,";
            if (!(type.equals("image/png") || type.equals("image/jpeg") || type.equals("image/webp")) ||
                name.contains("/") || name.contains("\\") || !data.startsWith(prefix))
                throw new IllegalArgumentException("Unsupported gallery image");
            boolean scoped = Build.VERSION.SDK_INT >= 29;
            Uri collection = scoped ? MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
            ContentValues item = new ContentValues();
            item.put(MediaStore.Images.Media.DISPLAY_NAME, name);
            item.put(MediaStore.Images.Media.MIME_TYPE, type);
            if (scoped) {
                item.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/OFMP");
                item.put(MediaStore.Images.Media.IS_PENDING, 1);
            }
            Uri uri = getContentResolver().insert(collection, item);
            if (uri == null) throw new IllegalStateException("Cannot create gallery image");
            try {
                try (OutputStream stream = getContentResolver().openOutputStream(uri)) {
                    if (stream == null) throw new IllegalStateException("Cannot open gallery image");
                    stream.write(Base64.decode(data.substring(prefix.length()), Base64.DEFAULT));
                }
                if (scoped) {
                    ContentValues published = new ContentValues();
                    published.put(MediaStore.Images.Media.IS_PENDING, 0);
                    if (getContentResolver().update(uri, published, null, null) != 1)
                        throw new IllegalStateException("Cannot publish gallery image");
                }
                return true;
            } catch (Exception failure) {
                getContentResolver().delete(uri, null, null);
                throw failure;
            }
        });
    }

    private void pick(Request request, Intent intent) {
        if (pendingDocument != null) { request.reply(null, "A file picker is already open"); return; }
        pendingDocument = request;
        try { startActivityForResult(intent, DOCUMENT); }
        catch (Exception e) { pendingDocument = null; request.reply(null, e.getMessage()); }
    }

    @Override protected void onActivityResult(int code, int status, Intent data) {
        super.onActivityResult(code, status, data);
        if (code == IMPORT && importCallback != null) {
            importCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(status, data));
            importCallback = null;
        }
        if (code != DOCUMENT || pendingDocument == null) return;
        Request request = pendingDocument;
        pendingDocument = null;
        Uri uri = status == RESULT_OK && data != null ? data.getData() : null;
        if (uri == null) { request.reply(null, null); return; }
        int grants = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        try { getContentResolver().takePersistableUriPermission(uri, grants); }
        catch (SecurityException ignored) { }
        if (request.method.equals("open")) submit(request, () -> {
            String name = displayName(uri);
            OpenDocument document = new OpenDocument(uri, (grants & Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0);
            proposedDocument = document;
            return new JSONObject().put("name", name).put("token", document.token);
        });
        else writeDocument(request, uri);
    }

    private void writeDocument(Request request, Uri uri) {
        submit(request, () -> {
            String value = request.args.getString("data");
            try (OutputStream stream = getContentResolver().openOutputStream(uri, "wt")) {
                if (stream == null) throw new IllegalStateException("Cannot write the selected document");
                int marker = value.startsWith("data:") ? value.indexOf(";base64,") : -1;
                stream.write(marker >= 0 ? Base64.decode(value.substring(marker + 8), Base64.DEFAULT) :
                    value.getBytes(StandardCharsets.UTF_8));
            }
            String id = request.args.optString("projectId");
            if (request.method.equals("saveProject") && !id.isEmpty())
                getPreferences(MODE_PRIVATE).edit().putString(id, uri.toString()).apply();
            return displayName(uri);
        });
    }

    private String displayName(Uri uri) {
        try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) return cursor.getString(0);
        }
        return "OFMP.ofmp";
    }

    private AtomicFile recovery() { return new AtomicFile(new File(getFilesDir(), "recovery.ofmp")); }
    private File recoveryStagingFile() { return new File(getFilesDir(), "recovery-upload.tmp"); }

    private void requireRecoveryUpload(Request request) throws Exception {
        if (recoveryOutput == null || !request.args.optString("token").equals(recoveryUpload))
            throw new IllegalStateException("Recovery write is no longer active");
    }

    private void abortRecoveryUpload() {
        if (recoveryOutput != null) {
            try { recoveryOutput.close(); } catch (Exception ignored) { }
        }
        recoveryStagingFile().delete();
        recoveryOutput = null;
        recoveryUpload = null;
    }
    private ClipboardManager clipboard() { return getSystemService(ClipboardManager.class); }

    @Override protected void onPause() {
        if (web != null) web.evaluateJavascript("typeof window.ofmpAndroidCheckpoint === 'function' && window.ofmpAndroidCheckpoint()", null);
        super.onPause();
    }
    @Override public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("typeof window.ofmpAndroidBack === 'function' && window.ofmpAndroidBack()", result -> {
            if (!"true".equals(result)) moveTaskToBack(true);
        });
    }

    private static boolean trusted(Uri uri) {
        return "https".equals(uri.getScheme()) && "appassets.androidplatform.net".equals(uri.getAuthority());
    }
    private static WebResourceResponse projectResponse(InputStream stream) {
        return new WebResourceResponse("application/json", "UTF-8", 200, "OK",
            java.util.Collections.singletonMap("Cache-Control", "no-store"), stream);
    }
    private static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not found", java.util.Collections.emptyMap(),
            new java.io.ByteArrayInputStream(new byte[0]));
    }
    private static String mime(String name) {
        String extension = name.substring(name.lastIndexOf('.') + 1).toLowerCase(java.util.Locale.ROOT);
        switch (extension) {
            case "mjs": case "js": return "text/javascript";
            case "html": return "text/html";
            case "css": return "text/css";
            case "wasm": return "application/wasm";
            case "style": case "json": return "application/json";
            case "ofmp": return "application/octet-stream";
            default:
                String mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
                return mime == null ? "application/octet-stream" : mime;
        }
    }

    private interface Task { Object run() throws Exception; }
    private void submit(Request request, Task task) {
        io.execute(() -> {
            try { Object value = task.run(); runOnUiThread(() -> request.reply(value, null)); }
            catch (Exception e) { runOnUiThread(() -> request.reply(null, e.getMessage() == null ? e.toString() : e.getMessage())); }
        });
    }
    private static final class Request {
        final WebMessagePort port;
        final int id;
        final String method;
        final JSONObject args;
        Request(WebMessagePort port, JSONObject message) throws Exception {
            this.port = port;
            id = message.getInt("id");
            method = message.getString("method");
            args = message.getJSONObject("args");
        }
        void reply(Object value, String error) {
            try {
                JSONObject result = new JSONObject().put("id", id).put("value", value == null ? JSONObject.NULL : value);
                if (error != null) result.put("error", error);
                port.postMessage(new WebMessage(result.toString()));
            } catch (Exception ignored) { }
        }
    }
}
