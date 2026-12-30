/*
 * tinyasr in Node, running its WebAssembly build.
 *
 *   pcm (16 kHz mono float)
 *     -> tinylid (with Silero VAD)   picks one language
 *     -> language pack .tzf.gz       loaded into the wasm module on demand
 *     -> tinyasr file API            full-context beam search, piece by piece
 *
 * The language packs are loaded lazily and at most two are kept in memory,
 * because each one costs roughly 100 MiB of wasm memory once loaded.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  LANGUAGE_PACKS,
  SUPPORT_FILES,
  candidateLanguages,
  findPackForLanguage,
} from "./model.js";
import { TinyAsr, cleanText } from "./tinyasr.js";

const SR = 16_000;
const BEAM = 4;
const AUDIO_CHUNK = 5 * SR;
const MAX_LOADED_PACKS = 2;

const VAD_FILE = SUPPORT_FILES.find((file) => file.name.startsWith("silero_vad")).name;
const LID_FILE = SUPPORT_FILES.find((file) => file.name.startsWith("tinylid")).name;

export class EmptyAudioError extends Error {
  constructor(message = "didn't catch any speech") {
    super(message);
    this.name = "EmptyAudioError";
    this.code = "EMPTY_AUDIO";
  }
}

/* ------------------------------------------------------------ audio in -- */

/* Cut the quiet head and tail, then lift a quiet recording towards full
 * scale. A fixed threshold would eat quiet microphones, so the gate follows
 * the clip's own peak. */
export function prepareAudio(pcm) {
  if (!pcm || pcm.length < SR * 0.2) return null;

  let overallPeak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const abs = Math.abs(pcm[i]);
    if (abs > overallPeak) overallPeak = abs;
  }
  if (overallPeak < 0.0008) return null;

  const window = 320; // 20 ms
  const frames = Math.floor(pcm.length / window);
  if (frames < 2) return null;
  const threshold = Math.max(0.0012, Math.min(0.02, overallPeak * 0.03));

  let first = -1;
  let last = -1;
  for (let frame = 0; frame < frames; frame++) {
    let energy = 0;
    const start = frame * window;
    for (let i = 0; i < window; i++) {
      const value = pcm[start + i];
      energy += value * value;
    }
    if (Math.sqrt(energy / window) > threshold) {
      if (first < 0) first = frame;
      last = frame;
    }
  }
  if (first < 0) return null;

  const pad = Math.round(0.15 * SR);
  const start = Math.max(0, first * window - pad);
  const end = Math.min(pcm.length, (last + 1) * window + pad);
  if (end - start < SR * 0.25) return null;

  const out = pcm.slice(start, end);
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const abs = Math.abs(out[i]);
    if (abs > peak) peak = abs;
  }
  if (peak > 0.001) {
    const gain = Math.min(8, 0.92 / peak);
    if (gain > 1.05) {
      for (let i = 0; i < out.length; i++) out[i] *= gain;
    }
  }
  return out;
}

/* Long audio is cut near the quietest moment inside the 20–30 s window.
 * tinyasr's file API now handles long recordings itself; this helper stays
 * exported for callers that still want fixed-size chunks. */
export function chunkRanges(pcm) {
  const cap = 30 * SR;
  if (pcm.length <= cap) return [[0, pcm.length]];

  const out = [];
  let start = 0;
  const window = SR / 10;
  while (pcm.length - start > cap) {
    let bestEnergy = Infinity;
    let bestIndex = start + cap;
    for (let i = start + 20 * SR; i + window <= start + cap; i += window / 2) {
      let energy = 0;
      for (let j = i; j < i + window; j++) energy += pcm[j] * pcm[j];
      if (energy < bestEnergy) {
        bestEnergy = energy;
        bestIndex = i + window / 2;
      }
    }
    out.push([start, bestIndex]);
    start = bestIndex;
  }
  if (pcm.length - start > SR * 0.05) out.push([start, pcm.length]);
  return out;
}

/* ------------------------------------------------------------- recognizer */

export class Recognizer {
  constructor() {
    this.wasm = null;
    this.lid = 0;
    this.vad = null;
    this.modelDir = null;
    this.loaded = new Map();
    this.candidates = candidateLanguages().join(",");
    this.device = "WASM";
    this.loadMs = 0;
    this.warmupMs = 0;
  }

  get ready() {
    return Boolean(this.wasm && this.lid);
  }

  async load({ modelDir, onStatus } = {}) {
    const started = performance.now();
    onStatus?.({ phase: "wasm" });
    const wasm = await TinyAsr.load();
    this.wasm = wasm;
    this.modelDir = modelDir;
    this.candidates = candidateLanguages().join(",");

    onStatus?.({ phase: "vad" });
    const [vadGz, lidGz] = await Promise.all([
      readFile(join(modelDir, VAD_FILE)),
      readFile(join(modelDir, LID_FILE)),
    ]);
    this.vad = new Uint8Array(gunzipSync(vadGz));

    onStatus?.({ phase: "language" });
    this.lid = wasm.loadLid(new Uint8Array(gunzipSync(lidGz)));
    wasm.setLidVad(this.lid, this.vad);

    /* Leave English ready so the first dictation does not pay the model load. */
    const english = LANGUAGE_PACKS.find((pack) => pack.languages.includes("en"));
    if (english) {
      onStatus?.({ phase: "model" });
      await this._loadPack(english);
    }

    this.loadMs = performance.now() - started;
    this.warmupMs = 0;
    onStatus?.({
      phase: "ready",
      device: this.device,
      loadMs: this.loadMs,
      warmupMs: this.warmupMs,
    });
    return this;
  }

  async _loadPack(pack) {
    const cached = this.loaded.get(pack.name);
    if (cached) {
      /* Refresh its place in the LRU order. */
      this.loaded.delete(pack.name);
      this.loaded.set(pack.name, cached);
      return cached;
    }

    while (this.loaded.size >= MAX_LOADED_PACKS) {
      const [name, oldest] = this.loaded.entries().next().value;
      this.wasm.freeModels(oldest.ptr);
      this.loaded.delete(name);
    }

    const compressed = await readFile(join(this.modelDir, pack.name));
    const asr = new Uint8Array(gunzipSync(compressed));
    let ptr;
    try {
      ptr = this.wasm.loadModels({ asr, vad: this.vad });
    } catch (error) {
      throw new Error(`${pack.name}: ${error.message}`);
    }
    const entry = { ptr, pack, languages: this.wasm.modelLanguages(ptr) };
    this.loaded.set(pack.name, entry);
    return entry;
  }

  async transcribe(pcm, { onProgress } = {}) {
    const started = performance.now();
    if (!this.ready) throw new Error("the recognizer is not loaded");
    const prepared = prepareAudio(pcm);
    if (!prepared) throw new EmptyAudioError();

    const detected = this.wasm.lidDetect(this.lid, prepared, this.candidates);
    if (!detected?.language) throw new EmptyAudioError();

    const pack = findPackForLanguage(detected.language);
    if (!pack) throw new Error(`no tinyasr language pack for “${detected.language}”`);

    const entry = await this._loadPack(pack);
    const result = await this.wasm.transcribeFile(entry.ptr, detected.language, prepared, {
      beam: BEAM,
      chunkSamples: AUDIO_CHUNK,
      onProgress: (progress) => {
        onProgress?.({
          done: progress.done,
          of: progress.of,
          text: progress.text,
          encodeMs: 0,
          decodeMs: performance.now() - started,
        });
      },
    });

    const totalMs = performance.now() - started;
    return {
      text: cleanText(result.text),
      language: detected.language,
      languageConfidence: detected.probability,
      pack: pack.name,
      audioSec: prepared.length / SR,
      encodeMs: 0,
      decodeMs: totalMs,
      totalMs,
      chunks: result.chunks,
    };
  }

  dispose() {
    if (!this.wasm) return;
    for (const entry of this.loaded.values()) {
      try {
        this.wasm.freeModels(entry.ptr);
      } catch {}
    }
    this.loaded.clear();
    if (this.lid) {
      try {
        this.wasm.freeLid(this.lid);
      } catch {}
    }
    this.lid = 0;
    this.wasm = null;
  }
}
