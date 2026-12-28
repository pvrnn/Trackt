export const openCodeDeepSeek = {
  baseUrl: 'https://opencode.ai/inference/openai/v1',
  model: 'deepseek-v4.1-flash',
  jsonMode: 'json_object',
  extraBody: { thinking: { type: 'disabled' } },
} as const;
