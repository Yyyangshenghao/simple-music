/** 内嵌 API 的全部监听端口（第一个为主端口），由 server-host 启动后写入，窗口创建时注入 preload。 */
let ports: number[] = []

export function setServerPorts(next: number[]): void {
  ports = [...next]
}

/** 窗口 preload 读取的端口参数；未启动多端口时只给主端口。 */
export function serverPortArgs(port: number): string[] {
  const all = ports[0] === port ? ports : [port]
  return [`--simplemusic-server-port=${port}`, `--simplemusic-server-ports=${all.join(',')}`]
}
