package dev.kerfcss.jetbrains;

import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.psi.PsiFile;
import com.intellij.psi.xml.XmlTag;
import com.intellij.xml.XmlAttributeDescriptor;
import com.intellij.xml.XmlAttributeDescriptorsProvider;
import com.intellij.xml.impl.schema.AnyXmlAttributeDescriptor;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

/**
 * Makes s= a known attribute in projects with a kerf.config.js, so the IDE's
 * own HTML check doesn't report "Attribute s is not allowed here" on every
 * element: Kerf checks what's in it.
 */
public final class KerfAttributeDescriptorsProvider implements XmlAttributeDescriptorsProvider {
  private static final String NAME = "s";

  @Override
  public XmlAttributeDescriptor @NotNull [] getAttributeDescriptors(@Nullable XmlTag tag) {
    return inKerfProject(tag) ? new XmlAttributeDescriptor[] {new AnyXmlAttributeDescriptor(NAME)} : XmlAttributeDescriptor.EMPTY;
  }

  @Override
  public @Nullable XmlAttributeDescriptor getAttributeDescriptor(String name, @Nullable XmlTag tag) {
    return NAME.equals(name) && inKerfProject(tag) ? new AnyXmlAttributeDescriptor(NAME) : null;
  }

  private static boolean inKerfProject(@Nullable XmlTag tag) {
    if (tag == null) return false;
    PsiFile file = tag.getContainingFile();
    VirtualFile vf = file == null ? null : file.getOriginalFile().getVirtualFile();
    return vf != null && KerfFiles.configDir(vf) != null;
  }
}
