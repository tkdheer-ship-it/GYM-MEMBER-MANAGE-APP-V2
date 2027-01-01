const fs = require('node:fs');
const path = require('node:path');

const bundlePath = path.join(process.cwd(), 'dist', 'server.cjs');
if (!fs.existsSync(bundlePath)) throw new Error('Production server bundle is missing.');
const sourceMapPath = `${bundlePath}.map`;
const buildArtifacts = [bundlePath, ...(fs.existsSync(sourceMapPath) ? [sourceMapPath] : [])]
  .map(filePath => fs.readFileSync(filePath, 'utf8'))
  .join('\n');
if (/mockProviderTransport|mockComposition|CannedMockProviderTransport|test-helpers[\\/]mock/i.test(buildArtifacts)) {
  throw new Error('Test provider composition leaked into the production server bundle.');
}
const source = fs.readFileSync(bundlePath, 'utf8');
if (!source.includes('production-meta')) throw new Error('Guarded production Meta transport is missing from the production bundle.');
console.log('Production provider boundary check passed.');
