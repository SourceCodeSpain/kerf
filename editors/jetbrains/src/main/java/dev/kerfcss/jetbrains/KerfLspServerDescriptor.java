package dev.kerfcss.jetbrains;

import com.intellij.execution.configurations.GeneralCommandLine;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.platform.lsp.api.ProjectWideLspServerDescriptor;
import org.jetbrains.annotations.NotNull;

/** One `kerf lsp` for the project: it finds each file's kerf.config.js itself. */
final class KerfLspServerDescriptor extends ProjectWideLspServerDescriptor {
  private final KerfInstall kerf;

  KerfLspServerDescriptor(@NotNull Project project, @NotNull KerfInstall kerf) {
    super(project, "Kerf");
    this.kerf = kerf;
  }

  @Override
  public boolean isSupportedFile(@NotNull VirtualFile file) {
    return KerfFiles.isChecked(file);
  }

  @Override
  public @NotNull GeneralCommandLine createCommandLine() {
    GeneralCommandLine cl = new GeneralCommandLine(kerf.command())
        .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE);
    String base = getProject().getBasePath();
    if (base != null) cl.setWorkDirectory(base);
    return cl;
  }
}
