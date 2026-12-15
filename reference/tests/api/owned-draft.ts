import { randomUUID } from 'node:crypto';

export type Draft = Readonly<{ id: string; title: string }>;
type Request = {
  fetch(
    path: string,
    options: {
      method: 'PUT' | 'GET' | 'DELETE';
      headers: Record<string, string>;
      data?: { title: string };
      maxRedirects: 0;
    },
  ): Promise<{ status(): number }>;
};

// The fixture supplies a trusted request context and fresh ownership headers for this one test.
export async function withOwnedDraft(
  request: Request,
  collection: '/api/drafts' | '/qa-fixtures/drafts',
  headers: Record<string, string>,
  use: (draft: Draft) => Promise<void>,
) {
  const id = randomUUID();
  const title = 'Example ' + id;
  const path = collection + '/' + id;
  const options = { headers, maxRedirects: 0 } as const;
  async function status(method: 'PUT' | 'GET' | 'DELETE', expected: number[]) {
    const response = await request.fetch(path, {
      ...options,
      method,
      ...(method === 'PUT' ? { data: { title } } : {}),
    });
    if (!expected.includes(response.status()))
      throw new Error('Owned draft ' + method + ' returned ' + response.status());
  }
  const failures: unknown[] = [];
  try {
    await status('PUT', [201]);
    // Prove this exact owner can see the allocated ID before treating a later 404 as absence.
    await status('GET', [200]);
    await use(Object.freeze({ id, title }));
  } catch (error) {
    failures.push(error);
  } finally {
    // A failed PUT can have committed before the connection was lost.
    // A cleanup failure must preserve the original setup or assertion failure.
    await status('DELETE', [204, 404]).catch((error) => failures.push(error));
    await status('GET', [404]).catch((error) => failures.push(error));
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, 'Owned draft had multiple failures');
}
