import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.NODE_ENV = "test";

const { createApp } = await import("../app.js");

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
  });
}

describe("Express Application Serverless & HTTP Readiness", () => {
  const servers = [];

  after(async () => {
    await Promise.all(
      servers.map(
        (srv) =>
          new Promise((resolve) => {
            srv.close(() => resolve());
          })
      )
    );
  });

  it("configures trust proxy = 1 and disables x-powered-by", () => {
    const app = createApp();
    assert.equal(app.get("trust proxy"), 1);
    assert.equal(app.get("x-powered-by"), false);
  });

  it("responds 200 on /health without exposing internal secrets", async () => {
    const app = createApp();
    const { server, baseUrl } = await startTestServer(app);
    servers.push(server);

    const res = await fetch(`${baseUrl}/health`);
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.status, "ok");
    assert.equal(body.databaseUrl, undefined);
    assert.equal(res.headers.get("x-powered-by"), null);
  });

  it("returns 200 on /health/ready when DB succeeds and sanitized 503 when DB fails", async () => {
    const healthyApp = createApp({
      getPool: () => ({ query: async () => ({ rows: [{ "?column?": 1 }] }) }),
    });
    const healthySrv = await startTestServer(healthyApp);
    servers.push(healthySrv.server);

    const okRes = await fetch(`${healthySrv.baseUrl}/health/ready`);
    const okBody = await okRes.json();
    assert.equal(okRes.status, 200);
    assert.equal(okBody.status, "ready");
    assert.equal(okBody.database, "connected");

    const failingApp = createApp({
      getPool: () => ({
        query: async () => {
          throw new Error("password authentication failed for postgresql://secret:pass@db.neon.tech");
        },
      }),
    });
    const failingSrv = await startTestServer(failingApp);
    servers.push(failingSrv.server);

    const errRes = await fetch(`${failingSrv.baseUrl}/health/ready`);
    const errBody = await errRes.json();
    assert.equal(errRes.status, 503);
    assert.equal(errBody.status, "degraded");
    assert.equal(errBody.database, "unavailable");
    assert.equal(JSON.stringify(errBody).includes("secret"), false);
    assert.equal(JSON.stringify(errBody).includes("neon.tech"), false);
  });

  it("enforces exact CORS origins and rejects Origin: null", async () => {
    const app = createApp({
      env: {
        NODE_ENV: "production",
        ALLOWED_ORIGINS: "https://app.example.com",
        CLIENT_URL: "",
      },
    });
    const { server, baseUrl } = await startTestServer(app);
    servers.push(server);

    const allowedRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: "https://app.example.com" },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(allowedRes.headers.get("access-control-allow-origin"), "https://app.example.com");
    assert.equal(allowedRes.headers.get("access-control-allow-credentials"), "true");

    const nullOriginRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: "null" },
    });
    assert.equal(nullOriginRes.status, 403);

    const disallowedRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(disallowedRes.status, 403);

    const preflightRes = await fetch(`${baseUrl}/api/auth/me`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://app.example.com",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "x-account-id, x-client-platform, x-csrf-token, x-timezone",
      },
    });
    assert.equal(preflightRes.status, 204);
    const allowedHeadersHeader = (preflightRes.headers.get("access-control-allow-headers") || "").toLowerCase();
    assert.ok(allowedHeadersHeader.includes("x-account-id"));
    assert.ok(allowedHeadersHeader.includes("x-client-platform"));
    assert.ok(allowedHeadersHeader.includes("x-csrf-token"));
    assert.ok(allowedHeadersHeader.includes("x-timezone"));
  });

  it("returns JSON 404 on unknown routes and JSON 400 on malformed JSON bodies", async () => {
    const app = createApp();
    const { server, baseUrl } = await startTestServer(app);
    servers.push(server);

    const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist`);
    const notFoundBody = await notFoundRes.json();
    assert.equal(notFoundRes.status, 404);
    assert.equal(notFoundBody.success, false);

    const badJsonRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad-json",
    });
    const badJsonBody = await badJsonRes.json();
    assert.equal(badJsonRes.status, 400);
    assert.equal(badJsonBody.success, false);
    assert.equal(badJsonBody.message, "Invalid JSON request body.");
  });
});
