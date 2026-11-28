import { describe, expect, it } from "vitest";
import {
  buildDeletionRequestTemplate,
  computeExposureSummary,
  extractConsolidatedIdentity,
} from "../audit";
import { disposableModule } from "../modules/disposable";
import { rdapModule } from "../modules/rdap";
import { extractAliasCandidate } from "../modules/usernamePivot";
import { phoneMetadataModule } from "../phone/modules";
import { getCountryTimezone, parsePhoneInput } from "../phone/parser";
import type { ModuleResult } from "../types";
import { parseEmail, runWithConcurrency } from "../utils";

describe("parseEmail", () => {
  it("normalizes valid emails and computes md5/sha256", () => {
    const ctx = parseEmail("  Test.User@Example.COM ");
    expect(ctx).not.toBeNull();
    expect(ctx?.email).toBe("test.user@example.com");
    expect(ctx?.localPart).toBe("test.user");
    expect(ctx?.domain).toBe("example.com");
    expect(ctx?.md5).toHaveLength(32);
    expect(ctx?.sha256).toHaveLength(64);
  });

  it("rejects invalid emails", () => {
    expect(parseEmail("not-an-email")).toBeNull();
    expect(parseEmail("user@localhost")).toBeNull();
    expect(parseEmail("")).toBeNull();
  });
});

describe("runWithConcurrency", () => {
  it("respects concurrency limit and streams results", async () => {
    let active = 0;
    let maxActive = 0;
    const streamed: number[] = [];

    const tasks = [1, 2, 3, 4, 5].map((n) => async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
      return n * 2;
    });

    const results = await runWithConcurrency(tasks, 2, (res) => {
      streamed.push(res);
    });

    expect(maxActive).toBeLessThanOrEqual(2);
    expect(results).toEqual([2, 4, 6, 8, 10]);
    expect(streamed).toHaveLength(5);
  });
});

describe("disposableModule", () => {
  it("detects known disposable domains", async () => {
    const ctx = parseEmail("anon@mailinator.com")!;
    const res = await disposableModule.run(ctx);
    expect(res.status).toBe("found");
    expect(res.confidence).toBe("high");
  });

  it("marks regular domains as not_found", async () => {
    const ctx = parseEmail("person@gmail.com")!;
    const res = await disposableModule.run(ctx);
    expect(res.status).toBe("not_found");
  });
});

describe("audit helpers", () => {
  it("computes exposure score and level", () => {
    const fakeResults: ModuleResult[] = [
      {
        id: "gravatar",
        name: "Gravatar",
        category: "identity",
        status: "found",
        confidence: "high",
        summary: "Found",
        evidence: [],
        durationMs: 50,
        checkedAt: new Date().toISOString(),
      },
      {
        id: "hibp",
        name: "HIBP",
        category: "security",
        status: "found",
        confidence: "high",
        summary: "Breached",
        evidence: [],
        durationMs: 100,
        checkedAt: new Date().toISOString(),
      },
    ];

    const summary = computeExposureSummary(
      "user@example.com",
      "example.com",
      fakeResults,
      2
    );
    expect(summary.foundCount).toBe(2);
    expect(summary.exposureScore).toBe(46);
    expect(summary.exposureLevel).toBe("moderate");
  });

  it("generates GDPR deletion template", () => {
    const tpl = buildDeletionRequestTemplate(
      "user@example.com",
      "GitHub",
      "https://github.com/user"
    );
    expect(tpl).toContain("user@example.com");
    expect(tpl).toContain("GitHub");
    expect(tpl).toContain("Art. 17");
  });
});

describe("phone OSINT", () => {
  it("parses valid international phone numbers", () => {
    const ctx = parsePhoneInput("+34 612 34 56 78");
    expect(ctx).not.toBeNull();
    expect(ctx?.e164).toBe("+34612345678");
    expect(ctx?.country).toBe("ES");
    expect(ctx?.lineType).toBe("MOBILE");
  });

  it("rejects invalid phone numbers", () => {
    expect(parsePhoneInput("12345")).toBeNull();
    expect(parsePhoneInput("")).toBeNull();
  });

  it("extracts metadata via phoneMetadataModule", async () => {
    const ctx = parsePhoneInput("+1 415 555 2671")!;
    const res = await phoneMetadataModule.run(ctx);
    expect(res.status).toBe("found");
    expect(res.evidence.some((e) => e.value === "+14155552671")).toBe(true);
    expect(getCountryTimezone("BO")).toContain("La_Paz");
  });
});

describe("enrichments & consolidation", () => {
  it("skips RDAP for free consumer email domains", async () => {
    const ctx = parseEmail("test@gmail.com")!;
    const res = await rdapModule.run(ctx);
    expect(res.status).toBe("not_found");
  });

  it("extracts clean alias from localPart", () => {
    expect(extractAliasCandidate("juan.perez+github")).toBe("juan.perez");
    expect(extractAliasCandidate("ab")).toBeNull();
  });

  it("consolidates identity across found modules", () => {
    const identity = extractConsolidatedIdentity([
      {
        id: "gravatar",
        name: "Gravatar",
        category: "identity",
        status: "found",
        confidence: "high",
        summary: "Found",
        avatarUrl: "https://example.com/a.png",
        profileUrl: "https://gravatar.com/abc",
        evidence: [
          { label: "Nombre visible", value: "Ana" },
          { label: "Usuario", value: "ana_dev" },
          { label: "Ubicación", value: "Madrid" },
        ],
        durationMs: 10,
        checkedAt: new Date().toISOString(),
      },
    ]);

    expect(identity.avatarUrl).toBe("https://example.com/a.png");
    expect(identity.names).toEqual(["Ana"]);
    expect(identity.usernames).toEqual(["ana_dev"]);
    expect(identity.locations).toEqual(["Madrid"]);
  });
});
