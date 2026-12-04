import type { TeamId } from '@/lib/live/teams'

/**
 * Which open-source model does which job. All of them are open-weight models
 * hosted on Cloudflare Workers AI and run on its free daily allocation
 * (10,000 neurons); the relay (workers/mail-relay) keeps the same list and
 * falls back to its default model when one is unavailable.
 *
 * Chosen 2026-11 from the Workers AI catalog. Left out on purpose: Kimi, GLM
 * and DeepSeek V4 (need a paid plan), Qwen3 30B (retired 2026-11-20).
 */

export type ModelDef = {
  id: string
  /** short name shown in Kero Office */
  name: string
  good: string
}

export const MODELS = {
  llama: { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', name: 'Llama 3.3 70B', good: '稳定的通用模型，JSON 输出可靠' },
  gemma: { id: '@cf/google/gemma-4-26b-a4b-it', name: 'Gemma 4 26B', good: '便宜、256k 长上下文、能看图，适合大量阅读和汇总' },
  oss: { id: '@cf/openai/gpt-oss-120b', name: 'gpt-oss 120B', good: '会推理，适合日期、数字、因果分析' },
  ossMini: { id: '@cf/openai/gpt-oss-20b', name: 'gpt-oss 20B', good: '小号推理模型，便宜' },
  coder: { id: '@cf/qwen/qwen2.5-coder-32b-instruct', name: 'Qwen2.5 Coder 32B', good: '专门读写代码、日志和报错' },
  scout: { id: '@cf/meta/llama-4-scout-17b-16e-instruct', name: 'Llama 4 Scout', good: '多模态，看截图和照片' },
} as const satisfies Record<string, ModelDef>

/** The model each animal thinks with when Jason hands it a task. */
export const TEAM_MODEL: Record<TeamId, ModelDef> = {
  mail: MODELS.gemma, // reads the most mail: long context, cheapest per token
  boss: MODELS.oss, // the manager: weighs what needs Jason
  ops: MODELS.coder, // sync errors, logs, alerts
  art: MODELS.gemma, // light chat about the art for now
  biz: MODELS.oss, // judges leads
  school: MODELS.oss, // deadlines and dates: needs to reason, not just summarise
  home: MODELS.gemma, // light chores now; can look at camera / device pictures later
  lock: MODELS.oss, // user feedback, crashes, revenue: analysis
  dev: MODELS.coder, // CI output, stack traces, issue drafts
  money: MODELS.oss, // amounts and due dates must be right
}

/**
 * Mail labelling and summaries (Muse) stay on the model that has been doing
 * them: it runs on every new mail and its JSON output is proven. Gemma 4
 * would cost about a quarter as much; switch only after trying it on real mail.
 */
export const MAIL_MODEL: ModelDef = MODELS.llama

export const modelName = (id?: string | null): string | null => {
  if (!id) return null
  const hit = Object.values(MODELS).find((m) => m.id === id)
  return hit ? hit.name : (id.split('/').pop() ?? id)
}
