package dev.kerfcss.jetbrains;

import com.intellij.notification.NotificationGroupManager;
import com.intellij.notification.NotificationType;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.platform.lsp.api.LspServerSupportProvider;
import org.jetbrains.annotations.NotNull;

import java.nio.file.Path;

/** Starts `kerf lsp` when a file Kerf checks is opened in a project with a kerf.config.js. */
public final class KerfLspServerSupportProvider implements LspServerSupportProvider {
  @Override
  public void fileOpened(@NotNull Project project, @NotNull VirtualFile file, @NotNull LspServerStarter serverStarter) {
    if (!KerfFiles.isChecked(file)) return;
    Path configDir = KerfFiles.configDir(file);
    if (configDir == null) return;
    Object found = KerfState.getInstance(project).kerfFor(configDir);
    if (found instanceof KerfInstall kerf) {
      serverStarter.ensureServerStarted(new KerfLspServerDescriptor(project, kerf));
    } else if (found instanceof KerfInstall.Problem problem && KerfState.getInstance(project).firstNotice()) {
      NotificationGroupManager.getInstance().getNotificationGroup("Kerf")
          .createNotification("Kerf", problem.message(), NotificationType.INFORMATION)
          .notify(project);
    }
  }
}
