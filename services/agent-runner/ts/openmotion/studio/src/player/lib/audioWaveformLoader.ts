import { studioApiFetch } from "../../utils/studioApiFetch";

export class UnavailableAudioError extends Error {}

// Always use the local worker. Decoding a long source with AudioContext
// materializes all PCM samples even if the timeline only shows a few seconds.
export async function loadWaveform(url: string | undefined, signal: AbortSignal): Promise<number[]> {
  if (!url) throw new UnavailableAudioError("No local waveform source");
  const response = await studioApiFetch(url, { signal });
  if (response.status === 404 || response.status === 410) throw new UnavailableAudioError(`Waveform request failed (${response.status})`);
  if (!response.ok) throw new Error(`Waveform request failed (${response.status})`);
  const data: unknown = await response.json();
  if (
    typeof data !== "object" ||
    data === null ||
    !("peaks" in data) ||
    !Array.isArray(data.peaks) ||
    !data.peaks.every((peak) => typeof peak === "number")
  ) {
    throw new Error("Invalid waveform response");
  }
  return data.peaks;
}
