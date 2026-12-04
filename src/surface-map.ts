export interface SurfaceEntry {
  id: string;
  selector: string;
  description?: string;
  actions?: string[];
  dynamic?: boolean;
  surfaces?: SurfaceEntry[];
}

export interface SurfaceRegion {
  id: string;
  region?: string;
  description?: string;
  route?: string;
  surfaces: SurfaceEntry[];
}

export interface SurfaceMap {
  version?: number;
  description?: string;
  surfaces: SurfaceRegion[];
}

export interface FlatSurface {
  regionId: string;
  id: string;
  selector: string;
  dynamic: boolean;
  route?: string;
}

export function flattenSurfaceMap(map: SurfaceMap, regionFilter?: string[]): FlatSurface[] {
  const out: FlatSurface[] = [];
  const walk = (entries: SurfaceEntry[], regionId: string, route?: string) => {
    for (const e of entries) {
      if (e.selector) {
        out.push({ regionId, id: e.id, selector: e.selector, dynamic: e.dynamic === true, route });
      }
      if (e.surfaces) walk(e.surfaces, regionId, route);
    }
  };
  for (const region of map.surfaces || []) {
    if (regionFilter && regionFilter.length > 0
      && !regionFilter.includes(region.id) && !regionFilter.includes(region.region || '')) continue;
    walk(region.surfaces || [], region.id, region.route);
  }
  return out;
}
