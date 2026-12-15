import { draftDetails } from '../../examples/draft-tags.ts';
import { test, expect } from '../draft-fixture.ts';

test(
  'D17-C1 rejects a whitespace-only title and preserves the saved value',
  draftDetails('D17-C1'),
  async ({ draft, editor }) => {
    await editor.save('   ');
    await expect(editor.error).toHaveText('Enter a title');
    await editor.open(draft.id);
    await expect(editor.title).toHaveValue(draft.title);
  },
);

test('D17-C2 confirms a successful save', draftDetails('D17-C2'), async ({ editor }) => {
  await editor.save('Reviewed title');
  await expect(editor.confirmation).toHaveText('Saved');
});

test(
  'D17-E1 reopens an edited draft and displays its new title',
  draftDetails('D17-E1'),
  async ({ draft, editor, list }) => {
    await list.openFromEditor();
    await list.select(draft.title);
    await expect(editor.title).toHaveValue(draft.title);
    await editor.save('Release candidate');
    await expect(editor.confirmation).toHaveText('Saved');
    await editor.open(draft.id);
    await expect(editor.title, 'D17 persisted title after reopening').toHaveValue('Release candidate');
    await list.openFromEditor();
    await list.select('Release candidate');
    await expect(editor.title).toHaveValue('Release candidate');
  },
);
