declare module '*?url' {
  const url: string
  export default url
}

declare module '*?worker&inline' {
  const WorkerConstructor: new () => Worker
  export default WorkerConstructor
}

declare module '*.wasm?base64' {
  /** 由 electron.vite.config.ts 的 inlineWasm 内联 */
  const data: string
  export default data
}
