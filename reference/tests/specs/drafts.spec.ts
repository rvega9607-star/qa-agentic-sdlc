import { test, expect } from '../fixtures/drafts.ts';

test('D17-C1 · el título vacío conserva el valor anterior', { tag: '@focused' }, async ({ draft, editor }) => {
  await editor.open(draft.id);
  await editor.save('   ');
  await expect(editor.error).toContainText('Escribe un título');
  await editor.open(draft.id);
  await expect(editor.title).toHaveValue(draft.title);
});

test('D17-C2 · el editor confirma el guardado', { tag: '@focused' }, async ({ draft, editor }) => {
  await editor.open(draft.id);
  await editor.save(draft.title + '-editado');
  await expect(editor.confirmation).toHaveText('Guardado');
});

test('D17-E1 · un borrador editado se recupera desde la lista', { tag: '@e2e' }, async ({ draft, editor, list }) => {
  const changed = draft.title + '-nuevo';
  await list.open();
  await list.select(draft.title);
  await editor.save(changed);
  await expect(editor.confirmation).toHaveText('Guardado');
  await list.open();
  await list.select(changed);
  await expect(editor.title).toHaveValue(changed);
});
