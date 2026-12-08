export const key = process.env.TWELVELABS_API_KEY;
export const index = process.env.TWELVELABS_INDEX_ID;
export const indexPath = `/indexes/${encodeURIComponent(index || '')}`;
export const skuField = sku => 'sku_' + Buffer.from(sku.toUpperCase()).toString('hex');

export async function twelve(path, options = {}) {
  const response = await fetch('https://api.twelvelabs.io/v1.3' + path, {
    ...options,
    headers: { 'x-api-key': key, ...options.headers },
    signal: AbortSignal.timeout(options.timeout || 30000)
  });
  const raw = await response.text();
  let body;
  try { body = JSON.parse(raw); } catch { body = {}; }
  if (!response.ok) {
    const message = body.message || body.code || 'Request failed';
    throw Object.assign(new Error(`TwelveLabs (${response.status}): ${message}`), {
      status: response.status, retryAfter: response.headers.get('retry-after')
    });
  }
  return body;
}

export const jsonBody = value => ({
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(value)
});
