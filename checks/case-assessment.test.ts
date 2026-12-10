import assert from 'node:assert/strict';
import test from 'node:test';
import { assessCase } from '../src/case-assessment.ts';
import { design } from './case-design-fixture.ts';

test('recalculates bands and caps an attractive case with an unsuitable oracle or environment', () => {
  assert.equal(assessCase(design).score, 100);
  assert.equal(assessCase({ ...design, frequency: 'once' }).decision, 'automate');
  assert.equal(assessCase({ ...design, repeatability: 'resettable', frequency: 'once' }).decision, 'review');
  assert.equal(assessCase({ ...design, frequency: 'once', impact: 'low', effort: 'costly' }).score, 50);
  assert.equal(assessCase({ ...design, oracle: 'human-judgment' }).score, 49);
  assert.equal(assessCase({ ...design, repeatability: 'uncontrolled' }).decision, 'manual');
  assert.throws(() => assessCase({ ...design, steps: [] }));
  assert.throws(() => assessCase({ ...design, requirement: '' }));
});

test('manual completion closes only an author assignment', async () => {
  const { nextPhase } = await import('../src/orchestrator.ts');
  assert.equal(nextPhase('author', 'manual-complete'), 'closed');
  assert.equal(nextPhase('merge', 'manual-complete'), 'blocked');
});
