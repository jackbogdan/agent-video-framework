import { describe, it, expect } from 'vitest';
import { flattenSurfaceMap, type SurfaceMap } from '../../src/surface-map.js';

const map: SurfaceMap = {
  version: 1,
  surfaces: [
    {
      id: 'sidebar',
      region: 'sidebar',
      surfaces: [
        { id: 'nav', selector: '[data-surface="nav"]' },
        {
          id: 'projects',
          selector: '[data-surface="projects"]',
          surfaces: [
            { id: 'project-row', selector: '[data-surface="project-row"]', dynamic: true },
          ],
        },
      ],
    },
    {
      id: 'tasks',
      region: 'tasks',
      route: '/tasks',
      surfaces: [
        { id: 'backlog', selector: '[data-surface="backlog"]' },
      ],
    },
  ],
};

describe('flattenSurfaceMap', () => {
  it('flattens nested surfaces with region and route attribution', () => {
    const flat = flattenSurfaceMap(map);
    expect(flat).toHaveLength(4);
    const row = flat.find(s => s.id === 'project-row')!;
    expect(row.regionId).toBe('sidebar');
    expect(row.dynamic).toBe(true);
    const backlog = flat.find(s => s.id === 'backlog')!;
    expect(backlog.route).toBe('/tasks');
  });

  it('filters by region id', () => {
    const flat = flattenSurfaceMap(map, ['tasks']);
    expect(flat).toHaveLength(1);
    expect(flat[0].id).toBe('backlog');
  });

  it('marks non-dynamic surfaces as contract-enforcing', () => {
    const flat = flattenSurfaceMap(map);
    expect(flat.filter(s => !s.dynamic)).toHaveLength(3);
  });
});
