import { isProviderParticipating } from '../stores/providers'
import { getQishuiListeningTracks } from './qishui-music-service'
import { initRadioRefill } from './radio-refill'

/** 汽水听歌模式：游客曲库有限，新批次常与队列重复，由 radio-refill 丢掉较早播过的歌。 */
const CONTEXT_PREFIX = 'qishui-radio:'

export function qishuiRadioContext(mode: string): string {
  return `${CONTEXT_PREFIX}${mode}`
}

export function qishuiRadioMode(contextId: unknown): string | null {
  return typeof contextId === 'string' && contextId.startsWith(CONTEXT_PREFIX) ? contextId.slice(CONTEXT_PREFIX.length) : null
}

export function initQishuiRadio(now?: () => number): () => void {
  return initRadioRefill({
    owns: contextId => qishuiRadioMode(contextId) !== null,
    available: () => isProviderParticipating('qishui'),
    load: contextId => getQishuiListeningTracks(qishuiRadioMode(contextId)!),
    now,
  })
}
