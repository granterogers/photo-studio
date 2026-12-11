import { describe, expect, it, vi } from 'vitest';
import { contextMenuItems } from '../desktop/contextMenu';

const flags = { canUndo: true, canRedo: true, canCut: true, canCopy: true, canPaste: true, canDelete: true, canSelectAll: true, canEditRichly: false };
const base = { isEditable: false, selectionText: '', editFlags: flags, misspelledWord: '', dictionarySuggestions: [], mediaType: 'none', srcURL: '', linkURL: '', x: 10, y: 20 } as any;
const actions = () => ({ replaceMisspelling: vi.fn(), addToDictionary: vi.fn(), copyImageAt: vi.fn(), copyText: vi.fn() });
const labels = (items: any[]) => items.map((i) => (i.type === 'separator' ? '—' : i.label));

describe('right-click menu', () => {
  it('in a text box such as the prompt: cut, copy, paste and select all', () => {
    const items = contextMenuItems({ ...base, isEditable: true, editFlags: { ...flags, canCut: false, canCopy: false } }, actions());
    expect(labels(items)).toEqual(['Cut', 'Copy', 'Paste', 'Select all']);
    expect(items.map((i) => i.role)).toEqual(['cut', 'copy', 'paste', 'selectAll']);
    expect(items.map((i) => i.enabled)).toEqual([false, false, true, true]);
  });

  it('on selected text elsewhere: copy', () => {
    expect(labels(contextMenuItems({ ...base, selectionText: 'Me in tree pose' }, actions()))).toEqual(['Copy']);
    expect(contextMenuItems(base, actions())).toEqual([]);
  });

  it('a misspelt word: the suggestions first, then the editing items', () => {
    const a = actions();
    const items = contextMenuItems({ ...base, isEditable: true, misspelledWord: 'postur', dictionarySuggestions: ['posture', 'pastor'] }, a);
    expect(labels(items)).toEqual(['posture', 'pastor', 'Add to dictionary', '—', 'Cut', 'Copy', 'Paste', 'Select all']);
    (items[0].click as any)();
    expect(a.replaceMisspelling).toHaveBeenCalledWith('posture');
  });

  it('an image or a link can be copied', () => {
    const a = actions();
    const items = contextMenuItems({ ...base, mediaType: 'image', srcURL: 'http://127.0.0.1/x.png', linkURL: 'https://example.com/' }, a);
    expect(labels(items)).toEqual(['Copy image', '—', 'Copy link address']);
    (items[0].click as any)();
    (items[2].click as any)();
    expect(a.copyImageAt).toHaveBeenCalledWith(10, 20);
    expect(a.copyText).toHaveBeenCalledWith('https://example.com/');
  });
});
