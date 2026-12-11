// The right-click menu for Photo Studio's window. Electron shows none of its own, so without this you
// couldn't right-click to copy or paste a prompt (decision 103). Pure, so it's tested without Electron.
import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron';

type Params = Pick<ContextMenuParams, 'isEditable' | 'selectionText' | 'editFlags' | 'misspelledWord' | 'dictionarySuggestions' | 'mediaType' | 'srcURL' | 'linkURL' | 'x' | 'y'>;

export interface MenuActions {
  replaceMisspelling(word: string): void;
  addToDictionary(word: string): void;
  copyImageAt(x: number, y: number): void;
  copyText(text: string): void;
}

export function contextMenuItems(p: Params, act: MenuActions): MenuItemConstructorOptions[] {
  const groups: MenuItemConstructorOptions[][] = [];
  // A misspelt word in a text box: the spell checker's suggestions first, as a browser does.
  if (p.isEditable && p.misspelledWord) {
    const fixes: MenuItemConstructorOptions[] = p.dictionarySuggestions.slice(0, 5).map((w) => ({ label: w, click: () => act.replaceMisspelling(w) }));
    if (!fixes.length) fixes.push({ label: 'No spelling suggestions', enabled: false });
    fixes.push({ label: 'Add to dictionary', click: () => act.addToDictionary(p.misspelledWord) });
    groups.push(fixes);
  }
  if (p.isEditable) {
    groups.push([
      { role: 'cut', label: 'Cut', enabled: p.editFlags.canCut },
      { role: 'copy', label: 'Copy', enabled: p.editFlags.canCopy },
      { role: 'paste', label: 'Paste', enabled: p.editFlags.canPaste },
      { role: 'selectAll', label: 'Select all', enabled: p.editFlags.canSelectAll },
    ]);
  } else if (p.selectionText.trim()) {
    groups.push([{ role: 'copy', label: 'Copy' }]);
  }
  if (p.mediaType === 'image' && p.srcURL) groups.push([{ label: 'Copy image', click: () => act.copyImageAt(p.x, p.y) }]);
  if (p.linkURL && !p.linkURL.startsWith('javascript:')) groups.push([{ label: 'Copy link address', click: () => act.copyText(p.linkURL) }]);
  return groups.flatMap((g, i) => (i ? [{ type: 'separator' as const }, ...g] : g));
}
