package dev.kerfcss.jetbrains;

import com.intellij.execution.configurations.GeneralCommandLine;
import com.intellij.execution.process.CapturingProcessHandler;
import com.intellij.execution.process.ProcessOutput;
import com.intellij.openapi.util.SystemInfo;
import com.intellij.util.EnvironmentUtil;
import org.jetbrains.annotations.Nullable;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The Kerf to run: the project's own @kerfcss/kerf, run with Node, so the
 * editor reports exactly what that project's build does. Without one (no Node
 * in the project), the standalone kerf binary on PATH or in ~/.kerf/bin.
 */
record KerfInstall(List<String> command, String version, String from) {
  /** `kerf lsp` arrived in this version. */
  static final int[] MIN_VERSION = {0, 5, 0};

  private static final Pattern VERSION = Pattern.compile("\"version\"\\s*:\\s*\"([^\"]+)\"");

  /** Why nothing could be started, for the notification. */
  record Problem(String message) {}

  static Object find(Path configDir) {
    KerfInstall found = fromProject(configDir);
    if (found == null) found = binary();
    if (found == null) {
      return new Problem("Install Kerf to see its checks as you type: npm i -D @kerfcss/kerf in this project, "
          + "or without Node, the standalone kerf from kerfcss.dev/docs/#install.");
    }
    if (!atLeast(found.version)) {
      return new Problem("This project has Kerf " + found.version + "; checks as you type need "
          + MIN_VERSION[0] + "." + MIN_VERSION[1] + "." + MIN_VERSION[2] + " or later (npm i -D @kerfcss/kerf@latest).");
    }
    return found;
  }

  /** The installed @kerfcss/kerf nearest above the config, and a Node to run it. */
  private static @Nullable KerfInstall fromProject(Path configDir) {
    for (Path d = configDir; d != null; d = d.getParent()) {
      Path pkg = d.resolve("node_modules").resolve("@kerfcss").resolve("kerf");
      Path cli = pkg.resolve("dist").resolve("cli").resolve("index.js");
      if (!Files.isRegularFile(cli)) continue;
      String node = findExecutable("node");
      if (node == null) return null; // The binary may still be there.
      String version = readVersion(pkg.resolve("package.json"));
      return new KerfInstall(List.of(node, cli.toString(), "lsp"), version == null ? "0.0.0" : version, cli.toString());
    }
    return null;
  }

  /** The standalone binary (install.sh, install.ps1, Homebrew, Scoop), or a global npm install. */
  private static @Nullable KerfInstall binary() {
    List<String> candidates = new ArrayList<>();
    String onPath = findExecutable("kerf");
    if (onPath != null) candidates.add(onPath);
    String home = System.getenv("KERF_INSTALL");
    Path dir = (home != null && !home.isEmpty() ? Path.of(home) : Path.of(System.getProperty("user.home"), ".kerf")).resolve("bin");
    candidates.add(dir.resolve(SystemInfo.isWindows ? "kerf.exe" : "kerf").toString());
    for (String binary : candidates) {
      if (!new File(binary).isFile()) continue;
      String version = run(binary, "--version");
      // Anything that answers with a version.
      if (version != null && version.matches("^\\d+\\.\\d+\\.\\d+.*")) {
        return new KerfInstall(List.of(binary, "lsp"), version, binary);
      }
    }
    return null;
  }

  /**
   * A program on PATH. The IDE's PATH, which on macOS and Linux it reads from
   * the login shell, so Node from nvm, fnm or Homebrew is found too.
   */
  private static @Nullable String findExecutable(String name) {
    String path = EnvironmentUtil.getValue("PATH");
    if (path == null) return null;
    List<String> names = new ArrayList<>();
    if (SystemInfo.isWindows) {
      String ext = System.getenv("PATHEXT");
      for (String e : (ext == null ? ".COM;.EXE;.BAT;.CMD" : ext).split(";")) {
        if (!e.isEmpty()) names.add(name + e.toLowerCase(java.util.Locale.ROOT));
      }
    } else {
      names.add(name);
    }
    for (String dir : path.split(File.pathSeparator)) {
      if (dir.isEmpty()) continue;
      for (String n : names) {
        File f = new File(dir, n);
        if (f.isFile() && f.canExecute()) return f.getAbsolutePath();
      }
    }
    return null;
  }

  private static @Nullable String readVersion(Path packageJson) {
    try {
      Matcher m = VERSION.matcher(Files.readString(packageJson));
      return m.find() ? m.group(1) : null;
    } catch (IOException e) {
      return null;
    }
  }

  private static @Nullable String run(String... command) {
    try {
      GeneralCommandLine cl = new GeneralCommandLine(command)
          .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE);
      ProcessOutput out = new CapturingProcessHandler(cl).runProcess(10_000);
      return out.getExitCode() == 0 && !out.isTimeout() ? out.getStdout().trim() : null;
    } catch (Exception e) {
      return null;
    }
  }

  static boolean atLeast(String version) {
    String[] parts = version.split("[.-]");
    for (int i = 0; i < MIN_VERSION.length; i++) {
      int v;
      try {
        v = i < parts.length ? Integer.parseInt(parts[i]) : 0;
      } catch (NumberFormatException e) {
        v = 0;
      }
      if (v != MIN_VERSION[i]) return v > MIN_VERSION[i];
    }
    return true;
  }
}
