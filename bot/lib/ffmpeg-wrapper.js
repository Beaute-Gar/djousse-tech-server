'use strict';

/**
 * Exécution de FFmpeg sur Android (FFmpegKit natif) et sur PC (spawn).
 *
 * Sur Android, un spawn() du binaire ffmpeg échoue avec EACCES : le wrapper
 * utilise donc le binding C++ `nativeBridge` exposé par capacitor-nodejs
 * (runFfmpeg / ffmpegStatus), qui démarre une session FFmpegKit asynchrone
 * via FfmpegBridge.java. Sur PC, on garde ffmpeg-static ou ffmpeg en PATH.
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const MOBILE = process.env.MOBILE === '1' || process.platform === 'android';
const NATIVE_FFMPEG = '@ffmpeg-kit-native';

let nativeBindingCache;
let cachedPath = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Récupère le binding C++ `nativeBridge` (capacitor-nodejs).
 * Sur Android uniquement : contient runFfmpeg(argsJson) et ffmpegStatus(id).
 */
function getNativeBinding() {
  if (nativeBindingCache !== undefined) return nativeBindingCache;
  nativeBindingCache = null;
  if (!MOBILE) return null;
  try {
    if (typeof process._linkedBinding === 'function') {
      const binding = process._linkedBinding('nativeBridge');
      if (binding && typeof binding.runFfmpeg === 'function' && typeof binding.ffmpegStatus === 'function') {
        nativeBindingCache = binding;
      }
    }
  } catch (e) { /* binding absent : on retombera sur une erreur claire */ }
  return nativeBindingCache;
}

/**
 * Retourne le chemin ffmpeg sur PC, le marqueur FFmpegKit natif sur Android,
 * ou null si rien n'est disponible. Truthy = ffmpeg utilisable (vérification
 * des commandes via `if (!getFfmpegPath())`).
 */
function getFfmpegPath() {
  // 1. Variable d'environnement explicite (PC ou binaire réel fourni)
  try {
    if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
      cachedPath = process.env.FFMPEG_PATH;
      return cachedPath;
    }
  } catch (e) {}

  // 2. Android : FFmpegKit natif, jamais un fichier spawné (EACCES)
  if (MOBILE) {
    if (getNativeBinding()) return NATIVE_FFMPEG;
    console.warn('[ffmpeg-wrapper] FFmpegKit natif non lié sur cet appareil');
    return null;
  }

  // 3. Fallback PC : ffmpeg-static puis ffmpeg en PATH
  if (cachedPath) return cachedPath;
  try {
    const staticMod = require('ffmpeg-static');
    if (staticMod && fs.existsSync(staticMod)) {
      cachedPath = staticMod;
      return cachedPath;
    }
  } catch (e) {}
  cachedPath = 'ffmpeg';
  return cachedPath;
}

/**
 * Démarre une session FFmpegKit native et attend la fin sans bloquer
 * la boucle Node/WhatsApp (polling de l'état de session).
 */
async function runNativeFfmpeg(args, timeoutMs) {
  const binding = getNativeBinding();
  if (!binding) {
    throw new Error('FFmpegKit natif non lié sur cet appareil');
  }

  let start;
  try {
    start = JSON.parse(binding.runFfmpeg(JSON.stringify(args)));
  } catch (e) {
    throw new Error('FFmpegKit : réponse de démarrage invalide');
  }

  if (!start || !start.ok) {
    throw new Error((start && start.error) || 'FFmpegKit : démarrage impossible');
  }

  const id = String(start.id);
  const deadline = Date.now() + Math.max(1000, timeoutMs);

  while (Date.now() < deadline) {
    await sleep(200);

    let status;
    try {
      status = JSON.parse(binding.ffmpegStatus(id));
    } catch (e) {
      continue;
    }

    if (!status || !status.done) continue;

    if (status.success) {
      return status.output || '';
    }

    const message = String(status.error || status.output || '').trim().slice(-350);
    throw new Error(`ffmpeg code ${status.code}: ${message}`);
  }

  throw new Error('ffmpeg timeout');
}

/**
 * Exécute ffmpeg avec les arguments fournis.
 * @param {string[]} args - Arguments ffmpeg (fichier de sortie géré par ffmpeg)
 * @param {number} [timeoutMs=120000] - Délai maximum en ms
 * @returns {Promise<string>} Sortie standard de ffmpeg
 */
async function runFfmpeg(args, timeoutMs = 120000) {
  if (getNativeBinding()) {
    return runNativeFfmpeg(args, timeoutMs);
  }

  const ffmpegPath = getFfmpegPath();
  if (!ffmpegPath) {
    throw new Error('ffmpeg non disponible sur cet appareil');
  }

  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(ffmpegPath, args, { windowsHide: false });
    } catch (err) {
      return reject(new Error('Erreur de lancement de ffmpeg : ' + err.message));
    }

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });

    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (e) {}
      reject(new Error('ffmpeg timeout'));
    }, timeoutMs);

    proc.on('close', code => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(stdout);
      } else {
        const msg = (stderr || stdout || '').trim().slice(-350);
        reject(new Error(`ffmpeg code ${code}: ${msg}`));
      }
    });

    proc.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

module.exports = { runFfmpeg, getFfmpegPath, getNativeBinding, NATIVE_FFMPEG };
