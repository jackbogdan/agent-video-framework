
import fs from 'node:fs';

import { flattenSurfaceMap, type FlatSurface, type SurfaceMap } from './surface-map.js';

export { flattenSurfaceMap };
export type { FlatSurface, SurfaceEntry, SurfaceMap, SurfaceRegion } from './surface-map.js';

export interface SurfaceCheckResult {
  regionId: string;
  id: string;
  selector: string;
  dynamic: boolean;
  present: boolean;
  visible: boolean;
  error?: string;
}

export interface ContractReport {
  status: 'pass' | 'fail';
  baseUrl: string;
  checked: number;
  missing: SurfaceCheckResult[];
  hidden: SurfaceCheckResult[];
  dynamicMissing: SurfaceCheckResult[];
  results: SurfaceCheckResult[];
  durationMs: number;
}

export interface CheckContractOptions {
  baseUrl: string;
  regions?: string[];
  readySelector?: string;
  query?: Record<string, string>;
  timeoutMs?: number;
  log?: (line: string) => void;
}

function withQuery(url: string, query?: Record<string, string>): string {
  if (!query) return url;
  try {
    const u = new URL(url);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    return u.toString();
  } catch {
    return url;
  }
}

export async function checkSurfaceContract(
  map: SurfaceMap,
  opts: CheckContractOptions,
): Promise<ContractReport> {
  const log = opts.log || (() => {});
  const started = Date.now();
  const flat = flattenSurfaceMap(map, opts.regions);

  let chromium: any;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Error('playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  }

  const browser = await chromium.launch({ headless: true });
  const results: SurfaceCheckResult[] = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const byRoute = new Map<string, FlatSurface[]>();
    for (const s of flat) {
      const route = s.route || '';
      if (!byRoute.has(route)) byRoute.set(route, []);
      byRoute.get(route)!.push(s);
    }

    for (const [route, surfaces] of byRoute) {
      const url = withQuery(new URL(route || '/', opts.baseUrl).toString(), opts.query);
      log(`  Checking ${surfaces.length} surfaces at ${url}`);
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: opts.timeoutMs ?? 30000 });
      if (opts.readySelector) {
        await page.waitForSelector(opts.readySelector, { timeout: 15000 }).catch(() => {});
      }
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});

      for (const s of surfaces) {
        try {
          const loc = page.locator(s.selector).first();
          const present = (await page.locator(s.selector).count()) > 0;
          const visible = present ? await loc.isVisible().catch(() => false) : false;
          results.push({ regionId: s.regionId, id: s.id, selector: s.selector, dynamic: s.dynamic, present, visible });
        } catch (e: any) {
          results.push({
            regionId: s.regionId, id: s.id, selector: s.selector, dynamic: s.dynamic,
            present: false, visible: false, error: e.message,
          });
        }
      }
    }
  } finally {
    await browser.close();
  }

  const missing = results.filter(r => !r.present && !r.dynamic);
  const dynamicMissing = results.filter(r => !r.present && r.dynamic);
  const hidden = results.filter(r => r.present && !r.visible && !r.dynamic);

  return {
    status: missing.length === 0 ? 'pass' : 'fail',
    baseUrl: opts.baseUrl,
    checked: results.length,
    missing,
    hidden,
    dynamicMissing,
    results,
    durationMs: Date.now() - started,
  };
}

export function loadSurfaceMap(mapPath: string): SurfaceMap {
  return JSON.parse(fs.readFileSync(mapPath, 'utf8')) as SurfaceMap;
}
