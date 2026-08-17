// Spawn wrapper for the Python feedback generator CLI.
import { spawn } from 'node:child_process';
import { projectRoot } from './config.js';

/**
 * Spawn the Python interpreter (FEEDBACK_PYTHON, PYTHON, or `python`) from the backend
 * project root and buffer its output. The child inherits process.env plus the overrides
 * in `env`. Downstream, the generator CLI calls paid LLM/TTS APIs.
 *
 * @param {string[]} args - Full argv for the interpreter (script path first).
 * @param {Object<string, string>} [env] - Extra environment variables layered over
 *        process.env for the child.
 * @returns {Promise<{stdout: string, stderr: string}>} Buffered output on exit code 0.
 *          Rejects with an Error when the process cannot start or exits non-zero (the
 *          message carries stderr, falling back to stdout or the exit code).
 */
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
