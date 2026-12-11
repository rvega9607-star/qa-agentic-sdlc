// Load one trusted, pinned installation of qa-agentic-sdlc-headless. On-demand
// mode owns its State lock instead of running a second copy of service.mjs.
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { headless } from './gates.mjs';

export async function openController(root, config) {
  const positive = (v) => Number.isSafeInteger(v) && v > 0;
  if (
    ![root, config.privateKeyFile, config.projectModule, config.stateDirectory].every(
      (p) => typeof p === 'string' && isAbsolute(p),
    ) ||
    ![config.repositoryId, config.installationId, config.appId].every(positive) ||
    !/^[\w.-]+\/[\w.-]+$/.test(config.repo) ||
    new URL(config.reviewOrigin).protocol !== 'https:' ||
    new URL(config.reviewOrigin).origin !== config.reviewOrigin
  )
    throw new Error('Invalid headless configuration');
  const load = (path) => import(pathToFileURL(path).href);
  const [{ tick }, { State }, { GitHub }, { openProject }] = await Promise.all([
    ...['engine', 'state', 'github'].map((name) => load(join(root, 'src', name + '.mjs'))),
    load(config.projectModule),
  ]);
  const github = new GitHub(config);
  if ((await github.request('')).id !== config.repositoryId) throw new Error('Repository changed');
  const state = new State(
    config.stateDirectory,
    JSON.stringify([config.appId, config.installationId, config.repositoryId]),
  );
  let project;
  try {
    project = await openProject(config);
    const bindings = new Map();
    const streams = new Set();
    for (const [key, record] of Object.entries(config.issues)) {
      const issue = Number(key);
      if (
        !positive(issue) ||
        String(issue) !== key ||
        !record.project ||
        !record.stream ||
        streams.has(record.stream) ||
        !Array.isArray(record.reviewers) ||
        !record.reviewers.length ||
        !record.reviewers.every(positive)
      )
        throw new Error('Invalid issue binding');
      streams.add(record.stream);
      let busy = false;
      bindings.set(
        'issue-' + key,
        headless({
          issue,
          state,
          project: record.project,
          stream: record.stream,
          run: () => tick(issue, { state, github, project, config }),
          async withControllerLock(work) {
            if (busy) throw new Error('Controller busy');
            busy = true;
            try {
              return await work();
            } finally {
              busy = false;
            }
          },
        }),
      );
    }
    if (!bindings.size) throw new Error('No issues configured');
    return {
      bindings,
      async close() {
        try {
          await project.close();
        } finally {
          state.close();
        }
      },
    };
  } catch (error) {
    try {
      await project?.close();
    } finally {
      state.close();
    }
    throw error;
  }
}
