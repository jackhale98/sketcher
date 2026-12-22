package io.github.jackhale98.sketcher;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Environment;
import android.provider.Settings;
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
    private static final int ASK_STORAGE = 2;

    private final Activity activity;

    DeviceFiles(Activity activity) {
        this.activity = activity;
    }

    private static File root() {
        return Environment.getExternalStorageDirectory();
    }

    /** Small notes kept between runs: refused for good, and whose each exported file is. */
    private SharedPreferences notes() {
        return activity.getSharedPreferences("files", Activity.MODE_PRIVATE);
    }

    private boolean granted() {
        return activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * Null when the app may use shared storage. Otherwise asks for it, or, when Android no longer
     * lets the app ask, opens the app's settings page; the answer says what to do there.
     */
    private String notAllowed() {
        if (granted()) return null;
        final boolean refused = notes().getBoolean("refused", false);
        activity.runOnUiThread(new Runnable() {
            public void run() {
                if (!refused) {
                    activity.requestPermissions(new String[] {
                            Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE}, ASK_STORAGE);
                    return;
                }
                try {
                    activity.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package", activity.getPackageName(), null)));
                } catch (RuntimeException e) {
                    // no such page on this device: the message says where to look
                }
            }
        });
        return fail("permission", refused ? REFUSED : ASK);
    }

    /** The answer to the storage question: remembered when Android will not ask again. */
    void answered(int request, int[] results) {
        if (request != ASK_STORAGE || results.length == 0) return;
        boolean refused = !granted()
                && !activity.shouldShowRequestPermissionRationale(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        notes().edit().putBoolean("refused", refused).apply();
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
    private static final String REFUSED =
            "Storage access is turned off for Sketcher. Turn it on in the Supernote's app settings for Sketcher (Permissions, Storage), then try again.";

    /** Whose file it is and as it was left: a file changed since is no longer that export. */
    private static String mark(String owner, File f) {
        return owner + " " + f.lastModified() + " " + f.length();
    }

    /**
     * Saves an export. Only the same owner's (sketch's) own earlier file is replaced; any other
     * file of that name stays, and this one gets a number.
     */
    String save(String name, String base64, final String owner) {
        String no = notAllowed();
        if (no != null) return no;
        try {
            final File dir = new File(root(), SAVE_DIR);
            if (!dir.isDirectory() && !dir.mkdirs()) return fail("io", "Could not make the folder " + SAVE_DIR + ".");
            final SharedPreferences notes = notes();
            File out = new File(dir, FileNames.pick(FileNames.safe(name), new FileNames.Free() {
                public boolean mayUse(String n) {
                    File f = new File(dir, n);
                    return !f.exists() || mark(owner, f).equals(notes.getString("export " + n, null));
                }
            }));
            File tmp = new File(dir, out.getName() + ".part");
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            try (FileOutputStream f = new FileOutputStream(tmp)) {
                f.write(bytes);
                f.getFD().sync();
            }
            // Replaces an earlier file in one step: there is always a whole one.
            if (!tmp.renameTo(out)) {
                tmp.delete();
                return fail("io", "Could not save " + out.getName() + " in " + SAVE_DIR + ".");
            }
            notes.edit().putString("export " + out.getName(), mark(owner, out)).apply();
            return new JSONObject().put("ok", true).put("path", SAVE_DIR).put("name", out.getName()).toString();
        } catch (Exception e) {
            return fail("io", "Could not save the file: " + e.getMessage());
        }
    }

    String list() {
        String no = notAllowed();
        if (no != null) return no;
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
        String no = notAllowed();
        if (no != null) return no;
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
