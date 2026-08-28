function nlpServiceUrl(): string {
  return process.env.NLP_SERVICE_URL ?? 'http://eve-nlp:24000';
}

export interface NlpResponse {
  title: string;
  date: string;
  time: string;
  location: string;
  confidence: {
    title: boolean;
    date: boolean;
    time: boolean;
    location: boolean;
  };
}

export interface NlpRequest {
  text: string;
  timezone?: string;
  display_name?: string;
}

export async function callNlpService(request: NlpRequest): Promise<NlpResponse> {
  const response = await fetch(`${nlpServiceUrl()}/parse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(2000),
  });

  if (!response.ok) {
    throw new Error(`NLP service returned ${response.status}: ${response.statusText}`);
  }

  return response.json() as Promise<NlpResponse>;
}

export interface NlpHealth {
  ok: boolean;
  url: string;
  detail?: string;
}

/** Boot-time reachability check for the sidecar. Never throws. */
export async function checkNlpService(): Promise<NlpHealth> {
  const url = nlpServiceUrl();
  try {
    const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) {
      return { ok: false, url, detail: `HTTP ${response.status}` };
    }
    return { ok: true, url };
  } catch (err) {
    return { ok: false, url, detail: err instanceof Error ? err.message : String(err) };
  }
}
