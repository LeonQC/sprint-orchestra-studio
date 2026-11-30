import { useEffect, useState } from 'react';
import { aiApi } from '../api';
import type { AttachmentAiStatusDto } from '../api';

const POLL_MS = 3000;
// No status row this long after upload means it was never sent to Ask AI (e.g. uploaded before
// status tracking existed), so stop waiting for one.
const QUEUE_GIVE_UP_MS = 15 * 60 * 1000;
// vectorization-service treats a document as stuck after the same 10 minutes (/ingestion/health).
const STUCK_MS = 10 * 60 * 1000;

export interface TrackedAttachment {
  id: number;
  createdAt: string;
}

export type AiStatusTone = 'working' | 'ready' | 'warn' | 'error' | 'muted';

export interface AiStatusView {
  tone: AiStatusTone;
  /** Empty for 'ready': a file Ask AI can read just gets a green dot. */
  label: string;
  /** Longer explanation for the tooltip. */
  detail: string;
}

// The order the worker runs them in (vectorization-service's Stage).
const STAGES = ['fetch', 'parse', 'chunk', 'embed', 'store'];
const STAGE_LABELS: Record<string, string> = {
  fetch: 'downloading the file',
  parse: 'reading the file',
  chunk: 'splitting it into sections',
  embed: 'indexing the sections',
  store: 'saving the index',
};

function ageMs(iso: string | null | undefined, now: number): number {
  if (!iso) return 0;
  return now - new Date(iso).getTime();
}

function seconds(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

const NOT_READ = 'Not read by Ask AI';

export function describeAiStatus(
  attachment: TrackedAttachment, status: AttachmentAiStatusDto | undefined, now: number,
): AiStatusView {
  // Time since upload: what the user has actually been waiting, queue included.
  const waited = seconds(ageMs(attachment.createdAt, now));
  if (!status) {
    if (ageMs(attachment.createdAt, now) > QUEUE_GIVE_UP_MS) {
      return { tone: 'muted', label: NOT_READ, detail: 'Ask AI has no record of processing this file.' };
    }
    return { tone: 'working', label: `Preparing for Ask AI · ${waited}`, detail: 'Waiting for the AI worker to pick this file up.' };
  }
  switch (status.state) {
    case 'in_progress': {
      if (ageMs(status.updatedAt, now) > STUCK_MS) {
        return { tone: 'error', label: 'Ask AI processing stalled', detail: 'No progress for over 10 minutes. Try uploading the file again.' };
      }
      const step = STAGES.indexOf(status.stage ?? '') + 1;
      const stage = STAGE_LABELS[status.stage ?? ''];
      return {
        tone: 'working',
        label: `Preparing for Ask AI · ${waited}`,
        detail: step > 0 ? `Step ${step} of ${STAGES.length}: ${stage}.` : 'Processing.',
      };
    }
    case 'indexed':
      return {
        tone: 'ready',
        label: '',
        detail: `Ask AI can read this file (${status.chunkCount ?? 0} sections).`,
      };
    case 'empty':
      return { tone: 'warn', label: 'No text for Ask AI', detail: 'The file was read, but no text was found in it, so Ask AI cannot use it.' };
    case 'skipped':
      return { tone: 'muted', label: NOT_READ, detail: 'Ask AI skipped this file: its type is not supported, or it is too large to index.' };
    case 'failed':
    default:
      return {
        tone: 'error',
        label: 'Ask AI could not read this file',
        detail: `Processing failed${status.errorType ? ` (${status.errorType})` : ''}. Try uploading it again.`,
      };
  }
}

function isSettled(attachment: TrackedAttachment, status: AttachmentAiStatusDto | undefined, now: number): boolean {
  if (!status) return ageMs(attachment.createdAt, now) > QUEUE_GIVE_UP_MS;
  if (status.state !== 'in_progress') return true;
  return ageMs(status.updatedAt, now) > STUCK_MS;
}

/** Polls Ask AI's processing status for an issue's attachments until every one has settled. */
export function useAttachmentAiStatus(spaceId: number, issueKey: string, attachments: TrackedAttachment[]) {
  const [statuses, setStatuses] = useState<Map<number, AttachmentAiStatusDto>>(new Map());
  const [available, setAvailable] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  // A string key so the effect restarts when attachments are added or removed, not on every render.
  const attachmentsKey = attachments.map((a) => `${a.id}@${a.createdAt}`).join(',');

  useEffect(() => {
    if (!spaceId || !issueKey || attachmentsKey === '') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      try {
        const res = await aiApi.attachmentAiStatus(spaceId, issueKey);
        if (cancelled) return;
        const byId = new Map<number, AttachmentAiStatusDto>();
        for (const row of res.attachments) byId.set(row.attachmentId, row);
        const checkedAt = Date.now();
        setStatuses(byId);
        setAvailable(true);
        setNow(checkedAt);
        let allSettled = true;
        for (const a of attachments) {
          if (!isSettled(a, byId.get(a.id), checkedAt)) allSettled = false;
        }
        if (!allSettled) timer = setTimeout(poll, POLL_MS);
      } catch {
        // Status is a nice-to-have: hide it rather than show an error next to every file.
        if (!cancelled) setAvailable(false);
      }
    }

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // attachmentsKey stands in for `attachments` (a new array every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaceId, issueKey, attachmentsKey]);

  return { statuses, available, now };
}
