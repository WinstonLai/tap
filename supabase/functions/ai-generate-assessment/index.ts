// Supabase Edge Function: admin-only AI Healthy 365 assessment & sample-data generator.
// Actions:
//   status               {}                                                                 -> { configuredProviders, defaultProvider }
//   generate_variation   { cycleName, variationTheme, modules, difficulty, questionCount?,
//                          provider?, model?, seed?, customInstructions? }                  -> { assessment, validation, anomalies }
//   regenerate_question  { assessmentId, questionId, provider?, model?, instructions? }     -> { question, answerKey, validation }
//   regenerate_data      { assessmentId, seed? }                                            -> { sampleDataFiles, anomalies }
// Deploy: supabase functions deploy ai-generate-assessment
import { LlmTimeoutError } from '../_shared/ai/llmClient.ts';
import { serveAdminJson } from '../_shared/serveAdminJson.ts';
import {
  handleAiStatus,
  handleGenerateVariation,
  handleRegenerateData,
  handleRegenerateQuestion,
  sanitizeErrorMessage,
} from './actions.ts';

serveAdminJson('ai-generate-assessment', async (ctx) => {
  try {
    switch (ctx.body.action) {
      case 'status':
        return handleAiStatus(ctx);
      case 'generate_variation':
        return await handleGenerateVariation(ctx);
      case 'regenerate_question':
        return await handleRegenerateQuestion(ctx);
      case 'regenerate_data':
        return await handleRegenerateData(ctx);
      default:
        return ctx.json({ error: 'Unknown action' }, 400);
    }
  } catch (e) {
    if (e instanceof LlmTimeoutError) {
      const detail = sanitizeErrorMessage(e);
      console.error(`[ai-generate] timeout: ${detail}`);
      return ctx.json(
        {
          error: `AI generation timed out before completing (${detail}). Try fewer questions, switch AI provider/model, or retry.`,
        },
        504,
      );
    }
    console.error(`[ai-generate] error: ${sanitizeErrorMessage(e)}`);
    return ctx.json({ error: sanitizeErrorMessage(e) }, 500);
  }
});
