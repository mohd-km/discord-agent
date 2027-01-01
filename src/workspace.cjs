'use strict';

/**
 * Project-first room layout.
 * One workspace definition (projects, each with the functions it uses) is the single source.
 * This module derives the Discord project rooms from it, so rooms mirror the workspace
 * and never drift. Works alone, or feed the result to ProjectRooms in src/projects.cjs.
 */
const SLUG = /^[a-z][a-z0-9-]{0,62}$/;
const DEFAULT_RESERVED = ['council', 'memory', 'general'];

function buildProjectFirstLayout(workspace = {}, { functions = [], reserved = DEFAULT_RESERVED } = {}) {
  const known = new Set(functions);
  const seen = new Set();
  const projects = [];
  for (const p of workspace.projects || []) {
    const slug = String(p.slug || '').toLowerCase();
    if (!SLUG.test(slug)) throw new Error(`Invalid project slug '${p.slug}'`);
    if (reserved.includes(slug)) throw new Error(`Project slug '${slug}' is reserved`);
    if (seen.has(slug)) throw new Error(`Duplicate project slug '${slug}'`);
    seen.add(slug);
    if (p.enabled === false) continue;
    const fns = [...new Set(p.functions || [])];
    for (const fn of fns) {
      if (known.size && !known.has(fn)) throw new Error(`Project '${slug}' uses unknown function '${fn}'`);
    }
    projects.push({ slug, title: p.title || slug, rooms: fns.map((fn) => ({ function: fn, key: `${fn}/${slug}` })) });
  }
  projects.sort((a, b) => a.slug.localeCompare(b.slug));
  return { schema: 'project-first-layout-v1', projects };
}

/** Convert a layout into the `projects` array that ProjectRooms expects. */
function toProjectRoomConfig(layout, { coordinator = 'coordinator' } = {}) {
  return layout.projects.flatMap((p) => p.rooms.map((r) => ({
    function: r.function, project: p.slug, enabled: true, coordinator,
  })));
}

/** Which rooms should receive a mirrored update for a project, optionally limited to some functions. */
function mirrorTargets(layout, project, onlyFunctions = null) {
  const p = layout.projects.find((x) => x.slug === project);
  if (!p) return [];
  return p.rooms.filter((r) => !onlyFunctions || onlyFunctions.includes(r.function));
}

module.exports = { buildProjectFirstLayout, toProjectRoomConfig, mirrorTargets, DEFAULT_RESERVED };
