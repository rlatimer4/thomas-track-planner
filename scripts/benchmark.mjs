import { createServer } from 'vite';
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
try {
  const { Catalog, inventoryTotals, BUILTIN_KITS, generateLayouts, validateLayout } = await server.ssrLoadModule('/src/core/index.ts');
  const cat = new Catalog();
  const owned = inventoryTotals({ kits: { GLK80: 1, HNP81: 1 }, loose: {} }, BUILTIN_KITS);
  for (const preset of ['Small Space', 'Grand Tour', 'Mountain Adventure']) {
    const start = performance.now();
    const candidates = generateLayouts(cat, {
      owned,
      seed: 42,
      method: 'branching',
      preset,
      timeBudgetMs: 30000,
      maxAttempts: 6000,
      results: 8,
      useAll: preset === 'Grand Tour',
      wantElevation: preset !== 'Small Space',
      preferTunnel: preset === 'Mountain Adventure',
      bridgeTarget: preset === 'Mountain Adventure' ? 2 : undefined,
    });
    const elapsed = Math.round(performance.now() - start);
    if (!candidates.length) throw Error('No layouts for ' + preset);
    const invalid = candidates.filter((c) => validateLayout(cat, c.pieces, { owned }).issues.some((i) => i.severity === 'error'));
    if (invalid.length) throw Error('Invalid results for ' + preset);
    const best = candidates[0];
    console.log(
      JSON.stringify({
        preset,
        elapsed,
        valid: candidates.length,
        score: best.score,
        pieces: best.pieces.length,
        area: best.width * best.depth,
        warnings: best.issues.filter((i) => i.severity === 'warning').length,
      }),
    );
  }
} finally {
  await server.close();
}
