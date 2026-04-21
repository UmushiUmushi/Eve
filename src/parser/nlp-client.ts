const NLP_SERVICE_URL = process.env.NLP_SERVICE_URL ?? 'http://eve-nlp:24000';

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
  const response = await fetch(`${NLP_SERVICE_URL}/parse`, {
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
