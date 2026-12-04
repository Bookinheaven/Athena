import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { sendSafeError } from "../utils/httpError.js";
import { createErrorHandler } from "../app.js";

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

describe("HTTP Error Sanitization (Development vs Production)", () => {
  it("hides internal Drizzle/PG/runtime error details in production", () => {
    const originalErr = console.error;
    console.error = () => {};
    try {
      const dbErr = Object.assign(
        new Error('Failed query: select * from "users" where "secret_col" = $1'),
        { code: "42P01" }
      );
      const res1 = createMockRes();
      sendSafeError(res1, dbErr, {
        defaultStatus: 400,
        fallbackMessage: "Failed to load data.",
        envObj: { NODE_ENV: "production" },
      });
      assert.equal(res1.statusCode, 500);
      assert.equal(res1.body.success, false);
      assert.equal(res1.body.message, "Failed to load data.");
      assert.equal(res1.body.error, undefined);

      const typeErr = new TypeError("Cannot read properties of undefined (reading 'userId')");
      const res2 = createMockRes();
      sendSafeError(res2, typeErr, {
        defaultStatus: 400,
        fallbackMessage: "Request failed safely.",
        envObj: { NODE_ENV: "production" },
      });
      assert.equal(res2.statusCode, 500);
      assert.equal(res2.body.message, "Request failed safely.");
    } finally {
      console.error = originalErr;
    }
  });

  it("displays raw error messages as-is when NODE_ENV === development", () => {
    const dbErr = Object.assign(
      new Error('Failed query: select * from "users" where "secret_col" = $1'),
      { code: "42P01" }
    );
    const res1 = createMockRes();
    sendSafeError(res1, dbErr, {
      defaultStatus: 400,
      fallbackMessage: "Failed to load data.",
      envObj: { NODE_ENV: "development" },
    });
    assert.equal(res1.statusCode, 500);
    assert.equal(res1.body.message, 'Failed query: select * from "users" where "secret_col" = $1');

    const typeErr = new TypeError("Cannot read properties of undefined (reading 'userId')");
    const res2 = createMockRes();
    sendSafeError(res2, typeErr, {
      defaultStatus: 400,
      fallbackMessage: "Request failed safely.",
      envObj: { NODE_ENV: "development" },
    });
    assert.equal(res2.statusCode, 500);
    assert.equal(res2.body.message, "Cannot read properties of undefined (reading 'userId')");
  });

  it("translates known PostgreSQL constraint codes in production without exposing table/column names", () => {
    const dupErr = Object.assign(
      new Error('duplicate key value violates unique constraint "users_email_key"'),
      { code: "23505" }
    );
    const res = createMockRes();
    sendSafeError(res, dupErr, { envObj: { NODE_ENV: "production" } });
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.message.includes("users_email_key"), false);
  });

  it("preserves explicit 4xx domain messages in both environments", () => {
    const domainErr = Object.assign(new Error("Invalid credentials"), { statusCode: 401 });
    for (const nodeEnv of ["development", "production"]) {
      const res = createMockRes();
      sendSafeError(res, domainErr, {
        fallbackMessage: "Authentication failed.",
        envObj: { NODE_ENV: nodeEnv },
      });
      assert.equal(res.statusCode, 401);
      assert.equal(res.body.message, "Invalid credentials");
    }
  });

  it("shows raw error in development and safe generic message in production in Express error handler", async () => {
    const originalErr = console.error;
    console.error = () => {};

    async function invokeErrorEndpoint(nodeEnv) {
      const app = express();
      app.get("/__test-boom", () => {
        throw new Error("Sensitive internal pg_pool connection detail");
      });
      app.use(createErrorHandler({ NODE_ENV: nodeEnv }));

      const server = http.createServer(app);
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      const port = server.address().port;
      try {
        const resp = await fetch(`http://127.0.0.1:${port}/__test-boom`);
        return { status: resp.status, body: await resp.json() };
      } finally {
        await new Promise((r) => server.close(r));
      }
    }

    try {
      const devResult = await invokeErrorEndpoint("development");
      assert.equal(devResult.status, 500);
      assert.equal(devResult.body.message, "Sensitive internal pg_pool connection detail");

      const prodResult = await invokeErrorEndpoint("production");
      assert.equal(prodResult.status, 500);
      assert.equal(prodResult.body.message, "Something went wrong!");
      assert.equal(JSON.stringify(prodResult.body).includes("pg_pool"), false);
    } finally {
      console.error = originalErr;
    }
  });
});
