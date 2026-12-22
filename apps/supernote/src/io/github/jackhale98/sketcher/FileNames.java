package io.github.jackhale98.sketcher;

/** Names for exported files (plain Java, tested in test/…/WrapperTest.java). */
final class FileNames {
    private static final String PROJECT = ".mechsketch.json";

    interface Free {
        /** Whether this export may use the name: no such file, or its own earlier one. */
        boolean mayUse(String name);
    }

    private FileNames() {}

    /** A name the web app chose, kept to letters, digits, spaces and . _ - (no folders). */
    static String safe(String name) {
        String n = name == null ? "" : name.replaceAll("[^\\p{L}\\p{N} ._-]", " ").trim();
        if (n.isEmpty() || n.startsWith(".")) n = "Sketch" + n;
        return n.length() > 120 ? n.substring(n.length() - 120) : n;
    }

    /** The name itself, or the first of "name (2).ext", "name (3).ext"… this export may use. */
    static String pick(String name, Free free) {
        if (free.mayUse(name)) return name;
        int dot = name.endsWith(PROJECT) ? name.length() - PROJECT.length() : name.lastIndexOf('.');
        if (dot < 0) dot = name.length();
        for (int n = 2; ; n++) {
            String next = name.substring(0, dot) + " (" + n + ")" + name.substring(dot);
            if (free.mayUse(next)) return next;
        }
    }
}
