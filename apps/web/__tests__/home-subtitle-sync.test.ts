import { describeOffset, formatOffset, shiftOffset, SYNC_LIMIT, SYNC_STEP } from "../src/components/home/subtitle-sync";

describe("shiftOffset", () => {
  it("moves by the step in either direction", () => {
    expect(shiftOffset(0.5, SYNC_STEP)).toBe(1);
    expect(shiftOffset(0.5, -SYNC_STEP)).toBe(0);
    expect(shiftOffset(0, -SYNC_STEP)).toBe(-0.5);
  });

  it("stops at the limit on both sides", () => {
    expect(shiftOffset(SYNC_LIMIT, SYNC_STEP)).toBe(SYNC_LIMIT);
    expect(shiftOffset(-SYNC_LIMIT, -SYNC_STEP)).toBe(-SYNC_LIMIT);
    expect(shiftOffset(4.8, SYNC_STEP)).toBe(SYNC_LIMIT);
  });
});

describe("formatOffset", () => {
  it("always shows one decimal and the unit", () => {
    expect(formatOffset(0.5)).toBe("+0.5s");
    expect(formatOffset(2)).toBe("+2.0s");
  });

  it("uses a real minus sign for an earlier offset, and no sign at zero", () => {
    expect(formatOffset(-1)).toBe("−1.0s");
    expect(formatOffset(0)).toBe("0.0s");
  });
});

describe("describeOffset", () => {
  it("says which way the subtitles moved, in words", () => {
    expect(describeOffset(0.5)).toBe("0.5 seconds later");
    expect(describeOffset(-2.5)).toBe("2.5 seconds earlier");
  });

  it("uses the singular for exactly one second", () => {
    expect(describeOffset(1)).toBe("1 second later");
    expect(describeOffset(-1)).toBe("1 second earlier");
  });

  it("says so when there is no offset", () => {
    expect(describeOffset(0)).toBe("In sync");
  });
});
