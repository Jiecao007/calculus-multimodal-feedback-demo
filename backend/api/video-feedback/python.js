// Spawn wrapper for the Python feedback generator CLI.
import { spawn } from 'node:child_process';
import { projectRoot } from './config.js';

export function runPython(args, env) {
  const pythonCommand = process.env.FEEDBACK_PYTHON || process.env.PYTHON || 'python';

  return new Promise((resolve, reject) => {
    const child = spawn(pythonCommand, args, {
      cwd: projectRoot,
      env: { ...process.env, ...env },
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      reject(new Error(`Could not start Python feedback generator: ${err.message}`));
    });
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr || stdout || `Python feedback generator exited with code ${code}`));
    });
  });
}
