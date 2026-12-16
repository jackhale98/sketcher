package io.github.jackhale98.sketcher;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Environment;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/**
 * Project files for the web app (apps/web/src/lib/native-files.ts). A WebView ignores downloads
 * and the Supernote has no system file browser, so the web app saves into, lists and reads from
 * the device's own folders through these calls. Exports go to EXPORT/Sketcher, which Supernote
 * Cloud syncs; files sent to the Supernote arrive in Document or INBOX, so those are listed too.
 * Shared storage needs the storage permission (asked the first time) and the app targets API 29
 * with legacy storage, the way a sideloaded app can write to folders like EXPORT.
 */
final class DeviceFiles {
    /** Where exports go, under the device's storage root. */
    static final String SAVE_DIR = "EXPORT/Sketcher";
    /** Where project files are looked for, in this order. */
    private static final String[] LOOK_IN = {SAVE_DIR, "Document/Sketcher", "Document", "INBOX", "EXPORT", "Download"};
    private static final long MAX_READ = 64L * 1024 * 1024;
    private static final int MAX_LISTED = 200;

    private final Activity activity;

    DeviceFiles(Activity activity) {
        this.activity = activity;
    }

    private static File root() {
        return Environment.getExternalStorageDirectory();
    }

    /** True when the app may use shared storage; otherwise asks (once on screen) and says false. */
    private boolean allowed() {
        if (activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED)
            return true;
        activity.runOnUiThread(new Runnable() {
            public void run() {
                activity.requestPermissions(new String[] {
                        Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE}, 2);
            }
        });
        return false;
    }

    private static String fail(String error, String message) {
        try {
            return new JSONObject().put("ok", false).put("error", error).put("message", message).toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"message\":\"Something went wrong.\"}";
        }
    }

    private static final String ASK =
            "Sketcher needs access to the Supernote's storage for this. Allow it in the window that opened, then try again.";

    /** A name the web app chose, kept to letters, digits, spaces and . _ - (no folders). */
    private static String safeName(String name) {
        String n = name == null ? "" : name.replaceAll("[^\\p{L}\\p{N} ._-]", " ").trim();
        if (n.isEmpty() || n.startsWith(".")) n = "Sketch" + n;
        return n.length() > 120 ? n.substring(n.length() - 120) : n;
    }

    String save(String name, String base64) {
        if (!allowed()) return fail("permission", ASK);
        try {
            File dir = new File(root(), SAVE_DIR);
            if (!dir.isDirectory() && !dir.mkdirs()) return fail("io", "Could not make the folder " + SAVE_DIR + ".");
            File out = new File(dir, safeName(name));
            File tmp = new File(dir, out.getName() + ".part");
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            try (FileOutputStream f = new FileOutputStream(tmp)) {
                f.write(bytes);
                f.getFD().sync();
            }
            if (out.exists() && !out.delete()) {
                tmp.delete();
                return fail("io", "Could not replace " + out.getName() + " in " + SAVE_DIR + ".");
            }
            if (!tmp.renameTo(out)) return fail("io", "Could not save " + out.getName() + " in " + SAVE_DIR + ".");
            return new JSONObject().put("ok", true).put("path", SAVE_DIR).toString();
        } catch (Exception e) {
            return fail("io", "Could not save the file: " + e.getMessage());
        }
    }

    String list() {
        if (!allowed()) return fail("permission", ASK);
        try {
            List<File> found = new ArrayList<>();
            List<String> folders = new ArrayList<>();
            List<String> seen = new ArrayList<>();
            for (String d : LOOK_IN) {
                File[] fs = new File(root(), d).listFiles();
                if (fs == null) continue;
                for (File f : fs) {
                    String n = f.getName().toLowerCase();
                    if (!f.isFile() || !n.endsWith(".json") || n.startsWith(".")) continue;
                    String key = f.getCanonicalPath();
                    if (seen.contains(key)) continue;
                    seen.add(key);
                    found.add(f);
                    folders.add(d);
                }
            }
            List<Integer> order = new ArrayList<>();
            for (int i = 0; i < found.size(); i++) order.add(i);
            final List<File> all = found;
            Collections.sort(order, new Comparator<Integer>() {
                public int compare(Integer a, Integer b) {
                    return Long.compare(all.get(b).lastModified(), all.get(a).lastModified());
                }
            });
            JSONArray files = new JSONArray();
            for (int k = 0; k < order.size() && k < MAX_LISTED; k++) {
                int i = order.get(k);
                File f = found.get(i);
                files.put(new JSONObject()
                        .put("path", f.getAbsolutePath())
                        .put("name", f.getName())
                        .put("folder", folders.get(i))
                        .put("size", f.length())
                        .put("modified", f.lastModified()));
            }
            return new JSONObject().put("ok", true).put("files", files).toString();
        } catch (Exception e) {
            return fail("io", "Could not list the project files: " + e.getMessage());
        }
    }

    String read(String path) {
        if (!allowed()) return fail("permission", ASK);
        try {
            File f = new File(path).getCanonicalFile();
            // Only files from the listed folders.
            boolean inside = false;
            for (String d : LOOK_IN) {
                File dir = new File(root(), d).getCanonicalFile();
                if (dir.equals(f.getParentFile())) inside = true;
            }
            if (!inside || !f.isFile()) return fail("io", "That file is not in a folder Sketcher reads.");
            if (f.length() > MAX_READ) return fail("io", f.getName() + " is too large to open.");
            ByteArrayOutputStream out = new ByteArrayOutputStream((int) f.length());
            try (FileInputStream in = new FileInputStream(f)) {
                byte[] b = new byte[65536];
                int n;
                while ((n = in.read(b)) > 0) out.write(b, 0, n);
            }
            return new JSONObject().put("ok", true).put("text", out.toString("UTF-8")).toString();
        } catch (Exception e) {
            return fail("io", "Could not read the file: " + e.getMessage());
        }
    }
}
