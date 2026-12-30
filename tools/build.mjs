// npm run build:contracts     Builds the contracts into artifacts/.
// Rust writes the paths of source files into the result. Ours are replaced, so
// that no file names of this computer get published and the result repeats.
import { execFileSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const cargoHome = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
execFileSync('cargo', ['build', '--locked', '--release', '--target', 'wasm32v1-none'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    CARGO_ENCODED_RUSTFLAGS: [
      `--remap-path-prefix=${cargoHome}=/cargo`, `--remap-path-prefix=${root}=/drawbridge`,
    ].join('\x1f'),
  },
});
for (const name of ['drawbridge', 'demo_bridge', 'foundry', 'demo_upgradable', 'demo_minter', 'payouts']) {
  copyFileSync(
    join(root, 'target/wasm32v1-none/release', `${name}.wasm`),
    join(root, 'artifacts', `${name}.wasm`),
  );
}
