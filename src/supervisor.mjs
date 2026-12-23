// 进程守护：Nym 隧道 per-process one-shot，出口静默/失败时重启以自动更换出口。
import { spawn } from 'node:child_process';

const delayMs = Number(process.env.RESTART_DELAY_MS ?? 2000);
let child, stopping = false, restarts = 0;

function start() {
  child = spawn(process.execPath, ['src/server.mjs'], { stdio: 'inherit', env: process.env });
  child.on('exit', (code, signal) => {
    if (stopping) return;
    restarts++;
    console.log(`[supervisor] child exited (code=${code}, signal=${signal}); restart #${restarts} in ${delayMs} ms`);
    setTimeout(start, delayMs);
  });
}
process.on('SIGINT', () => { stopping = true; child?.kill('SIGINT'); });
process.on('SIGTERM', () => { stopping = true; child?.kill('SIGTERM'); });
start();
