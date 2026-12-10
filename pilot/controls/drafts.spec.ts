import { expect } from '@playwright/test';
import { test } from '../draft-fixture.ts';

// This deliberately weak suite is used only as a negative control for the repair gate.
for (const id of ['D17-C2', 'D17-E1']) {
  test(id + ' checks the save notification only', async ({ draft }) => {
    await draft.editor.save('Release candidate');
    await expect(draft.editor.feedback).toHaveText('Saved');
  });
}
