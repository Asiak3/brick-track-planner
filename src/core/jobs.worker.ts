// Searches run here so that the page stays responsive.
import { autoClose, closeAll, type CloseAllResult, type AutoCloseOptions, type AutoCloseResult } from './close'
import { generate, type GenerateInput, type GenerateResult } from './generate'
import type { Edit } from './layout'

export interface Jobs {
  generate: { args: [GenerateInput]; result: GenerateResult }
  close: { args: [Edit, AutoCloseOptions, ms: number]; result: AutoCloseResult | null }
  closeAll: { args: [Edit, AutoCloseOptions, turn: number, turns: number]; result: CloseAllResult | null }
}
type Message = { [K in keyof Jobs]: { job: K; args: Jobs[K]['args'] } }[keyof Jobs]

self.onmessage = (e: MessageEvent<Message>) => {
  const m = e.data
  self.postMessage(m.job === 'generate' ? generate(...m.args) : m.job === 'close' ? autoClose(...m.args) : closeAll(...m.args))
}
