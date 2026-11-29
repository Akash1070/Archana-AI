import { DialogueCore } from '../shared/dialogueCore.js';
import type { StorePort } from '../shared/seed.js';
import { tryLlmEnhanceExtraction } from './nluEngine.js';
import { dispatchOwnerNotifications } from './notifier.js';

export type { ActiveCallSession, TurnResponse } from '../shared/dialogueCore.js';

export class DialogueManager extends DialogueCore {
  constructor(store: StorePort, onEvent?: (event: string, data: unknown) => void) {
    super(store, dispatchOwnerNotifications, tryLlmEnhanceExtraction, onEvent);
  }
}
