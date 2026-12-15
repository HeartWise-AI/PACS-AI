import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const recipesRoot = path.join(repoRoot, 'platform/app/.recipes');

const recipes = ['Nginx-Dcm4chee-Keycloak', 'Nginx-Orthanc-Keycloak'].map(name => ({
  name,
  dir: path.join(recipesRoot, name),
  realmPath: path.join(recipesRoot, name, 'config/ohif-keycloak-realm.json'),
  composePath: path.join(recipesRoot, name, 'docker-compose.yml'),
  nginxPath: path.join(recipesRoot, name, 'config/nginx.conf'),
  proxyConfigPath: path.join(recipesRoot, name, 'config/oauth2-proxy.cfg'),
  dockerfilePath: path.join(recipesRoot, name, 'dockerfile'),
}));

const KEYCLOAK_VERSION = '24.0.5';

function loadRealm(recipe) {
  return JSON.parse(fs.readFileSync(recipe.realmPath, 'utf8'));
}

function serviceBlock(composeText, serviceName) {
  const lines = composeText.split('\n');
  const start = lines.findIndex(line => line === `  ${serviceName}:`);
  assert.notEqual(start, -1, `compose file has no ${serviceName} service`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^  [A-Za-z0-9_]+:\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

function importTargetBasename(keycloakBlock) {
  const match = keycloakBlock.match(
    /\/opt\/keycloak\/data\/import\/([A-Za-z0-9._-]+\.json)/
  );
  assert.ok(match, 'keycloak service does not mount a realm file into data/import');
  return match[1];
}

function publishedHostPorts(keycloakBlock) {
  const lines = keycloakBlock.split('\n');
  const portsAt = lines.findIndex(line => /^    ports:\s*$/.test(line));
  if (portsAt === -1) {
    return [];
  }
  const ports = [];
  for (let i = portsAt + 1; i < lines.length; i++) {
    if (!/^      -\s+/.test(lines[i])) {
      break;
    }
    ports.push(lines[i].replace(/^      -\s+/, '').replace(/['"]/g, '').trim());
  }
  return ports;
}

function nginxAuthLocations(nginxText) {
  const locations = [];
  const re = /location\s+([^{\s]+)\s*\{/g;
  let match;
  while ((match = re.exec(nginxText))) {
    const start = match.index + match[0].length;
    let depth = 1;
    let i = start;
    while (i < nginxText.length && depth > 0) {
      if (nginxText[i] === '{') depth += 1;
      else if (nginxText[i] === '}') depth -= 1;
      i += 1;
    }
    const body = nginxText.slice(start, i - 1);
    const auth = body.match(/auth_request\s+([^;]+);/);
    if (!auth) continue;
    const target = auth[1].trim();
    const query = target.includes('?') ? target.slice(target.indexOf('?') + 1) : '';
    const params = new URLSearchParams(query);
    locations.push({
      location: match[1],
      allowedGroups: (params.get('allowed_groups') || '')
        .split(',')
        .map(group => group.trim())
        .filter(Boolean),
    });
  }
  return locations;
}

function storedPasswordMaterial(realm) {
  const found = [];
  for (const user of realm.users || []) {
    if (user.enabled === false) continue;
    for (const credential of user.credentials || []) {
      if (credential.type !== 'password') continue;
      if (credential.secretData || credential.credentialData) {
        found.push({ username: user.username, kind: 'hash' });
      }
      if (typeof credential.value === 'string' && credential.value.length > 0) {
        if (!/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(credential.value)) {
          found.push({ username: user.username, kind: 'value' });
        }
      }
    }
  }
  return found;
}

function passwordCandidates(realm) {
  const candidates = [];
  for (const user of realm.users || []) {
    if (user.enabled === false) continue;
    for (const credential of user.credentials || []) {
      if (credential.type !== 'password' || typeof credential.value !== 'string') continue;
      if (credential.value.length === 0) continue;
      candidates.push({
        username: user.username,
        password: credential.value,
        groups: user.groups || [],
      });
    }
  }
  return candidates;
}

function viewerClient(realm) {
  const client = (realm.clients || []).find(item => item.clientId === 'ohif_viewer');
  assert.ok(client, 'realm has no ohif_viewer client');
  assert.equal(client.standardFlowEnabled, true);
  assert.ok(client.redirectUris && client.redirectUris.length > 0);
  return client;
}

function groupsClaimName(proxyConfig) {
  const match = proxyConfig.match(/^\s*oidc_groups_claim\s*=\s*"([^"]*)"/m);
  return match ? match[1] : 'groups';
}

function storeCookies(jar, response) {
  const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  for (const cookie of cookies) {
    const pair = cookie.split(';', 1)[0];
    const eq = pair.indexOf('=');
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

function cookieHeader(jar) {
  if (jar.size === 0) return {};
  return { cookie: [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ') };
}

function decodeHtml(value) {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function loginFormAction(html) {
  const form = html.match(/<form\b[^>]*\bid=["']kc-form-login["'][^>]*>/i) || html.match(/<form\b[^>]*method=["']post["'][^>]*>/i);
  if (!form) return null;
  const action = form[0].match(/\baction=["']([^"']+)["']/i);
  return action ? decodeHtml(action[1]) : null;
}

async function browserLogin(baseUrl, { realm, clientId, redirectUri, username, password }) {
  const jar = new Map();
  const auth = new URL(`${baseUrl}/realms/${encodeURIComponent(realm)}/protocol/openid-connect/auth`);
  auth.searchParams.set('client_id', clientId);
  auth.searchParams.set('redirect_uri', redirectUri);
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('scope', 'openid');
  auth.searchParams.set('response_mode', 'query');
  auth.searchParams.set('state', 'recipe-test');

  let url = auth.toString();
  let pageUrl = url;
  let html = '';
  for (let hop = 0; hop < 8; hop++) {
    const response = await fetch(url, { redirect: 'manual', headers: cookieHeader(jar) });
    storeCookies(jar, response);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error('authorization redirect is missing a location');
      const next = new URL(location, url);
      if (next.searchParams.has('code')) {
        return { accepted: true, code: next.searchParams.get('code') };
      }
      url = next.toString();
      pageUrl = url;
      continue;
    }
    html = await response.text();
    pageUrl = url;
    break;
  }

  const action = loginFormAction(html);
  if (!action) {
    throw new Error('Keycloak did not return the browser username/password form');
  }

  const posted = await fetch(new URL(action, pageUrl), {
    method: 'POST',
    redirect: 'manual',
    headers: {
      ...cookieHeader(jar),
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ username, password, credentialId: '' }),
  });
  storeCookies(jar, posted);

  let status = posted.status;
  let location = posted.headers.get('location');
  let current = pageUrl;
  for (let hop = 0; hop < 6 && status >= 300 && status < 400 && location; hop++) {
    const next = new URL(location, current);
    if (next.searchParams.has('code')) {
      return { accepted: true, code: next.searchParams.get('code') };
    }
    const followed = await fetch(next, { redirect: 'manual', headers: cookieHeader(jar) });
    storeCookies(jar, followed);
    status = followed.status;
    location = followed.headers.get('location');
    current = next.toString();
  }
  return { accepted: false };
}

async function groupsFromAuthorizationCode(baseUrl, { realm, clientId, clientSecret, redirectUri, code, claim }) {
  const response = await fetch(`${baseUrl}/realms/${encodeURIComponent(realm)}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });
  if (!response.ok) {
    return { exchanged: false, status: response.status, groups: [] };
  }
  const token = await response.json();
  const idToken = token.id_token;
  if (typeof idToken !== 'string' || idToken.split('.').length < 2) {
    return { exchanged: false, status: response.status, groups: [] };
  }
  const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
  const value = payload[claim];
  const groups = Array.isArray(value) ? value.map(String) : value == null ? [] : [String(value)];
  return { exchanged: true, status: response.status, groups };
}

function sessionAllows(location, groups) {
  if (location.allowedGroups.length === 0) return true;
  return groups.some(group => location.allowedGroups.includes(group));
}

async function passwordGrantAccepted(baseUrl, realm, username, password) {
  const response = await fetch(`${baseUrl}/realms/${encodeURIComponent(realm)}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username,
      password,
    }),
  });
  return response.status === 200;
}

function redact(text, secrets) {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join('[redacted]');
  }
  return out;
}

async function ensureKeycloakDist() {
  const home = path.join(os.tmpdir(), `keycloak-${KEYCLOAK_VERSION}`);
  const binary = path.join(home, 'bin/kc.sh');
  if (fs.existsSync(binary)) return home;
  const archive = path.join(os.tmpdir(), `keycloak-${KEYCLOAK_VERSION}.tar.gz`);
  if (!fs.existsSync(archive)) {
    const response = await fetch(
      `https://github.com/keycloak/keycloak/releases/download/${KEYCLOAK_VERSION}/keycloak-${KEYCLOAK_VERSION}.tar.gz`
    );
    if (!response.ok) {
      throw new Error(`failed to download Keycloak ${KEYCLOAK_VERSION}: ${response.status}`);
    }
    fs.writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
  }
  fs.mkdirSync(home, { recursive: true });
  await new Promise((resolve, reject) => {
    const child = spawn('tar', ['-xzf', archive, '-C', os.tmpdir()], { stdio: 'inherit' });
    child.on('exit', code => (code === 0 ? resolve() : reject(new Error(`tar exited ${code}`))));
  });
  assert.ok(fs.existsSync(binary));
  return home;
}

async function startKeycloak(distHome, realmFile, importName, secrets) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-recipe-'));
  fs.cpSync(distHome, work, { recursive: true, dereference: true });
  const importDir = path.join(work, 'data/import');
  fs.mkdirSync(importDir, { recursive: true });
  fs.copyFileSync(realmFile, path.join(importDir, importName));

  const port = 18000 + (crypto.randomBytes(2).readUInt16BE(0) % 2000);
  const baseUrl = `http://127.0.0.1:${port}`;
  const adminPassword = crypto.randomBytes(24).toString('hex');
  secrets.push(adminPassword);

  const child = spawn(
    path.join(work, 'bin/kc.sh'),
    [
      'start-dev',
      '--import-realm',
      '--http-enabled=true',
      '--http-host=127.0.0.1',
      `--http-port=${port}`,
      '--hostname-strict=false',
    ],
    {
      cwd: work,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: 'C.UTF-8',
        KEYCLOAK_ADMIN: 'recipe-test-admin',
        KEYCLOAK_ADMIN_PASSWORD: adminPassword,
      },
    }
  );
  let logs = '';
  const append = chunk => {
    logs += chunk.toString();
    if (logs.length > 200_000) logs = logs.slice(-200_000);
  };
  child.stdout.on('data', append);
  child.stderr.on('data', append);

  const stop = () => {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  };

  try {
    const deadline = Date.now() + 180_000;
    let last = 'not started';
    while (Date.now() < deadline) {
      if (child.exitCode != null) {
        throw new Error(`Keycloak exited ${child.exitCode}\n${redact(logs, secrets).slice(-4000)}`);
      }
      try {
        const response = await fetch(`${baseUrl}/realms/ohif`);
        if (response.ok) break;
        last = `HTTP ${response.status}`;
      } catch (error) {
        last = error.message;
      }
      if (Date.now() >= deadline) break;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    const ready = await fetch(`${baseUrl}/realms/ohif`).then(response => response.ok).catch(() => false);
    if (!ready) {
      throw new Error(`imported realm was not served (${last})\n${redact(logs, secrets).slice(-4000)}`);
    }
    const adminAccepted = await passwordGrantAccepted(baseUrl, 'master', 'recipe-test-admin', adminPassword);
    if (!adminAccepted) {
      throw new Error('login harness could not authenticate a password Keycloak itself created');
    }
    return { baseUrl, adminPassword, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

test('shipped realm files do not store password credential material', () => {
  const found = recipes.flatMap(recipe =>
    storedPasswordMaterial(loadRealm(recipe)).map(item => ({ recipe: recipe.name, ...item }))
  );
  assert.deepEqual(
    found,
    [],
    `realm files store password credential material for ${found
      .map(item => `${item.recipe}:${item.username} (${item.kind})`)
      .join(', ')}`
  );
});

test('imported realms require TLS and enable brute-force protection', () => {
  const insecure = recipes
    .map(recipe => {
      const realm = loadRealm(recipe);
      return {
        recipe: recipe.name,
        sslRequired: realm.sslRequired,
        bruteForceProtected: realm.bruteForceProtected,
      };
    })
    .filter(item => (item.sslRequired !== 'external' && item.sslRequired !== 'all') || item.bruteForceProtected !== true);
  assert.deepEqual(insecure, []);
});

test('keycloak HTTP listener is not published on the host', () => {
  const published = recipes
    .map(recipe => ({
      recipe: recipe.name,
      ports: publishedHostPorts(serviceBlock(fs.readFileSync(recipe.composePath, 'utf8'), 'keycloak')),
    }))
    .filter(item => item.ports.length > 0);
  assert.deepEqual(published, []);
});

test('browser login rejects credentials stored in an imported recipe realm', { timeout: 300_000 }, async () => {
  const distHome = await ensureKeycloakDist();
  const seen = new Map();
  const failures = [];

  for (const recipe of recipes) {
    const compose = fs.readFileSync(recipe.composePath, 'utf8');
    const keycloak = serviceBlock(compose, 'keycloak');
    assert.match(keycloak, /start-dev\s+--import-realm/);
    const importName = importTargetBasename(keycloak);
    assert.match(importName, /-realm\.json$/);

    const dockerfile = fs.readFileSync(recipe.dockerfilePath, 'utf8');
    assert.match(dockerfile, /oauth2-proxy-v7\.4\.0/);
    const proxyConfig = fs.readFileSync(recipe.proxyConfigPath, 'utf8');
    assert.match(proxyConfig, /^provider\s*=\s*"keycloak-oidc"/m);
    const claim = groupsClaimName(proxyConfig);
    const locations = nginxAuthLocations(fs.readFileSync(recipe.nginxPath, 'utf8'));
    assert.ok(locations.some(location => location.allowedGroups.length === 0));

    const realm = loadRealm(recipe);
    const client = viewerClient(realm);
    const candidates = passwordCandidates(realm);
    const fingerprint = crypto
      .createHash('sha256')
      .update(fs.readFileSync(recipe.realmPath))
      .update(importName)
      .digest('hex');

    if (!seen.has(fingerprint)) {
      const secrets = candidates.map(candidate => candidate.password);
      if (client.secret) secrets.push(client.secret);
      const server = await startKeycloak(distHome, recipe.realmPath, importName, secrets);
      try {
        const results = [];
        for (const candidate of candidates) {
          const login = await browserLogin(server.baseUrl, {
            realm: realm.realm,
            clientId: client.clientId,
            redirectUri: client.redirectUris[0],
            username: candidate.username,
            password: candidate.password,
          });
          let groups = [];
          let exchanged = false;
          if (login.accepted) {
            const token = await groupsFromAuthorizationCode(server.baseUrl, {
              realm: realm.realm,
              clientId: client.clientId,
              clientSecret: client.secret,
              redirectUri: client.redirectUris[0],
              code: login.code,
              claim,
            });
            exchanged = token.exchanged;
            groups = token.groups;
          }
          results.push({
            username: candidate.username,
            accepted: login.accepted,
            exchanged,
            groups,
          });
        }
        const wrong = await browserLogin(server.baseUrl, {
          realm: realm.realm,
          clientId: client.clientId,
          redirectUri: client.redirectUris[0],
          username: candidates[0] ? candidates[0].username : 'recipe-test-admin',
          password: 'incorrect-password',
        });
        assert.equal(wrong.accepted, false, 'browser login accepted a password that is not stored in the realm');
        seen.set(fingerprint, results);
      } finally {
        server.stop();
      }
    }

    const accepted = seen
      .get(fingerprint)
      .filter(result => result.accepted)
      .map(result => ({
        username: result.username,
        exchanged: result.exchanged,
        groups: [...result.groups],
        openLocations: locations
          .filter(location => sessionAllows(location, result.groups))
          .map(location => location.location),
      }));
    failures.push({ recipe: recipe.name, accepted });
  }

  const leaked = failures.filter(failure => failure.accepted.length > 0);
  assert.deepEqual(
    leaked,
    [],
    `browser login accepted a credential stored in the imported realm: ${leaked
      .map(failure => failure.recipe)
      .join(', ')}`
  );
});
