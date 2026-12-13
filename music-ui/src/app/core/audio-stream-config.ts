export const AUDIO_STREAM_MAX_RETRIES = 5;
export const AUDIO_STREAM_RETRY_BASE_DELAY_MS = 1000;

export function getAudioStreamRetryDelayMs(retryAttempt: number): number {
  return AUDIO_STREAM_RETRY_BASE_DELAY_MS * Math.pow(2, retryAttempt - 1);
}

export function getAudioStreamReconnectMessage(retryAttempt: number): string {
  return `Reconnecting... (attempt ${retryAttempt}/${AUDIO_STREAM_MAX_RETRIES})`;
}
