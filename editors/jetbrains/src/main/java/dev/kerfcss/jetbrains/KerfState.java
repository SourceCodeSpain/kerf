package dev.kerfcss.jetbrains;

import com.intellij.openapi.components.Service;
import com.intellij.openapi.project.Project;
import org.jetbrains.annotations.NotNull;

import java.nio.file.Path;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/** What was found for each config folder, so opening files doesn't run `kerf --version` again. */
@Service(Service.Level.PROJECT)
final class KerfState {
  private final ConcurrentHashMap<Path, Object> found = new ConcurrentHashMap<>();
  private final AtomicBoolean noticed = new AtomicBoolean();

  static KerfState getInstance(@NotNull Project project) {
    return project.getService(KerfState.class);
  }

  Object kerfFor(Path configDir) {
    return found.computeIfAbsent(configDir, KerfInstall::find);
  }

  /** True once per project session, so a missing Kerf is mentioned once, not per file. */
  boolean firstNotice() {
    return noticed.compareAndSet(false, true);
  }

  /** After an install or a config change: look again. */
  void forget() {
    found.clear();
    noticed.set(false);
  }
}
