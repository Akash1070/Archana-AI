import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import type { ProviderStatus } from '../shared/types.js';

// Load .env if present, never fail if missing (Zero-Key requirement)
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

export const config = {
  port: Number(process.env.PORT || 3000),
  dataDir: path.resolve(process.cwd(), process.env.DATA_DIR || './data'),

  wisprFlowApiKey: (process.env.WISPR_FLOW_API_KEY || '').trim(),
  wisprFlowWsUrl: (
    process.env.WISPR_FLOW_WS_URL || 'wss://platform-api.wisprflow.ai/api/v1/dash/ws'
  ).trim(),

  llmApiKey: (process.env.LLM_API_KEY || '').trim(),
  llmBaseUrl: (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, ''),
  llmModel: (process.env.LLM_MODEL || 'gpt-4o-mini').trim(),

  sarvamApiKey: (process.env.SARVAM_API_KEY || '').trim(),

  telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  telegramChatId: (process.env.TELEGRAM_CHAT_ID || '').trim(),

  smtpHost: (process.env.SMTP_HOST || '').trim(),
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpUser: (process.env.SMTP_USER || '').trim(),
  smtpPass: (process.env.SMTP_PASS || '').trim(),
  ownerEmail: (process.env.OWNER_EMAIL || '').trim(),

  whatsappWebhookUrl: (process.env.WHATSAPP_WEBHOOK_URL || '').trim(),
};

export function getProviderStatus(): ProviderStatus {
  const wisprFlowConfigured = Boolean(config.wisprFlowApiKey);
  const llmConfigured = Boolean(config.llmApiKey);
  const whisperSttConfigured = Boolean(config.llmApiKey);
  const sarvamConfigured = Boolean(config.sarvamApiKey);
  const telegramConfigured = Boolean(config.telegramBotToken);
  const emailConfigured = Boolean(config.smtpHost && config.smtpUser && config.smtpPass);
  const whatsappWebhookConfigured = Boolean(config.whatsappWebhookUrl);

  const modeLabel =
    wisprFlowConfigured || llmConfigured || sarvamConfigured
      ? 'Hybrid Live AI Mode'
      : 'Zero-Key Demo Mode (Neural Voice + Built-in Bharat NLU)';

  return {
    wisprFlowConfigured,
    llmConfigured,
    whisperSttConfigured,
    sarvamConfigured,
    telegramConfigured,
    emailConfigured,
    whatsappWebhookConfigured,
    modeLabel,
  };
}
