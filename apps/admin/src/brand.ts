import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { err, ok, type Result } from '@rp/core/result';

/** One RodiumAi brand file, served by the dashboard at `<base>/assets/<name>`. */
export interface BrandAsset {
  readonly type: string;
  readonly body: Buffer;
}

export type BrandAssets = ReadonlyMap<string, BrandAsset>;

/**
 * The RodiumAi brand kit the docs and checkout use (`apps/docs/src/brand`): Open Sauce Sans and
 * the horizontal logos. Served name → [file in the brand directory, content type].
 */
const FILES: Readonly<Record<string, readonly [string, string]>> = {
  'open-sauce-sans-400.woff': ['OpenSauceSans-Regular.woff', 'font/woff'],
  'open-sauce-sans-500.woff': ['OpenSauceSans-Medium.woff', 'font/woff'],
  'open-sauce-sans-600.woff': ['OpenSauceSans-SemiBold.woff', 'font/woff'],
  'rodiumai-logo-light.svg': ['rodiumai-logo-horizontal-light.svg', 'image/svg+xml'],
  'rodiumai-logo-dark.svg': ['rodiumai-logo-horizontal-dark.svg', 'image/svg+xml'],
  'favicon.svg': ['favicon.svg', 'image/svg+xml'],
};

/** Reads the brand kit once at startup; an error names the file that is missing. */
export function loadBrandAssets(dir: string): Result<BrandAssets, string> {
  const assets = new Map<string, BrandAsset>();
  for (const [name, [file, type]] of Object.entries(FILES)) {
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- configured brand directory, fixed file names
      assets.set(name, { type, body: readFileSync(join(dir, file)) });
    } catch (e) {
      return err(`${join(dir, file)}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return ok(assets);
}
