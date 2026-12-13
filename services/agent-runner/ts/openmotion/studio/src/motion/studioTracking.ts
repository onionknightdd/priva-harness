// Embedded Studio does not collect editor usage or queue telemetry.
export function trackStudioUsage(_event: string, _properties?: Record<string, unknown>): void {}
export async function flushStudioUsage(): Promise<void> {}
