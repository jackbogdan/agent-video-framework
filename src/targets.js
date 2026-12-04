
const DEFAULT_ROLES = [
  'button',
  'link',
  'tab',
  'menuitem',
  'checkbox',
  'radio',
  'switch',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'treeitem',
  'slider',
  'spinbutton',
];

const CANDIDATE_SELECTOR = [
  'a[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'summary',
  '[role]',
  '[tabindex]',
  '[contenteditable="true"]',
  '[data-surface]',
  '[aria-label]',
  '[title]',
].join(',');

let resolutionSequence = 0;

export class TargetResolutionError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'TargetResolutionError';
    this.code = code;
    Object.assign(this, details);
  }
}

export function normalizeTarget(target) {
  if (typeof target === 'string') {
    const name = target.trim();
    return name ? { name } : null;
  }
  if (!target || typeof target !== 'object' || Array.isArray(target)) return null;
  const normalized = {};
  for (const key of [
    'selector', 'surface', 'testId', 'role', 'name', 'label',
    'placeholder', 'title', 'text', 'within',
  ]) {
    if (typeof target[key] === 'string' && target[key].trim()) {
      normalized[key] = target[key].trim();
    }
  }
  if (typeof target.exact === 'boolean') normalized.exact = target.exact;
  if (Number.isInteger(target.nth) && target.nth >= 0) normalized.nth = target.nth;
  return Object.keys(normalized).length ? normalized : null;
}

export function targetDescription(target) {
  const t = normalizeTarget(target);
  if (!t) return '(missing target)';
  if (t.selector) return `CSS ${JSON.stringify(t.selector)}`;
  if (t.surface) return `surface ${JSON.stringify(t.surface)}`;
  if (t.testId) return `test id ${JSON.stringify(t.testId)}`;
  const bits = [];
  if (t.role) bits.push(t.role);
  const value = t.name || t.label || t.placeholder || t.title || t.text;
  if (value) bits.push(JSON.stringify(value));
  if (t.within) bits.push(`within ${JSON.stringify(t.within)}`);
  if (t.nth != null) bits.push(`match ${t.nth + 1}`);
  return bits.join(' ') || '(empty target)';
}

function cssAttribute(value) {
  return JSON.stringify(String(value));
}

function locatorStrategies(scope, target) {
  const exact = target.exact !== false;
  const root = target.within ? scope.locator(target.within) : scope;
  const strategies = [];
  const add = (label, locator, tier = 0) => strategies.push({ label, locator, tier });

  if (target.selector) {
    add(`CSS ${target.selector}`, root.locator(target.selector));
    return strategies;
  }
  if (target.surface) {
    add(`data-surface=${target.surface}`, root.locator(`[data-surface=${cssAttribute(target.surface)}]`));
  }
  if (target.testId) {
    add(`data-testid=${target.testId}`, root.locator(`[data-testid=${cssAttribute(target.testId)}]`));
  }
  if (target.role) {
    const options = target.name ? { name: target.name, exact } : undefined;
    add(`role=${target.role}${target.name ? ` name=${target.name}` : ''}`, root.getByRole(target.role, options));
  }
  if (target.label) add(`label=${target.label}`, root.getByLabel(target.label, { exact }));
  if (target.placeholder) add(`placeholder=${target.placeholder}`, root.getByPlaceholder(target.placeholder, { exact }));
  if (target.title) add(`title=${target.title}`, root.getByTitle(target.title, { exact }));
  if (target.text) add(`text=${target.text}`, root.getByText(target.text, { exact }));

  if (target.name && !target.role) {
    for (const role of DEFAULT_ROLES) {
      add(`role=${role} name=${target.name}`, root.getByRole(role, { name: target.name, exact }), 10);
    }
    add(`label=${target.name}`, root.getByLabel(target.name, { exact }), 20);
    add(`placeholder=${target.name}`, root.getByPlaceholder(target.name, { exact }), 20);
    add(`title=${target.name}`, root.getByTitle(target.name, { exact }), 20);
    add(`text=${target.name}`, root.getByText(target.name, { exact }), 30);
  }
  return strategies;
}

async function visibleMatches(scope, locator, refPrefix, scanLimit = 200) {
  const matches = await locator.evaluateAll(
    (elements, input) => {
      const visible = (element) => {
        const style = element.ownerDocument.defaultView?.getComputedStyle(element);
        if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const out = [];
      for (let index = 0; index < elements.length && index < input.scanLimit; index += 1) {
        const element = elements[index];
        if (!visible(element)) continue;
        const ref = element.getAttribute('data-avf-capture-ref') || `${input.refPrefix}-${index}`;
        element.setAttribute('data-avf-capture-ref', ref);
        out.push({ ref, index });
      }
      return out;
    },
    { refPrefix, scanLimit },
  );
  return matches.map((match) => ({
    ...match,
    locator: scope.locator(`[data-avf-capture-ref=${cssAttribute(match.ref)}]`),
  }));
}

function normalizedText(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function tokenScore(query, value) {
  const q = normalizedText(query);
  const v = normalizedText(value);
  if (!q || !v) return 0;
  if (q === v) return 120;
  if (v.startsWith(q)) return 90;
  if (v.includes(q)) return 75;
  if (q.includes(v) && v.length >= 4) return 60;
  const qTokens = new Set(q.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const vTokens = new Set(v.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  if (!qTokens.size || !vTokens.size) return 0;
  let overlap = 0;
  for (const token of qTokens) if (vTokens.has(token)) overlap += 1;
  return Math.round((overlap / qTokens.size) * 50);
}

export function rankTargetCandidates(candidates, target) {
  const t = normalizeTarget(target) || {};
  const query = t.name || t.label || t.placeholder || t.title || t.text || t.surface || t.testId || '';
  return candidates
    .map((candidate) => {
      if (t.role && candidate.role !== t.role) return { ...candidate, score: -1 };
      const values = [
        candidate.name,
        candidate.text,
        candidate.label,
        candidate.placeholder,
        candidate.title,
        candidate.surface,
        candidate.testId,
        candidate.id,
      ];
      let score = Math.max(0, ...values.map((value) => tokenScore(query, value)));
      if (t.surface && candidate.surface === t.surface) score += 160;
      if (t.testId && candidate.testId === t.testId) score += 150;
      if (t.role && candidate.role === t.role) score += 20;
      return { ...candidate, score };
    })
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score || a.domIndex - b.domIndex);
}

export async function discoverTargets(scope, { query, role, limit = 12 } = {}) {
  const candidates = await scope.locator(CANDIDATE_SELECTOR).evaluateAll((elements) => {
    const text = (value, max = 160) => String(value || '').trim().replace(/\s+/g, ' ').slice(0, max);
    const roleFor = (element) => {
      const explicit = element.getAttribute('role');
      if (explicit) return explicit.toLowerCase();
      const tag = element.tagName.toLowerCase();
      if (tag === 'a' && element.hasAttribute('href')) return 'link';
      if (tag === 'button' || tag === 'summary') return 'button';
      if (tag === 'textarea') return 'textbox';
      if (tag === 'select') return element.multiple ? 'listbox' : 'combobox';
      if (tag === 'input') {
        const type = (element.getAttribute('type') || 'text').toLowerCase();
        if (type === 'checkbox') return 'checkbox';
        if (type === 'radio') return 'radio';
        if (type === 'range') return 'slider';
        if (type === 'number') return 'spinbutton';
        if (type === 'search') return 'searchbox';
        if (['button', 'submit', 'reset', 'image', 'file'].includes(type)) return 'button';
        return 'textbox';
      }
      return '';
    };
    const nameFor = (element) => {
      const aria = element.getAttribute('aria-label');
      if (aria) return text(aria);
      const labelledBy = element.getAttribute('aria-labelledby');
      if (labelledBy) {
        const labels = labelledBy.split(/\s+/).map((id) => element.ownerDocument.getElementById(id)?.textContent).filter(Boolean);
        if (labels.length) return text(labels.join(' '));
      }
      if ('labels' in element && element.labels?.length) return text(element.labels[0]?.textContent);
      const alt = element.getAttribute('alt');
      if (alt) return text(alt);
      const title = element.getAttribute('title');
      if (title) return text(title);
      const placeholder = element.getAttribute('placeholder');
      if (placeholder) return text(placeholder);
      return text(element.textContent);
    };
    const out = [];
    const seen = new Set();
    for (let domIndex = 0; domIndex < elements.length && out.length < 400; domIndex += 1) {
      const element = elements[domIndex];
      if (seen.has(element)) continue;
      seen.add(element);
      const style = element.ownerDocument.defaultView?.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0' || rect.width <= 0 || rect.height <= 0) continue;
      out.push({
        domIndex,
        tag: element.tagName.toLowerCase(),
        role: roleFor(element),
        name: nameFor(element),
        text: text(element.textContent),
        label: text(element.getAttribute('aria-label')),
        placeholder: text(element.getAttribute('placeholder')),
        title: text(element.getAttribute('title')),
        surface: text(element.getAttribute('data-surface')),
        testId: text(element.getAttribute('data-testid')),
        id: text(element.id),
      });
    }
    return out;
  });

  const filtered = role ? candidates.filter((candidate) => candidate.role === role) : candidates;
  const ranked = query ? rankTargetCandidates(filtered, { name: query, role }) : filtered;
  const unique = [];
  const seen = new Set();
  for (const candidate of ranked) {
    const key = `${candidate.role}|${candidate.name}|${candidate.surface}|${candidate.tag}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(candidate);
  }
  return unique.slice(0, Math.max(1, Math.min(50, Number(limit) || 12))).map((candidate) => ({
      role: candidate.role || undefined,
      name: candidate.name || undefined,
      surface: candidate.surface || undefined,
      tag: candidate.tag,
      target: candidate.role && candidate.name
        ? { role: candidate.role, name: candidate.name }
        : candidate.surface
          ? { surface: candidate.surface }
          : candidate.name
            ? candidate.name
            : undefined,
    }));
}

function formatSuggestions(suggestions) {
  if (!suggestions.length) return '';
  const compact = suggestions.map((candidate) => {
    const role = candidate.role || candidate.tag || 'element';
    const name = candidate.name ? ` ${JSON.stringify(candidate.name)}` : '';
    const surface = candidate.surface ? ` [${candidate.surface}]` : '';
    return `${role}${name}${surface}`;
  });
  return ` Nearby visible targets: ${compact.join('; ')}.`;
}

export async function resolveTarget(scope, target, options = {}) {
  const normalized = normalizeTarget(target);
  if (!normalized) {
    throw new TargetResolutionError('TARGET_MISSING', 'Action has no semantic target or CSS selector.');
  }
  const timeoutMs = Math.max(0, Number(options.timeoutMs ?? 5000));
  const pollMs = Math.max(25, Number(options.pollMs ?? 100));
  const deadline = Date.now() + timeoutMs;
  const refBase = `r${Date.now().toString(36)}-${++resolutionSequence}`;
  let ambiguous = null;

  do {
    const strategies = locatorStrategies(scope, normalized);
    const tiers = [...new Set(strategies.map((strategy) => strategy.tier))].sort((a, b) => a - b);
    for (const tier of tiers) {
      const tierMatches = new Map();
      let tierLabel = '';
      for (let index = 0; index < strategies.length; index += 1) {
        const strategy = strategies[index];
        if (strategy.tier !== tier) continue;
        let matches;
        try {
          matches = await visibleMatches(scope, strategy.locator, `${refBase}-${index}`);
        } catch (error) {
          if (normalized.selector) {
            throw new TargetResolutionError(
              'TARGET_INVALID',
              `Invalid target ${targetDescription(normalized)}: ${error instanceof Error ? error.message : String(error)}`,
              { target: normalized },
            );
          }
          continue;
        }
        tierLabel = tierLabel || strategy.label;
        for (const match of matches) tierMatches.set(match.ref, { ...match, strategy: strategy.label });
        if (normalized.nth != null && matches[normalized.nth]) {
          return { locator: matches[normalized.nth].locator, strategy: strategy.label, matchCount: matches.length, target: normalized };
        }
      }
      const matches = [...tierMatches.values()];
      if (normalized.nth != null) continue;
      if (matches.length === 1) {
        return { locator: matches[0].locator, strategy: matches[0].strategy, matchCount: 1, target: normalized };
      }
      if (matches.length > 1) {
        ambiguous = { strategy: tierLabel, count: matches.length };
        break;
      }
    }
    if (ambiguous) break;
    if (Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, pollMs));
  } while (Date.now() < deadline);

  const query = normalized.name || normalized.label || normalized.placeholder || normalized.title || normalized.text || normalized.surface || normalized.testId;
  const suggestions = await discoverTargets(scope, { query, role: normalized.role, limit: 5 }).catch(() => []);
  if (ambiguous) {
    throw new TargetResolutionError(
      'TARGET_AMBIGUOUS',
      `Target ${targetDescription(normalized)} matched ${ambiguous.count} visible elements via ${ambiguous.strategy}; add a role, container, or nth.${formatSuggestions(suggestions)}`,
      { target: normalized, suggestions, matchCount: ambiguous.count },
    );
  }
  throw new TargetResolutionError(
    'TARGET_NOT_FOUND',
    `Target ${targetDescription(normalized)} was not visible within ${timeoutMs}ms.${formatSuggestions(suggestions)}`,
    { target: normalized, suggestions },
  );
}
