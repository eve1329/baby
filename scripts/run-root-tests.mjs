import { spawnSync } from 'node:child_process';

const commands = [
  ['npm', ['run', 'test:deploy']],
  ['npm', ['run', 'test', '--workspace', '@baby/api']],
  ['npm', ['run', 'test', '--workspace', '@baby/mobile']],
];

for (const [command, args] of commands) {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
