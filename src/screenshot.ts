import fs from 'node:fs';
import path from 'node:path';
import type { Browser, Page } from 'playwright';
import { resolveTarget, targetDescription, type SemanticTarget } from './targets.js';
import { settle } from './drivers/web.js';

export interface ShotGates {
  minFileBytes?: number;
  minElementWidth?: number;
  minElementHeight?: number;
  minClipWidth?: number;
  minClipHeight?: number;
  maxViewportWidthRatio?: number;
}

export interface ShotSetupAction {
  type: 'click' | 'wait' | 'waitForSelector' | 'scroll' | 'type' | 'press' | 'keyPress';
  target?: string | SemanticTarget;
  selector?: string;
  text?: string;
  key?: string;
  duration?: number;
  modifiers?: Array<'Alt' | 'Control' | 'Meta' | 'Shift'>;
  readySelector?: string;
  readyTimeout?: number;
  deltaY?: number;
}

export interface ProductShotOptions {
  url: string;
  outputPath: string;
  target?: string | SemanticTarget;
  selector?: string;
  waitForSelector?: string;
  fullPage?: boolean;
  viewport?: { width: number; height: number };
  deviceScaleFactor?: number;
  paddingRatio?: number;
  minWidth?: number;
  minHeight?: number;
  format?: 'png' | 'jpeg';
  gates?: ShotGates;
  setup?: ShotSetupAction[];
  headless?: boolean;
}

export interface ProductShotResult {
  ok: boolean;
  outputPath: string;
  measured?: { x: number; y: number; width: number; height: number };
  clip?: { x: number; y: number; width: number; height: number };
  fileBytes: number;
  errors: string[];
}

export const DEFAULT_SHOT_GATES: Required<Omit<ShotGates, 'maxViewportWidthRatio'>> = {
  minFileBytes: 4000,
  minElementWidth: 48,
  minElementHeight: 32,
  minClipWidth: 160,
  minClipHeight: 96,
};

export function computeFramedClip(
  box: { x: number; y: number; width: number; height: number },
  viewport: { width: number; height: number },
  opts: { paddingRatio?: number; minWidth?: number; minHeight?: number } = {},
): { x: number; y: number; width: number; height: number } {
  const ratio = opts.paddingRatio ?? 0.12;
  const padX = Math.max(16, Math.round(box.width * ratio));
  const padY = Math.max(16, Math.round(box.height * ratio));

  let width = Math.max(box.width + padX * 2, opts.minWidth ?? 0);
  let height = Math.max(box.height + padY * 2, opts.minHeight ?? 0);
  width = Math.min(width, viewport.width);
  height = Math.min(height, viewport.height);

  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  const x = Math.max(0, Math.min(viewport.width - width, Math.round(cx - width / 2)));
  const y = Math.max(0, Math.min(viewport.height - height, Math.round(cy - height / 2)));

  return {
    x,
    y,
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  };
}

export function validateShotMeasurements(
  input: {
    measured?: { width: number; height: number };
    clip?: { width: number; height: number };
    viewport: { width: number; height: number };
    fileBytes: number;
  },
  gates: ShotGates = {},
): string[] {
  const g = { ...DEFAULT_SHOT_GATES, ...gates };
  const errors: string[] = [];

  if (input.fileBytes < g.minFileBytes) {
    errors.push(`fileBytes ${input.fileBytes} < minFileBytes ${g.minFileBytes}`);
  }
  if (input.measured) {
    if (input.measured.width < g.minElementWidth) {
      errors.push(`element width ${Math.round(input.measured.width)} < minElementWidth ${g.minElementWidth}`);
    }
    if (input.measured.height < g.minElementHeight) {
      errors.push(`element height ${Math.round(input.measured.height)} < minElementHeight ${g.minElementHeight}`);
    }
    if (g.maxViewportWidthRatio != null) {
      const ratio = input.measured.width / input.viewport.width;
      if (ratio >= g.maxViewportWidthRatio) {
        errors.push(`element width ratio ${ratio.toFixed(2)} >= maxViewportWidthRatio ${g.maxViewportWidthRatio}`);
      }
    }
  }
  if (input.clip) {
    if (input.clip.width < g.minClipWidth) {
      errors.push(`clip width ${Math.round(input.clip.width)} < minClipWidth ${g.minClipWidth}`);
    }
    if (input.clip.height < g.minClipHeight) {
      errors.push(`clip height ${Math.round(input.clip.height)} < minClipHeight ${g.minClipHeight}`);
    }
  }
  return errors;
}

async function runSetupActions(page: Page, actions: ShotSetupAction[]): Promise<void> {
  for (const action of actions) {
    switch (action.type) {
      case 'wait':
        await page.waitForTimeout(Math.round((action.duration ?? 0.5) * 1000));
        break;
      case 'waitForSelector': {
        const target = action.target ?? (action.selector ? { selector: action.selector } : undefined);
        if (target) {
          await resolveTarget(page, target, { timeoutMs: action.readyTimeout ?? 10_000 });
        }
        break;
      }
      case 'click': {
        const target = action.target ?? (action.selector ? { selector: action.selector } : undefined);
        if (!target) throw new Error('Setup click action requires target or selector');
        const resolved = await resolveTarget(page, target, { timeoutMs: 8000 });
        await resolved.locator.click({ modifiers: action.modifiers });
        if (action.readySelector) {
          await page.locator(action.readySelector).first().waitFor({
            state: 'visible',
            timeout: action.readyTimeout ?? 10_000,
          });
        }
        await settle(page, { maxMs: 2500 });
        if (action.duration) await page.waitForTimeout(Math.round(action.duration * 1000));
        break;
      }
      case 'type': {
        const target = action.target ?? (action.selector ? { selector: action.selector } : undefined);
        if (target) {
          const resolved = await resolveTarget(page, target, { timeoutMs: 8000 });
          await resolved.locator.click();
        }
        if (action.text) await page.keyboard.type(action.text, { delay: 25 });
        break;
      }
      case 'press':
      case 'keyPress': {
        if (action.key) await page.keyboard.press(action.key);
        if (action.readySelector) {
          await page.locator(action.readySelector).first().waitFor({
            state: 'visible',
            timeout: action.readyTimeout ?? 10_000,
          });
        }
        await settle(page, { maxMs: 2000 });
        break;
      }
      case 'scroll': {
        await page.mouse.wheel(0, action.deltaY ?? 300);
        await settle(page, { maxMs: 1500 });
        break;
      }
    }
  }
}

export async function captureProductShot(opts: ProductShotOptions): Promise<ProductShotResult> {
  const { chromium } = await import('playwright');
  const viewport = opts.viewport ?? { width: 1440, height: 900 };
  const format = opts.format ?? (opts.outputPath.toLowerCase().endsWith('.jpg') || opts.outputPath.toLowerCase().endsWith('.jpeg') ? 'jpeg' : 'png');

  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ headless: opts.headless ?? true });
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: opts.deviceScaleFactor ?? 2,
    });
    const page = await context.newPage();
    await page.goto(opts.url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await settle(page, { maxMs: 5000 });

    if (opts.waitForSelector) {
      await page.locator(opts.waitForSelector).first().waitFor({ state: 'visible', timeout: 15_000 });
    }
    if (opts.setup?.length) {
      await runSetupActions(page, opts.setup);
    }

    const target = opts.target ?? (opts.selector ? { selector: opts.selector } : undefined);
    let measured: { x: number; y: number; width: number; height: number } | undefined;
    let clip: { x: number; y: number; width: number; height: number } | undefined;

    if (target) {
      const resolved = await resolveTarget(page, target, { timeoutMs: 8000 });
      await resolved.locator.scrollIntoViewIfNeeded();
      const box = await resolved.locator.boundingBox();
      if (!box) {
        throw new Error(`Target ${targetDescription(target)} has no visible bounding box`);
      }
      measured = box;
      clip = computeFramedClip(box, viewport, {
        paddingRatio: opts.paddingRatio,
        minWidth: opts.minWidth,
        minHeight: opts.minHeight,
      });
    }

    fs.mkdirSync(path.dirname(path.resolve(opts.outputPath)), { recursive: true });
    await page.screenshot({
      path: opts.outputPath,
      type: format,
      ...(clip ? { clip } : { fullPage: Boolean(opts.fullPage) }),
    });

    const fileBytes = fs.statSync(opts.outputPath).size;
    const errors = validateShotMeasurements({ measured, clip, viewport, fileBytes }, opts.gates);

    return {
      ok: errors.length === 0,
      outputPath: path.resolve(opts.outputPath),
      measured,
      clip,
      fileBytes,
      errors,
    };
  } finally {
    await browser?.close();
  }
}
