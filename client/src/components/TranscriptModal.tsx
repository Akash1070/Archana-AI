import { AlertTriangle, Clock, Globe, X } from 'lucide-react';
import type { CallLogRecord } from '../../../shared/types.js';

interface TranscriptModalProps {
  callLog: CallLogRecord | null;
  onClose: () => void;
}

export function TranscriptModal({ callLog, onClose }: TranscriptModalProps) {
  if (!callLog) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-2xl dark:border-neutral-800 dark:bg-neutral-950">
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4 dark:border-neutral-800">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
                Call Transcript • {callLog.mode === 'owner' ? 'Owner Mode' : 'Customer Call'}
              </h3>
              {callLog.needsAttention && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="h-3 w-3" />
                  Needs attention
                </span>
              )}
            </div>
            <p className="mt-1 font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
              {callLog.id} • {callLog.outcome} • {Math.round(callLog.avgConfidence * 100)}% avg conf
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg border border-transparent p-1.5 text-neutral-500 hover:border-neutral-200 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:border-neutral-800 dark:hover:bg-neutral-900 dark:hover:text-neutral-50"
            aria-label="Close transcript"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 border-b border-neutral-200 bg-neutral-50 px-5 py-3 text-xs sm:grid-cols-3 dark:border-neutral-800 dark:bg-neutral-900/50">
          <div>
            <span className="text-neutral-500">Name:</span>{' '}
            <span className="font-medium text-neutral-900 dark:text-neutral-100">
              {callLog.extractedFields.name || '—'}
            </span>
          </div>
          <div>
            <span className="text-neutral-500">Phone:</span>{' '}
            <span className="font-mono font-medium text-neutral-900 dark:text-neutral-100">
              {callLog.extractedFields.phone || '—'}
            </span>
          </div>
          <div>
            <span className="text-neutral-500">Area:</span>{' '}
            <span className="font-medium text-neutral-900 dark:text-neutral-100">
              {callLog.extractedFields.area || '—'}
            </span>
          </div>
          <div>
            <span className="text-neutral-500">Problem:</span>{' '}
            <span className="font-medium text-neutral-900 dark:text-neutral-100">
              {callLog.extractedFields.problem || '—'}
            </span>
          </div>
          <div>
            <span className="text-neutral-500">Slot:</span>{' '}
            <span className="font-mono font-medium text-neutral-900 dark:text-neutral-100">
              {callLog.extractedFields.day
                ? `${callLog.extractedFields.day} ${callLog.extractedFields.time || ''}`
                : '—'}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Globe className="h-3.5 w-3.5 text-neutral-400" />
            <span className="font-mono uppercase text-neutral-900 dark:text-neutral-100">
              {callLog.detectedLanguages.join(', ')}
            </span>
          </div>
        </div>

        {callLog.summary && (
          <div className="border-b border-emerald-500/20 bg-emerald-500/5 px-5 py-2.5 text-xs text-neutral-800 dark:text-neutral-200">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              Summary:{' '}
            </span>
            {callLog.summary}
          </div>
        )}

        {callLog.attentionReason && (
          <div className="border-b border-amber-500/30 bg-amber-500/10 px-5 py-2 text-xs text-amber-700 dark:text-amber-300">
            <strong>Attention:</strong> {callLog.attentionReason}
          </div>
        )}

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {callLog.transcript.map((turn) => {
            const isBot = turn.speaker === 'archana';
            return (
              <div key={turn.id} className={`flex flex-col ${isBot ? 'items-start' : 'items-end'}`}>
                <div
                  className={`max-w-[85%] rounded-xl border px-3.5 py-2.5 text-sm ${
                    isBot
                      ? 'border-neutral-200 bg-neutral-50 text-neutral-900 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100'
                      : 'border-neutral-900 bg-neutral-900 text-white dark:border-neutral-200 dark:bg-neutral-100 dark:text-neutral-950'
                  }`}
                >
                  <p>{turn.text}</p>
                </div>
                <div className="mt-1 flex items-center gap-2 font-mono text-[10px] text-neutral-500">
                  <span className="uppercase">{turn.speaker}</span>
                  <span>• {turn.language.toUpperCase()}</span>
                  {!isBot && <span>• {Math.round(turn.confidence * 100)}%</span>}
                  {turn.latencyMs !== undefined && (
                    <span className="inline-flex items-center gap-0.5">
                      <Clock className="h-2.5 w-2.5" /> {turn.latencyMs}ms
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
