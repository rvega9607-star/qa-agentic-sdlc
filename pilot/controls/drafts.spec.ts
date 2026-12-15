import { draftDetails } from '../../examples/draft-tags.ts';
import { test, expect } from '../draft-fixture.ts';

// This deliberately weak suite is used only as a negative control for the repair gate.
for (const id of ['D17-C2', 'D17-E1'] as const) {
  test(id + ' checks the save notification only', draftDetails(id), async ({ editor }) => {
    await editor.save('Release candidate');
    await expect(editor.confirmation).toHaveText('Saved');
  });
}
