package dev.kerfcss.jetbrains;

import com.intellij.openapi.vfs.VirtualFile;
import org.jetbrains.annotations.Nullable;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Set;

/** Which files Kerf checks, and the kerf.config.js they belong to. */
final class KerfFiles {
  private KerfFiles() {}

  static final Set<String> CONFIG_NAMES = Set.of("kerf.config.js", "kerf.config.mjs");

  /**
   * The same files the VS Code extension sends: pages and templates, components
   * with s= in JSX, and CSS. Blade's .blade.php ends in .php.
   */
  private static final Set<String> EXTENSIONS = Set.of(
      "html", "htm", "php", "phtml", "edge", "twig", "njk", "nunjucks", "jinja", "jinja2", "liquid", "erb", "ejs",
      "hbs", "handlebars", "mustache", "vue", "svelte", "astro", "jsx", "tsx", "js", "mjs", "css");

  static boolean isChecked(VirtualFile file) {
    if (!file.isInLocalFileSystem() || file.isDirectory()) return false;
    String ext = file.getExtension();
    return ext != null && EXTENSIONS.contains(ext.toLowerCase(Locale.ROOT)) && configDir(file) != null;
  }

  /** The folder with the nearest kerf.config.js or .mjs above a file, as the server finds it. */
  static @Nullable Path configDir(VirtualFile file) {
    for (VirtualFile d = file.getParent(); d != null; d = d.getParent()) {
      for (String name : CONFIG_NAMES) {
        if (d.findChild(name) != null) return Path.of(d.getPath());
      }
    }
    return null;
  }

  static boolean isConfig(String name) {
    return CONFIG_NAMES.contains(name);
  }

  /** A file whose change on disk can change what the open pages report: the config, partials, CSS. */
  static boolean isWatched(String name) {
    String lower = name.toLowerCase(Locale.ROOT);
    return isConfig(name) || lower.endsWith(".html") || lower.endsWith(".css");
  }

  static boolean exists(Path p) {
    return Files.isRegularFile(p);
  }
}
