/*
 * Thin binding to the tinyasr C API, compiled to WebAssembly. The module
 * keeps its own linear memory; every pointer handed to the library points
 * into that memory and is allocated with tinyasr_alloc / tinylid_alloc.
 *
 * Results from the C API are UTF-8 JSON copied out before the next call.
 * The module is synchronous; transcribeFile yields between chunks so the
 * service process stays responsive.
 */

import { readFile } from "node:fs/promises";

const ASSETS = new URL("../assets/", import.meta.url);
const WASM_FILES = ["tinyasr-relaxed.wasm", "tinyasr.wasm"];
const decoder = new TextDecoder();
const encoder = new TextEncoder();

export function joinWords(words) {
  let text = "";
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const part = word?.text ?? "";
    if (i === 0) text = part;
    else if (word?.join) text += part;
    else text += ` ${part}`;
  }
  return text;
}

export function cleanText(text) {
  return text.replace(/\s+/g, " ").trim();
}

export class TinyAsr {
  constructor(exports) {
    this.ex = exports;
  }

  static async load() {
    let failure = null;
    for (const name of WASM_FILES) {
      try {
        const bytes = await readFile(new URL(name, ASSETS));
        const module = new WebAssembly.Module(bytes);
        const instance = new WebAssembly.Instance(module, {
          env: { now: () => performance.now() / 1000 },
        });
        return new TinyAsr(instance.exports);
      } catch (error) {
        failure = error;
      }
    }
    throw new Error(`could not load the tinyasr WebAssembly module: ${failure?.message ?? failure}`);
  }

  version() {
    return this.ex.tinyasr_version();
  }

  /* -------------------------------------------------------------- memory -- */

  _alloc(bytes, alloc = "tinyasr") {
    const length = bytes.length;
    const ptr = this.ex[`${alloc}_alloc`](length);
    if (!ptr) throw new Error("tinyasr ran out of memory");
    new Uint8Array(this.ex.memory.buffer, ptr, length).set(bytes);
    return { ptr, length };
  }

  _allocString(text, alloc = "tinyasr") {
    const bytes = encoder.encode(`${text}\0`);
    return this._alloc(bytes, alloc);
  }

  _dealloc(ref, alloc = "tinyasr") {
    this.ex[`${alloc}_dealloc`](ref.ptr, ref.length);
  }

  _readString(ptr) {
    if (!ptr) return null;
    const bytes = new Uint8Array(this.ex.memory.buffer);
    let end = ptr;
    while (bytes[end]) end++;
    return decoder.decode(bytes.subarray(ptr, end));
  }

  /* ------------------------------------------------------- models and VAD -- */

  loadModels({ asr, vad }) {
    const asrRef = this._alloc(asr);
    const vadRef = this._alloc(vad);
    const errPtr = this.ex.tinyasr_alloc(512);
    try {
      new Uint8Array(this.ex.memory.buffer, errPtr, 1)[0] = 0;
      const models = this.ex.tinyasr_load(asrRef.ptr, asrRef.length, vadRef.ptr, vadRef.length, errPtr, 512);
      if (!models) {
        throw new Error(this._readString(errPtr) || "the model file could not be loaded");
      }
      return models;
    } finally {
      this._dealloc(asrRef);
      this._dealloc(vadRef);
      this.ex.tinyasr_dealloc(errPtr, 512);
    }
  }

  freeModels(models) {
    if (models) this.ex.tinyasr_free(models);
  }

  modelLanguages(models) {
    const count = this.ex.tinyasr_lang_count(models);
    const languages = [];
    for (let i = 0; i < count; i++) languages.push(this._readString(this.ex.tinyasr_lang(models, i)));
    return languages;
  }

  /* --------------------------------------------------------- language ID -- */

  loadLid(bytes) {
    const ref = this._alloc(bytes, "tinylid");
    try {
      const lid = this.ex.tinylid_load(ref.ptr, ref.length);
      if (!lid) throw new Error("the language identification model could not be loaded");
      return lid;
    } finally {
      this._dealloc(ref, "tinylid");
    }
  }

  freeLid(lid) {
    if (lid) this.ex.tinylid_free(lid);
  }

  setLidVad(lid, vad) {
    const ref = this._alloc(vad, "tinylid");
    try {
      const rc = this.ex.tinylid_set_vad(lid, ref.ptr, ref.length);
      if (rc !== 0) throw new Error("the voice activity model could not be loaded");
    } finally {
      this._dealloc(ref, "tinylid");
    }
  }

  lidDetect(lid, pcm, candidates) {
    const audioPtr = this.ex.tinylid_alloc(pcm.length * 4);
    const langRef = this._allocString(candidates, "tinylid");
    const outPtr = this.ex.tinylid_alloc(32);
    const pPtr = this.ex.tinylid_alloc(4);
    try {
      new Float32Array(this.ex.memory.buffer, audioPtr, pcm.length).set(pcm);
      new Uint8Array(this.ex.memory.buffer, outPtr, 1)[0] = 0;
      const rc = this.ex.tinylid_detect(lid, audioPtr, pcm.length, langRef.ptr, outPtr, 32, pPtr);
      if (rc !== 1) return null;
      return {
        language: this._readString(outPtr),
        probability: new Float32Array(this.ex.memory.buffer, pPtr, 1)[0],
      };
    } finally {
      this.ex.tinylid_dealloc(audioPtr, pcm.length * 4);
      this._dealloc(langRef, "tinylid");
      this.ex.tinylid_dealloc(outPtr, 32);
      this.ex.tinylid_dealloc(pPtr, 4);
    }
  }

  /* -------------------------------------------------------- transcription -- */

  /* Feed a finished recording through tinyasr's file API and return the
   * joined words. `onProgress` runs after every chunk and at the end. */
  async transcribeFile(models, language, pcm, { beam = 0, chunkSamples = 80_000, onProgress } = {}) {
    const langRef = this._allocString(language);
    const errPtr = this.ex.tinyasr_alloc(512);
    let file = 0;
    try {
      new Uint8Array(this.ex.memory.buffer, errPtr, 1)[0] = 0;
      file = this.ex.tinyasr_file_new(models, langRef.ptr, beam, errPtr, 512);
      if (!file) {
        throw new Error(this._readString(errPtr) || "tinyasr could not start transcription");
      }
    } finally {
      this._dealloc(langRef);
      this.ex.tinyasr_dealloc(errPtr, 512);
    }

    const words = [];
    const totalChunks = Math.max(1, Math.ceil(pcm.length / chunkSamples));
    let done = 0;

    const drain = () => {
      for (let ptr; (ptr = this.ex.tinyasr_file_next(file)); ) {
        const json = this._readString(ptr);
        if (!json) continue;
        let piece;
        try {
          piece = JSON.parse(json);
        } catch (error) {
          throw new Error(`tinyasr returned invalid JSON: ${error.message}`);
        }
        for (const word of piece) words.push(word);
      }
    };

    try {
      for (let offset = 0; offset < pcm.length; offset += chunkSamples) {
        const chunk = pcm.subarray(offset, Math.min(offset + chunkSamples, pcm.length));
        const ptr = this.ex.tinyasr_alloc(chunk.length * 4);
        try {
          new Float32Array(this.ex.memory.buffer, ptr, chunk.length).set(chunk);
          this.ex.tinyasr_file_push(file, ptr, chunk.length);
        } finally {
          this.ex.tinyasr_dealloc(ptr, chunk.length * 4);
        }
        drain();
        done++;
        onProgress?.({
          done,
          of: totalChunks,
          text: cleanText(joinWords(words)),
          position: this.ex.tinyasr_file_position(file),
        });
        await new Promise((resolve) => setImmediate(resolve));
      }

      this.ex.tinyasr_file_finish(file);
      drain();
      onProgress?.({
        done: totalChunks,
        of: totalChunks,
        text: cleanText(joinWords(words)),
        position: this.ex.tinyasr_file_position(file),
      });
      return { text: cleanText(joinWords(words)), words, chunks: totalChunks };
    } finally {
      this.ex.tinyasr_file_free(file);
    }
  }
}
