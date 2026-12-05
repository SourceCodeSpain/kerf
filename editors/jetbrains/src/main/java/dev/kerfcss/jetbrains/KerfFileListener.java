package dev.kerfcss.jetbrains;

import com.intellij.openapi.project.Project;
import com.intellij.openapi.vfs.newvfs.BulkFileListener;
import com.intellij.openapi.vfs.newvfs.events.VFileCreateEvent;
import com.intellij.openapi.vfs.newvfs.events.VFileDeleteEvent;
import com.intellij.openapi.vfs.newvfs.events.VFileEvent;
import com.intellij.platform.lsp.api.LspServer;
import com.intellij.platform.lsp.api.LspServerManager;
import kotlin.Unit;
import org.eclipse.lsp4j.DidChangeWatchedFilesParams;
import org.eclipse.lsp4j.FileChangeType;
import org.eclipse.lsp4j.FileEvent;
import org.jetbrains.annotations.NotNull;

import java.util.ArrayList;
import java.util.List;

/**
 * Tells the server when the config, a partial or a stylesheet changes on disk,
 * as VS Code's file watcher does: it checks the open pages again. A config
 * created or deleted restarts it, since that decides which files Kerf checks.
 */
public final class KerfFileListener implements BulkFileListener {
  private final Project project;

  public KerfFileListener(@NotNull Project project) {
    this.project = project;
  }

  @Override
  public void after(@NotNull List<? extends VFileEvent> events) {
    List<FileEvent> changes = new ArrayList<>();
    boolean configAddedOrRemoved = false;
    for (VFileEvent e : events) {
      String name = e.getPath().substring(e.getPath().lastIndexOf('/') + 1);
      if (!KerfFiles.isWatched(name)) continue;
      FileChangeType type = e instanceof VFileCreateEvent ? FileChangeType.Created
          : e instanceof VFileDeleteEvent ? FileChangeType.Deleted : FileChangeType.Changed;
      if (KerfFiles.isConfig(name) && type != FileChangeType.Changed) configAddedOrRemoved = true;
      changes.add(new FileEvent("file://" + (e.getPath().startsWith("/") ? "" : "/") + e.getPath(), type));
    }
    if (changes.isEmpty() || project.isDisposed()) return;
    if (configAddedOrRemoved) {
      KerfRestartAction.restart(project);
      return;
    }
    for (LspServer server : LspServerManager.getInstance(project).getServersForProvider(KerfLspServerSupportProvider.class)) {
      server.sendNotification(ls -> {
        ls.getWorkspaceService().didChangeWatchedFiles(new DidChangeWatchedFilesParams(changes));
        return Unit.INSTANCE;
      });
    }
  }
}
