import assert from "node:assert/strict";
import { test } from "node:test";
import { OFFSETS, REPORTING_OFFSETS, bracketOffset, brokerReportZone, observesDst, offsetLabel, offsetOfZone, timeZoneChoices, zoneForOffset, zoneFromValue, zoneValue } from "./timezoneOffsets.ts";

test("labels", () => {
  assert.equal(offsetLabel(0), "UTC");
  assert.equal(offsetLabel(7200), "UTC+02:00");
  assert.equal(offsetLabel(-34200), "UTC-09:30");
  assert.equal(offsetLabel(20700), "UTC+05:45");
});

test("zones for whole-hour offsets use inverted Etc/GMT names", () => {
  assert.equal(zoneForOffset(0), "UTC");
  assert.equal(zoneForOffset(7200), "Etc/GMT-2");
  assert.equal(zoneForOffset(-18000), "Etc/GMT+5");
  assert.equal(zoneForOffset(37800), null);
  assert.equal(zoneForOffset(45900), null);
  assert.equal(zoneForOffset(54000), null);
});

test("broker reporting mode follows the broker's saved clock", () => {
  assert.equal(brokerReportZone({ basis: "UTC" }), "UTC");
  assert.equal(brokerReportZone({ basis: "WALL_TIME", timezone: "UTC", wall_shift_seconds: 7200 }), "Etc/GMT-2");
  assert.equal(brokerReportZone({ basis: "WALL_TIME", timezone: "Europe/Athens", wall_shift_seconds: 0 }), "Europe/Athens");
  assert.equal(brokerReportZone({ basis: "WALL_TIME", timezone: "UTC", wall_shift_seconds: 37800 }), "UTC");
});

test("every reporting zone really has its offset all year", () => {
  for (const seconds of REPORTING_OFFSETS) {
    const zone = zoneForOffset(seconds)!;
    for (const month of [0, 6]) assert.equal(offsetOfZone(zone, new Date(Date.UTC(2026, month, 15))), seconds, `${zone} in month ${month}`);
  }
  assert.ok(OFFSETS.includes(37800) && !REPORTING_OFFSETS.includes(37800));
});

const winter = new Date(Date.UTC(2026, 0, 15));

test("regions show their current offset and say whether they follow daylight saving", () => {
  assert.equal(bracketOffset(0), "UTC+00:00");
  assert.equal(observesDst("Europe/Athens", 2026), true);
  assert.equal(observesDst("Africa/Lagos", 2026), false);
  const options = timeZoneChoices(OFFSETS, "o:0", winter);
  assert.deepEqual(options.slice(0, 2).map((option) => option.value), ["o:0", `o:${OFFSETS[0]}`]);
  const athens = options.find((option) => option.value === "z:Europe/Athens")!;
  assert.equal(athens.label, "Europe/Athens (UTC+02:00)");
  assert.equal(athens.description, "Follows daylight saving");
  assert.equal(options.find((option) => option.value === "z:America/New_York")!.label, "America/New York (UTC-05:00)");
  assert.equal(options.findIndex((option) => option.value.startsWith("z:")) > options.findIndex((option) => option.value === "o:7200"), true);
});

test("search text finds fixed offsets and regions by offset and by name", () => {
  const options = timeZoneChoices(OFFSETS, "o:0", winter);
  const search = (text: string) => options.filter((option) => `${option.label} ${option.keywords ?? ""}`.toLowerCase().includes(text)).map((option) => option.value);
  for (const text of ["+2", "utc+2", "+02:00"]) {
    const found = search(text);
    assert.ok(found.includes("o:7200") && found.includes("z:Europe/Athens"), text);
  }
  assert.ok(search("athens").includes("z:Europe/Athens"));
});

test("list values map to stored zones", () => {
  assert.equal(zoneFromValue("o:7200"), "Etc/GMT-2");
  assert.equal(zoneFromValue("z:Europe/Athens"), "Europe/Athens");
  assert.equal(zoneValue("UTC"), "o:0");
  assert.equal(zoneValue("Etc/GMT-2", winter), "o:7200");
  assert.equal(zoneValue("Europe/Athens"), "z:Europe/Athens");
  assert.ok(timeZoneChoices(REPORTING_OFFSETS, "z:Etc/Unknown").some((option) => option.value === "z:Etc/Unknown"));
});
