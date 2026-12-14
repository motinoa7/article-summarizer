import { describe, expect, it } from "vitest";
import { describeError } from "../lib/log";

describe("describeError", () => {
  it("reads an Error", () => {
    expect(describeError(new Error("boom"))).toBe("boom");
  });

  it("reads the plain error object a database client returns", () => {
    expect(describeError({ code: "42P01", message: 'relation "summaries" does not exist' })).toBe(
      '42P01: relation "summaries" does not exist',
    );
    expect(describeError({ message: "no code here" })).toBe("no code here");
  });

  it("never answers [object Object] for something it can describe, and never throws", () => {
    expect(describeError("plain text")).toBe("plain text");
    expect(describeError(null)).toBe("null");
    expect(describeError(undefined)).toBe("undefined");
  });
});
