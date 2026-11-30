import { api } from './client';

export interface IssueAttachmentDto {
  id: number;
  issueId: number;
  uploaderId: number | null;
  uploaderName: string | null;
  originalFilename: string;
  contentType: string | null;
  sizeBytes: number;
  createdAt: string;
  listInAttachmentPanel?: boolean;
}

let limitsRequest: Promise<{ maxFileBytes: number }> | null = null;

export const attachmentApi = {
  /** The server's upload limit. Fetched once per page load; it only changes with a redeploy. */
  getLimits: () => {
    if (!limitsRequest) {
      limitsRequest = api.get<{ maxFileBytes: number }>('/api/attachments/limits').catch((err) => {
        limitsRequest = null;
        throw err;
      });
    }
    return limitsRequest;
  },
  getByIssue: (issueId: number) =>
    api.get<IssueAttachmentDto[]>(`/api/issues/${issueId}/attachments`),
  upload: (
    issueId: number,
    file: File,
    options?: { embedded?: boolean; onProgress?: (loaded: number, total: number) => void },
  ) => {
    const formData = new FormData();
    formData.append('file', file);
    const q = options?.embedded ? '?embedded=true' : '';
    const path = `/api/issues/${issueId}/attachments${q}`;
    if (options?.onProgress) {
      return api.postFormWithProgress<IssueAttachmentDto>(path, formData, options.onProgress);
    }
    return api.postForm<IssueAttachmentDto>(path, formData);
  },
  download: (issueId: number, attachmentId: number) =>
    api.getBlob(`/api/issues/${issueId}/attachments/${attachmentId}/download`),
  delete: (issueId: number, attachmentId: number) =>
    api.delete<void>(`/api/issues/${issueId}/attachments/${attachmentId}`),
};
