import 'dotenv/config';
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = 3000;
const REDIRECT_URI = `http://localhost:${PORT}/oauth2callback`;
const SCOPE = 'https://www.googleapis.com/auth/business.manage';
const OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ACCOUNTS_API_URL = 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts';

function isPlaceholder(value) {
  return !value || value.startsWith('your_');
}

function validateOAuthEnv() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();

  if (isPlaceholder(clientId) || isPlaceholder(clientSecret)) {
    console.error(
      '[ERROR] Please set valid GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET values in your .env file before running auth-setup.js.'
    );
    process.exit(1);
  }

  return { clientId, clientSecret };
}

function buildAuthUrl(clientId, state) {
  const url = new URL(OAUTH_AUTH_URL);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', REDIRECT_URI);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', SCOPE);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', state);
  return url.toString();
}

async function exchangeCodeForTokens({ code, clientId, clientSecret }) {
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: REDIRECT_URI,
    grant_type: 'authorization_code',
  });

  const response = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(
      `Token exchange failed (${response.status}): ${JSON.stringify(data)}`
    );
  }

  return data;
}

async function fetchFirstAccountName(accessToken) {
  const response = await fetch(ACCOUNTS_API_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(
      `Failed to fetch GBP accounts (${response.status}): ${JSON.stringify(data)}`
    );
  }

  const accounts = data.accounts ?? [];
  if (accounts.length === 0) {
    throw new Error(
      'No Google Business Profile accounts were returned for this Google user.'
    );
  }

  return {
    accountName: accounts[0].name,
    accountDisplayName: accounts[0].accountName || accounts[0].name,
  };
}

function renderHtml(title, message) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${title}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 600px; margin: 4rem auto; padding: 0 1rem; color: #1f2937; }
    .card { border: 1px solid #e5e7eb; border-radius: 10px; padding: 1.5rem; background: #f9fafb; }
    h1 { margin-top: 0; font-size: 1.25rem; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${title}</h1>
    <p>${message}</p>
  </div>
</body>
</html>`;
}

function shutdownServer(server, exitCode = 0) {
  server.close(() => {
    process.exit(exitCode);
  });
  server.closeAllConnections?.();
}

const { clientId, clientSecret } = validateOAuthEnv();
const expectedState = crypto.randomBytes(16).toString('hex');

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (requestUrl.pathname !== '/oauth2callback') {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found. Waiting for /oauth2callback.');
    return;
  }

  const oauthError = requestUrl.searchParams.get('error');
  if (oauthError) {
    console.error(`[ERROR] Google OAuth returned an error: ${oauthError}`);
    res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      renderHtml(
        'Authorization Failed',
        `Google returned an error: ${oauthError}. Check your terminal for details.`
      )
    );
    shutdownServer(server, 1);
    return;
  }

  const returnedState = requestUrl.searchParams.get('state');
  const code = requestUrl.searchParams.get('code');

  if (!code || returnedState !== expectedState) {
    console.error('[ERROR] Invalid OAuth callback state or missing authorization code.');
    res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      renderHtml(
        'Invalid Callback',
        'Missing authorization code or invalid state parameter. Please restart auth-setup.js.'
      )
    );
    shutdownServer(server, 1);
    return;
  }

  try {
    console.log('Exchanging authorization code for tokens...');
    const tokens = await exchangeCodeForTokens({ code, clientId, clientSecret });

    if (!tokens.refresh_token) {
      throw new Error(
        'No refresh_token returned. Revoke app access in your Google Account permissions and re-run with prompt=consent.'
      );
    }

    console.log('\nOAuth token exchange succeeded! Save your refresh token:');
    console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}\n`);

    console.log('Fetching Google Business Profile account ID...');
    try {
      const { accountName, accountDisplayName } = await fetchFirstAccountName(
        tokens.access_token
      );

      console.log('\nAuthorization successful!');
      console.log(`Account found: ${accountDisplayName} (${accountName})`);
      console.log('\nPaste these lines into your .env file:\n');
      console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`);
      console.log(`GBP_ACCOUNT_ID=${accountName}`);
      console.log('');

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderHtml(
          'OAuth Setup Complete',
          'Credentials have been printed in your terminal. You may close this tab and update your .env file.'
        )
      );
      shutdownServer(server, 0);
    } catch (accountError) {
      console.error('[ERROR]', accountError.message);

      if (accountError.message.includes('"quota_limit_value":"0"')) {
        console.error(
          '\n[ACTION REQUIRED] Google Cloud sets Business Profile API quotas to 0 by default until the project is approved.'
        );
        console.error(
          '1. Save GOOGLE_REFRESH_TOKEN above into your .env file.'
        );
        console.error(
          '2. Apply for Google Business Profile API access: https://developers.google.com/my-business/content/prereqs#request-access'
        );
        console.error(
          '3. After Google approves your project (quota changes from 0), re-run "npm run auth" to fetch GBP_ACCOUNT_ID.\n'
        );
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderHtml(
          'Partial Setup — Action Required',
          'Your GOOGLE_REFRESH_TOKEN was printed in the terminal, but fetching GBP_ACCOUNT_ID failed (API quota/approval needed). Check your terminal for details.'
        )
      );
      shutdownServer(server, 1);
    }
  } catch (error) {
    console.error('[ERROR]', error.message);
    res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      renderHtml(
        'Setup Error',
        'Failed to complete OAuth setup. Check your terminal logs for details.'
      )
    );
    shutdownServer(server, 1);
  }
});

server.listen(PORT, 'localhost', () => {
  const authUrl = buildAuthUrl(clientId, expectedState);
  console.log(`OAuth callback listener running at ${REDIRECT_URI}`);
  console.log('\nOpen this URL in your browser to authorize access:\n');
  console.log(authUrl);
  console.log('\nWaiting for Google OAuth callback...\n');
});
