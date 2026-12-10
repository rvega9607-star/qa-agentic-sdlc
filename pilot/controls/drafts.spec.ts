import { expect } from '@playwright/test';
import { draftDetails } from '../../examples/draft-tags.ts';
import { test } from '../draft-fixture.ts';

// This deliberately weak suite is used only as a negative control for the repair gate.
for (const id of ['D17-C2', 'D17-E1'] as const) {
  test(id + ' checks the save notification only', draftDetails(id), async ({ draft }) => {
    await draft.editor.save('Release candidate');
    await expect(draft.editor.feedback).toHaveText('Saved');
  });
}
