import { draftDetails } from '../../../examples/draft-tags.ts';
import { test, expect } from '../fixtures/drafts.ts';

test('D17-C1 - a blank title preserves the previously saved value', draftDetails('D17-C1'), async ({ draft, editor }) => {
  await editor.open(draft.id);
  await editor.save('   ');
  await expect(editor.error).toContainText('Enter a title');
  await editor.open(draft.id);
  await expect(editor.title).toHaveValue(draft.title);
});

test('D17-C2 - the editor confirms a successful save', draftDetails('D17-C2'), async ({ draft, editor }) => {
  await editor.open(draft.id);
  await editor.save(draft.title + '-edited');
  await expect(editor.confirmation).toHaveText('Saved');
});

test('D17-E1 - the edited draft can be reopened from the list', draftDetails('D17-E1'), async ({ draft, editor, list }) => {
  const changed = draft.title + '-updated';
  await list.open();
  await list.select(draft.title);
  await editor.save(changed);
  await expect(editor.confirmation).toHaveText('Saved');
  await list.open();
  await list.select(changed);
  await expect(editor.title).toHaveValue(changed);
});
