/**
 * A small, generic candidate pipeline (the idea of candidate-pipeline/ in xai-org/x-algorithm,
 * rebuilt in plain JavaScript). Stages run in this order:
 *
 *   queryHydrators (parallel) -> dependentQueryHydrators (in order) -> sources (parallel, merged)
 *   -> hydrators -> filters -> scorers -> selector -> blender -> finalize
 *
 * Every stage is a plain object with a `name` and one method, and may have `enabled(query)`:
 *   query hydrator  { name, hydrate(query) -> partial query (merged in) }
 *   source          { name, fetch(query) -> candidates[] }
 *   hydrator        { name, hydrate(query, candidates) -> candidates (may mutate in place) }
 *   filter          { name, filter(query, candidates) -> { kept, removed } }
 *   scorer          { name, score(query, candidates) -> candidates }
 *   selector        { name, select(query, candidates) -> { selected, nonSelected } }
 *   blender         { name, blend(query, selected) -> items }
 * The pipeline may also give `key(candidate)` + `merge(a, b)` so the same item from several sources
 * becomes one candidate, and `finalize(query, items)` for paging.
 *
 * runPipeline records a summary per stage (counts and milliseconds, like pipeline_summary.rs) and
 * keeps the removed candidates with the filter that removed them, for explain().
 */

const ms = (start) => Math.round((performance.now() - start) * 100) / 100;
const on = (component, query) => (typeof component.enabled === 'function' ? component.enabled(query) : true);

export async function runPipeline(pipeline, request) {
  const startedAt = performance.now();
  const summary = { pipeline: pipeline.name, stages: [], totalMs: 0 };
  const removed = [];
  const stage = (name) => {
    const entry = { stage: name, ms: 0, components: [] };
    summary.stages.push(entry);
    const t = performance.now();
    return { entry, done: (extra = {}) => Object.assign(entry, { ms: ms(t) }, extra) };
  };

  // 1. Query hydration, in parallel. Each hydrator returns the fields it adds to the query.
  let query = { ...request };
  {
    const s = stage('query_hydrators');
    const parts = await Promise.all(
      (pipeline.queryHydrators || []).filter((h) => on(h, query)).map(async (h) => {
        const t = performance.now();
        const part = await h.hydrate(query);
        s.entry.components.push({ name: h.name, ms: ms(t) });
        return part;
      })
    );
    query = Object.assign(query, ...parts);
    s.done();
  }

  // 1b. Hydrators that need what the first round loaded, one after another.
  if (pipeline.dependentQueryHydrators?.length) {
    const s = stage('dependent_query_hydrators');
    for (const h of pipeline.dependentQueryHydrators) {
      if (!on(h, query)) continue;
      const t = performance.now();
      Object.assign(query, await h.hydrate(query));
      s.entry.components.push({ name: h.name, ms: ms(t) });
    }
    s.done();
  }

  // 2. Sources, in parallel, then merged. A failing source is logged and skipped, not fatal.
  let candidates = [];
  {
    const s = stage('sources');
    const lists = await Promise.all(
      (pipeline.sources || []).filter((src) => on(src, query)).map(async (src) => {
        const t = performance.now();
        try {
          const list = (await src.fetch(query)) || [];
          s.entry.components.push({ name: src.name, ms: ms(t), fetched: list.length });
          return list;
        } catch (err) {
          s.entry.components.push({ name: src.name, ms: ms(t), fetched: 0, error: err.message });
          return [];
        }
      })
    );
    const fetched = lists.reduce((n, l) => n + l.length, 0);
    candidates = pipeline.key && pipeline.merge ? mergeByKey(lists.flat(), pipeline.key, pipeline.merge) : lists.flat();
    s.done({ fetched, size: candidates.length });
  }

  // 3. Candidate hydration.
  {
    const s = stage('hydrators');
    for (const h of pipeline.hydrators || []) {
      if (!on(h, query)) continue;
      const t = performance.now();
      candidates = (await h.hydrate(query, candidates)) || candidates;
      s.entry.components.push({ name: h.name, ms: ms(t) });
    }
    s.done({ size: candidates.length });
  }

  // 4. Filters, in order. Each keeps some candidates and removes the rest.
  {
    const s = stage('filters');
    const before = candidates.length;
    for (const f of pipeline.filters || []) {
      if (!on(f, query)) continue;
      const t = performance.now();
      const res = await f.filter(query, candidates);
      s.entry.components.push({ name: f.name, ms: ms(t), kept: res.kept.length, removed: res.removed.length });
      res.removed.forEach((c) => removed.push({ candidate: c, filter: f.name }));
      candidates = res.kept;
    }
    s.done({ kept: candidates.length, removed: before - candidates.length });
  }

  // 5. Scorers, in order (each may read what the previous one wrote).
  {
    const s = stage('scorers');
    for (const sc of pipeline.scorers || []) {
      if (!on(sc, query)) continue;
      const t = performance.now();
      candidates = (await sc.score(query, candidates)) || candidates;
      s.entry.components.push({ name: sc.name, ms: ms(t) });
    }
    s.done({ size: candidates.length });
  }

  // 6. Selection.
  let selected = candidates;
  let nonSelected = [];
  if (pipeline.selector) {
    const s = stage('selector');
    ({ selected, nonSelected = [] } = await pipeline.selector.select(query, candidates));
    s.entry.components.push({ name: pipeline.selector.name });
    s.done({ selected: selected.length, nonSelected: nonSelected.length });
  }

  // 7. Blending: mixes other kinds of items into the selected list.
  let items = selected;
  if (pipeline.blender) {
    const s = stage('blender');
    items = await pipeline.blender.blend(query, selected);
    s.entry.components.push({ name: pipeline.blender.name });
    s.done({ size: items.length });
  }

  // 8. Finalize (paging).
  let result = items;
  if (pipeline.finalize) {
    const s = stage('finalize');
    result = await pipeline.finalize(query, items);
    s.done();
  }

  summary.totalMs = ms(startedAt);
  return { query, candidates, selected, nonSelected, removed, items, result, summary };
}

/** Merges candidates that share a key (the same spot from several sources), keeping the first's position. */
export function mergeByKey(list, key, merge) {
  const byKey = new Map();
  for (const c of list) {
    const k = key(c);
    byKey.set(k, byKey.has(k) ? merge(byKey.get(k), c) : c);
  }
  return [...byKey.values()];
}
