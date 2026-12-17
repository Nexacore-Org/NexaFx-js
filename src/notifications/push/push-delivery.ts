export const PUSH_DELIVERY_JOB = 'deliver-push';

export interface PushDeliveryJob {
  userId: string;
  tokenId: string;
  payload: { title: string; body: string; data?: Record<string, string> };
  dedupeKey: string;
}
