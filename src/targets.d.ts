import type { Locator, Page } from 'playwright';

export interface SemanticTarget {
  selector?: string;
  surface?: string;
  testId?: string;
  role?: string;
  name?: string;
  label?: string;
  placeholder?: string;
  title?: string;
  text?: string;
  within?: string;
  exact?: boolean;
  nth?: number;
}

export interface DiscoveredTarget {
  role?: string;
  name?: string;
  surface?: string;
  tag: string;
  target?: string | SemanticTarget;
}

export interface ResolvedTarget {
  locator: Locator;
  strategy: string;
  matchCount: number;
  target: SemanticTarget;
}

export declare class TargetResolutionError extends Error {
  code: string;
  target?: SemanticTarget;
  suggestions?: DiscoveredTarget[];
  matchCount?: number;
  constructor(code: string, message: string, details?: Record<string, unknown>);
}

export declare function normalizeTarget(target: unknown): SemanticTarget | null;
export declare function targetDescription(target: unknown): string;
export declare function rankTargetCandidates<T extends Record<string, unknown>>(candidates: T[], target: unknown): Array<T & { score: number }>;
export declare function discoverTargets(
  scope: Page | Locator,
  options?: { query?: string; role?: string; limit?: number },
): Promise<DiscoveredTarget[]>;
export declare function resolveTarget(
  scope: Page | Locator,
  target: unknown,
  options?: { timeoutMs?: number; pollMs?: number },
): Promise<ResolvedTarget>;
