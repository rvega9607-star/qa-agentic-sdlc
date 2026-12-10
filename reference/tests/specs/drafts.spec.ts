import { test, expect } from '../fixtures/drafts.ts';

test('D17-C1 - a blank title preserves the previously saved value', { tag: '@focused' }, async ({ draft, editor }) => {
  await editor.open(draft.id);
  await editor.save('   ');
  await expect(editor.error).toContainText('Enter a title');
  await editor.open(draft.id);
  await expect(editor.title).toHaveValue(draft.title);
});

test('D17-C2 - the editor confirms a successful save', { tag: '@focused' }, async ({ draft, editor }) => {
  await editor.open(draft.id);
  await editor.save(draft.title + '-edited');
  await expect(editor.confirmation).toHaveText('Saved');
});

test('D17-E1 - the edited draft can be reopened from the list', { tag: '@e2e' }, async ({ draft, editor, list }) => {
  const changed = draft.title + '-updated';
  await list.open();
  await list.select(draft.title);
  await editor.save(changed);
  await expect(editor.confirmation).toHaveText('Saved');
  await list.open();
  await list.select(changed);
  await expect(editor.title).toHaveValue(changed);
});
