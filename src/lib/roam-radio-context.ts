const CONTEXT_PREFIX = 'roam-radio:'

/** 每次开始漫游都是新的语境，迟到的续歌结果不会混进下一场。 */
export function newRoamContext(): string {
  return `${CONTEXT_PREFIX}${crypto.randomUUID()}`
}

export function isRoamContext(contextId: unknown): contextId is string {
  return typeof contextId === 'string' && contextId.startsWith(CONTEXT_PREFIX)
}
