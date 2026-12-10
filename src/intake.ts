import { digest } from './policy.ts';
import type { StorySnapshot } from './ports.ts';

export type SourceKind = 'ado' | 'jira' | 'spec';
export interface IntakeInput {
  kind: SourceKind;
  name: string;
  body: string;
  criteriaField?: string;
}
interface Source {
  kind: SourceKind;
  key: string;
  title: string;
  revision: string;
  sha256: string;
  criteria: { id: string; text: string }[];
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object in the story export');
  return value as Record<string, unknown>;
}
function valueText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

const adoElements = new Set('a b blockquote br code div em h1 h2 h3 h4 h5 h6 i li ol p pre s span strong u ul'.split(' '));
const adoEntities: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'" };

// Read a small rich-text grammar into plain JSON text. Attribute values are discarded.
function adoText(text: string): string {
  const chunks: string[] = [];
  const open: string[] = [];
  const tag = /<(\/?)([a-z][a-z0-9-]*)/iy;
  const attribute = /\s+[a-z_:][\w:.-]*(?:\s*=\s*(?:"[^"<]*"|'[^'<]*'|[^\s"'=<>\x60]+))?/iy;
  const end = /\s*(\/?)>/y;
  const invalid = () => new Error('Unsupported ADO rich text. Export the criteria as plain text or Markdown.');
  let offset = 0;
  while (offset < text.length) {
    const start = text.indexOf('<', offset);
    if (start === -1) { chunks.push(text.slice(offset)); break; }
    chunks.push(text.slice(offset, start));
    if (!/[a-z/!?]/i.test(text.charAt(start + 1))) {
      chunks.push('<');
      offset = start + 1;
      continue;
    }
    tag.lastIndex = start;
    const token = tag.exec(text);
    if (!token) throw invalid();
    const name = token[2]!.toLowerCase();
    if (!adoElements.has(name)) throw invalid();
    const closing = token[1] === '/';
    let cursor = tag.lastIndex;
    if (!closing) {
      attribute.lastIndex = cursor;
      while (attribute.test(text)) cursor = attribute.lastIndex;
    }
    end.lastIndex = cursor;
    const boundary = end.exec(text);
    if (!boundary) throw invalid();
    if (closing) {
      if (boundary[1] || open.pop() !== name) throw invalid();
    } else if (name !== 'br' && !boundary[1]) {
      open.push(name);
    }
    if (name === 'li' && !closing) chunks.push('\n- ');
    else if (name === 'br' || (closing && /^(li|p|div|blockquote|pre|h[1-6])$/.test(name))) chunks.push('\n');
    offset = end.lastIndex;
  }
  if (open.length) throw invalid();
  return chunks.join('').replace(/&(amp|lt|gt|nbsp|quot|apos);/gi, (_, key: string) => adoEntities[key.toLowerCase()]!);
}

function jiraText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  const n = object(value);
  if (n.type === 'text') return typeof n.text === 'string' ? n.text : '';
  if (n.type === 'hardBreak') return '\n';
  const inner = Array.isArray(n.content) ? n.content.map(jiraText).join('') : '';
  if (n.type === 'listItem') return '- ' + inner.trim() + '\n';
  if (n.type === 'heading') return '## ' + inner + '\n';
  if (n.type === 'paragraph') return inner + '\n';
  return inner;
}

const criterionId = /^(AC|FR|SC)[- ]?(\d+)\s*(?:[:.)-]|\s)\s*(.+)$/i;
const section = /^(?:acceptance criteria|acceptance scenarios|functional requirements|success criteria)\s*:?$/i;
function extract(text: string, dedicated: boolean): Source['criteria'] {
  const blocks: string[] = [];
  let active = dedicated;
  let pending = '';
  let fence = '';
  function flush() { if (pending.trim()) blocks.push(pending.trim()); pending = ''; }
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim();
    const fenceMatch = raw.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) { if (!fence) fence = fenceMatch[1]![0]!; else if (fence === fenceMatch[1]![0]) fence = ''; continue; }
    if (fence) continue;
    const clean = raw.replace(/\*\*|__/g, '').trim();
    const heading = clean.replace(/^#{1,6}\s+/, '');
    if (section.test(heading)) { flush(); active = true; continue; }
    if (/^#{1,6}\s/.test(clean) || /^\*\*[^*]+:\*\*\s*$/.test(raw)) { flush(); active = dedicated; continue; }
    if (!clean) { flush(); continue; }
    const bullet = clean.match(/^(?:[-*+]\s+|\d+[.)]\s+)(.+)$/);
    const content = (bullet?.[1] ?? clean).trim();
    if (criterionId.test(content) || (active && bullet)) { flush(); pending = content; }
    else if (pending && (active || /^\s/.test(line))) pending += ' ' + content;
    else if (active) pending = content;
  }
  flush();
  return blocks.map(block => {
    const match = block.match(criterionId);
    const statement = (match?.[3] ?? block).replace(/\s+/g, ' ').trim();
    const id = match ? match[1]!.toUpperCase() + '-' + match[2]!.replace(/^0+(?=\d)/, '') : 'TEXT-' + digest(statement).slice(0,16);
    return { id, text: statement };
  });
}

function parseSource(input: IntakeInput): Source {
  const sha256 = digest(input.body);
  const body = input.body.replace(/^\uFEFF/, '');
  if (input.kind === 'spec') {
    const title = body.match(/^#\s+(.+?)\s*$/m)?.[1]?.trim() || input.name;
    return { kind: input.kind, key: input.name, title, revision: sha256, sha256, criteria: extract(body, false) };
  }
  let json: Record<string, unknown>;
  try { json = object(JSON.parse(body)); } catch { throw new Error('Expected one JSON object in ' + input.name); }
  const fields = object(json.fields);
  const ado = input.kind === 'ado';
  const key = valueText(ado ? json.id : json.key);
  const title = valueText(ado ? fields['System.Title'] : fields.summary);
  if (!key || !title) throw new Error(input.name + ' is missing the ticket ID/key or title');
  const name = input.criteriaField ?? (ado ? 'Microsoft.VSTS.Common.AcceptanceCriteria' : undefined);
  if (input.criteriaField && !Object.hasOwn(fields, input.criteriaField)) throw new Error('Configured criteria field is missing: ' + input.criteriaField);
  const field = name ? fields[name] : undefined;
  const render = (v: unknown) => ado ? adoText(valueText(v)) : jiraText(v);
  const dedicated = field != null ? render(field).trim() : '';
  const text = dedicated || render(ado ? fields['System.Description'] : fields.description);
  return { kind: input.kind, key, title, revision: valueText(ado ? json.rev : fields.updated) || sha256,
    sha256, criteria: extract(text, !!dedicated) };
}

export function draftIntake(inputs: IntakeInput[], primary?: SourceKind) {
  if (!inputs.length) throw new Error('Supply an ADO work item, Jira issue or Markdown spec');
  const sources = inputs.map(parseSource);
  const kinds = new Set(sources.map(s => s.kind));
  const identity = (s: Source) => s.kind + ':' + s.key;
  if (new Set(sources.map(identity)).size !== sources.length) throw new Error('Each source needs a distinct kind and key; use unique spec filenames');
  if (primary && !kinds.has(primary)) throw new Error('The primary source must be among the inputs');
  const ambiguous = kinds.has('ado') && kinds.has('jira') && !primary;
  const chosen = primary ?? (ambiguous ? undefined : kinds.has('ado') ? 'ado' : kinds.has('jira') ? 'jira' : 'spec');
  const questions: string[] = [];
  const notes: string[] = [];
  if (ambiguous) questions.push('Select the canonical source with --primary ado, jira or spec.');
  const groups = new Map<string, Map<string, string[]>>();
  for (const source of sources) {
    if (!source.criteria.length) notes.push(identity(source) + ' provided context but no recognized acceptance criteria.');
    for (const item of source.criteria) {
      let variants = groups.get(item.id);
      if (!variants) { variants = new Map(); groups.set(item.id, variants); }
      const refs = variants.get(item.text) ?? [];
      if (!refs.includes(identity(source))) refs.push(identity(source));
      variants.set(item.text, refs);
    }
  }
  const criteria = [...groups].map(([id, variants]) => {
    if (variants.size > 1) questions.push('Resolve different statements for ' + id + ' before case design.');
    return { id, variants: [...variants].map(([text, sources]) => ({ text, sources })) };
  });
  if (!criteria.length) questions.push('Supply at least one observable acceptance criterion.');
  if (sources.some(s => s.criteria.some(c => /\[NEEDS CLARIFICATION\b|\bTBD\b/i.test(c.text)))) {
    questions.push('Resolve requirement placeholders before case design.');
  }
  const sourceRefs = sources.map(({ kind, key, title, revision, sha256 }) => ({ kind, key, title, revision, sha256 }));
  const draft = { version: 1, status: questions.length ? 'needs-clarification' : 'ready-for-review', primary: chosen ?? null,
    sources: sourceRefs, criteria, questions, notes };
  return { ...draft, fingerprint: digest(JSON.stringify(draft)) };
}

// Prepare the artifact for the human intake gate. Only the broker can apply it.
export function prepareStorySnapshot(draft: ReturnType<typeof draftIntake>, details: {
  project: string; feature: string; actors: string[];
  criteria: { id: string; oracle: string; risk: 'low' | 'medium' | 'high' }[];
}): StorySnapshot {
  const { fingerprint, ...content } = draft;
  if (digest(JSON.stringify(content)) !== fingerprint || draft.status !== 'ready-for-review' || draft.questions.length) {
    throw new Error('A current draft without unresolved questions is required');
  }
  const primary = draft.sources.find(s => s.kind === draft.primary);
  if (!primary || !details.project.trim() || !details.feature.trim() || !details.actors.length
    || details.actors.some(a => !a.trim())) throw new Error('Choose the project, feature and actors');
  const decisions = new Map(details.criteria.map(c => [c.id, c]));
  if (decisions.size !== draft.criteria.length || decisions.size !== details.criteria.length) throw new Error('Review every criterion exactly once');
  const criteria = draft.criteria.map(c => {
    const d = decisions.get(c.id);
    if (!d?.oracle.trim() || !['low','medium','high'].includes(d.risk) || c.variants.length !== 1) throw new Error('Missing decision for ' + c.id);
    return { id: c.id, behavior: c.variants[0]!.text, oracle: d.oracle, risk: d.risk };
  });
  return { ref: { provider: primary.kind, project: details.project, key: primary.key, revision: primary.revision },
    contentHash: fingerprint, feature: details.feature, actors: [...details.actors], criteria, unresolved: [] };
}
