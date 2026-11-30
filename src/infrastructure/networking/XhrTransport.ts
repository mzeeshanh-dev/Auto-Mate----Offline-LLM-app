/**
 * HTTP transport over XMLHttpRequest. React Native's fetch does not stream
 * response bodies, but XHR delivers the growing responseText through
 * onprogress, which is what server-sent events need.
 */
import {
  RATE_HEADERS,
  type HttpResponse,
  type HttpTransport,
} from '../../modules/cloud/GroqClient';

const TIMEOUT_MS = 60_000;

function collectHeaders(xhr: XMLHttpRequest): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const name of RATE_HEADERS) {
    const value = xhr.getResponseHeader(name);
    if (value !== null) {
      out[name] = value;
    }
  }
  return out;
}

function request(
  method: 'GET' | 'POST',
  url: string,
  headers: Record<string, string>,
  body: string | null,
  onText?: (text: string) => void,
  signal?: { aborted: boolean; onAbort?: () => void },
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.timeout = TIMEOUT_MS;
    xhr.withCredentials = false;
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }
    if (onText) {
      xhr.onprogress = () => {
        if (xhr.status === 200) {
          onText(xhr.responseText);
        }
      };
    }
    xhr.onload = () =>
      resolve({ status: xhr.status, headers: collectHeaders(xhr), text: xhr.responseText ?? '' });
    xhr.onerror = () => reject(new Error('network error'));
    xhr.ontimeout = () => reject(new Error('timeout'));
    xhr.onabort = () => reject(new Error('aborted'));
    if (signal) {
      signal.onAbort = () => xhr.abort();
      if (signal.aborted) {
        xhr.abort();
        return;
      }
    }
    xhr.send(body);
  });
}

export const xhrTransport: HttpTransport = {
  post: (url, headers, body, onText, signal) => request('POST', url, headers, body, onText, signal),
  get: (url, headers) => request('GET', url, headers, null),
};
