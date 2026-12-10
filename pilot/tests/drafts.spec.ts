import { draftDetails } from '../../examples/draft-tags.ts';
import { expect } from '@playwright/test';
import { test } from '../draft-fixture.ts';

test('D17-C1 rejects a whitespace-only title and preserves the saved value', draftDetails('D17-C1'), async ({ draft }) => {
  await draft.editor.save('   ');
  await expect(draft.editor.error).toHaveText('Enter a title');
  await draft.editor.open(draft.id);
  await expect(draft.editor.title).toHaveValue(draft.initialTitle);
});

test('D17-C2 confirms a successful save', draftDetails('D17-C2'), async ({ draft }) => {
  await draft.editor.save('Reviewed title');
  await expect(draft.editor.feedback).toHaveText('Saved');
});

test('D17-E1 reopens an edited draft and displays its new title', draftDetails('D17-E1'), async ({ draft }) => {
  await draft.editor.selectFromList(draft.initialTitle);
  await expect(draft.editor.title).toHaveValue(draft.initialTitle);
  await draft.editor.save('Release candidate');
  await expect(draft.editor.feedback).toHaveText('Saved');
  await draft.editor.open(draft.id);
  await expect(draft.editor.title, 'D17 persisted title after reopening').toHaveValue('Release candidate');
  await draft.editor.selectFromList('Release candidate');
  await expect(draft.editor.title).toHaveValue('Release candidate');
});
