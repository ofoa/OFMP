package org.ofmp.editor;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapRegionDecoder;
import android.graphics.Rect;
import android.media.ExifInterface;
import android.net.Uri;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.json.JSONObject;

final class RasterImages {
    private static final int DETAIL_LIMIT = 2048;
    private final File cache;
    private final Map<String, Source> sources = new LinkedHashMap<>(8, 0.75f, true);

    private static final class Source {
        final File file;
        FileOutputStream upload;
        BitmapRegionDecoder decoder;

        Source(File file) throws IOException {
            this.file = file;
            upload = new FileOutputStream(file);
        }

        void close() {
            if (upload != null) try { upload.close(); } catch (IOException ignored) { }
            if (decoder != null) decoder.recycle();
            file.delete();
        }
    }

    RasterImages(File cache) {
        this.cache = cache;
        File[] abandoned = cache.listFiles((directory, name) -> name.startsWith("ofmp-raster-"));
        if (abandoned != null) for (File file : abandoned) file.delete();
    }

    synchronized String begin() throws IOException {
        String token = UUID.randomUUID().toString();
        Source source = new Source(File.createTempFile("ofmp-raster-", ".bin", cache));
        sources.put(token, source);
        while (sources.size() > 4) close(sources.keySet().iterator().next());
        return token;
    }

    private Source source(String token) throws IOException {
        Source source = sources.get(token);
        if (source == null) throw new IOException("影像源已关闭");
        return source;
    }

    synchronized void append(String token, String chunk) throws IOException {
        Source source = source(token);
        if (source.upload == null || chunk.length() > 512 * 1024) throw new IOException("Invalid picture chunk");
        source.upload.write(Base64.decode(chunk, Base64.DEFAULT));
    }

    synchronized JSONObject finish(String token, boolean jpeg) throws Exception {
        Source source = source(token);
        if (source.upload == null) throw new IOException("Picture upload is closed");
        source.upload.close();
        source.upload = null;
        // The WebView fallback handles EXIF rotation when the stored pixels
        // and displayed coordinate system have different orientations.
        if (jpeg) {
            int orientation = new ExifInterface(source.file.getPath()).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1);
            if (orientation > 1) throw new IOException("Rotated EXIF image");
        }
        source.decoder = BitmapRegionDecoder.newInstance(source.file.getPath(), false);
        if (source.decoder == null) throw new IOException("Invalid picture");
        return new JSONObject().put("width", source.decoder.getWidth()).put("height", source.decoder.getHeight());
    }

    synchronized byte[] read(String token, Uri uri) throws IOException {
        Source source = source(token);
        if (source.decoder == null) throw new IOException("Picture is still loading");
        int x = number(uri, "x"), y = number(uri, "y"), w = number(uri, "w"), h = number(uri, "h");
        int width = number(uri, "width"), height = number(uri, "height");
        if (x < 0 || y < 0 || w <= 0 || h <= 0 || width <= 0 || height <= 0 ||
                width > DETAIL_LIMIT || height > DETAIL_LIMIT ||
                w > source.decoder.getWidth() - x || h > source.decoder.getHeight() - y)
            throw new IOException("Invalid picture region");
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inPreferredConfig = Bitmap.Config.ARGB_8888;
        options.inSampleSize = Math.max(1, Integer.highestOneBit(Math.min(w / width, h / height)));
        Bitmap bitmap = source.decoder.decodeRegion(new Rect(x, y, x + w, y + h), options);
        if (bitmap == null) throw new IOException("Cannot decode picture region");
        Bitmap result = bitmap;
        try {
            if (bitmap.getWidth() != width || bitmap.getHeight() != height)
                result = Bitmap.createScaledBitmap(bitmap, width, height, true);
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            if (!result.compress(Bitmap.CompressFormat.PNG, 100, output)) throw new IOException("Cannot encode picture region");
            return output.toByteArray();
        } finally {
            if (result != bitmap) result.recycle();
            bitmap.recycle();
        }
    }

    private static int number(Uri uri, String key) {
        return Integer.parseInt(uri.getQueryParameter(key));
    }

    synchronized void close(String token) {
        Source source = sources.remove(token);
        if (source != null) source.close();
    }

    synchronized void clear() {
        for (Source source : sources.values()) source.close();
        sources.clear();
    }
}
