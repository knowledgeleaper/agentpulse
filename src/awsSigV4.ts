import { createHash, createHmac } from 'node:crypto';

export interface AwsCredentials { accessKeyId: string; secretAccessKey: string; region: string }
export interface SignedRequest { url: string; headers: Record<string, string>; body: string }

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const hmac = (key: string | Buffer, s: string) => createHmac('sha256', key).update(s).digest();

// AWS Signature Version 4 for a JSON POST, so mail can go out without the AWS SDK
export function signJsonPost(creds: AwsCredentials, service: string, url: string, body: string, now = new Date()): SignedRequest {
  const { host, pathname } = new URL(url);
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${creds.region}/${service}/aws4_request`;
  const signedHeaders = 'content-type;host;x-amz-date';
  const canonical = ['POST', pathname, '', 'content-type:application/json', `host:${host}`, `x-amz-date:${amzDate}`, '', signedHeaders, sha256(body)].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${creds.secretAccessKey}`, day), creds.region), service), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return {
    url,
    body,
    headers: {
      'content-type': 'application/json',
      'x-amz-date': amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}
