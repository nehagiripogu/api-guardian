// `npm run test:e2e:prod`: build both apps, then run the E2E suite against the production server
// (compiled backend, NODE_ENV=production, serving frontend/dist) - what the Docker image runs.
import { spawnSync } from 'node:child_process';

const run = (cmd, cwd) => {
  const r = spawnSync(cmd, {
    cwd,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, E2E_PRODUCTION: '1' },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

run('npm run build', '../backend');
run('npm run build', '.');
run(`npx playwright test ${process.argv.slice(2).join(' ')}`, '.');
