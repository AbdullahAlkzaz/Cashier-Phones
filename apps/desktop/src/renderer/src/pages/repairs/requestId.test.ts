import { describe, expect, it } from "vitest";
import { nextRequestId } from "./requestId";

describe("nextRequestId", () => {
  it("creates an id the first time", () => {
    expect(nextRequestId(null, "a", () => "id-1")).toEqual({ sig: "a", id: "id-1" });
  });

  it("reuses the id while the payload is unchanged (regression: retry after a lost reply)", () => {
    const first = nextRequestId(null, "a", () => "id-1");
    const again = nextRequestId(first, "a", () => "id-2");
    expect(again.id).toBe("id-1");
  });

  it("makes a new id when the payload changed", () => {
    const first = nextRequestId(null, "a", () => "id-1");
    expect(nextRequestId(first, "b", () => "id-2").id).toBe("id-2");
  });
});
