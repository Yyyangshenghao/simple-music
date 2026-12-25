import wasmData from './chorus.wasm?base64'

/** 高潮分析 Worker：收到整首音频文件的字节，回复起止与全长（秒）；认不出时回复 null。源码在 wasm/chorus。 */
export type AnalyzeResponse = { start: number; end: number; seconds: number } | null

interface ChorusExports {
  memory: WebAssembly.Memory
  alloc(length: number): number
  analyze(pointer: number, length: number): number
}

async function analyze(data: ArrayBuffer): Promise<AnalyzeResponse> {
  const bytes = Uint8Array.from(atob(wasmData), char => char.charCodeAt(0))
  const { instance } = await WebAssembly.instantiate(bytes)
  const wasm = instance.exports as unknown as ChorusExports
  const pointer = wasm.alloc(data.byteLength)
  new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(new Uint8Array(data))
  const result = wasm.analyze(pointer, data.byteLength)
  if (!result) return null
  const [start, end, seconds] = new Float32Array(wasm.memory.buffer, result, 3)
  return { start, end, seconds }
}

self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
  // 坏文件会让 wasm 中止，按认不出处理。
  void analyze(event.data).catch(() => null).then(result => self.postMessage(result))
}
