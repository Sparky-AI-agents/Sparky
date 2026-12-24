import { assert, it } from "@effect/vitest";
import { COMMANDER_THREAD_GROUP, COMMANDER_THREAD_ID, type ThreadId } from "@sparky/contracts";

import { threadGroupRefusal } from "./threadGroupRules.ts";

const other = "plain-1" as ThreadId;
const userGroup = { id: "trip", name: "Trip", icon: undefined } as never;

it("with Labs off, the Commander may add a thread to its own group", () => {
  assert.isUndefined(
    threadGroupRefusal({
      action: "group",
      callerThreadId: COMMANDER_THREAD_ID,
      labsOn: false,
      group: COMMANDER_THREAD_GROUP,
      current: null,
    }),
  );
});

it("with Labs off, the Commander cannot add a thread to any other group", () => {
  assert.isDefined(
    threadGroupRefusal({
      action: "group",
      callerThreadId: COMMANDER_THREAD_ID,
      labsOn: false,
      group: userGroup,
      current: null,
    }),
  );
});

it("with Labs off, the Commander may take a thread out of its own group only", () => {
  assert.isUndefined(
    threadGroupRefusal({
      action: "ungroup",
      callerThreadId: COMMANDER_THREAD_ID,
      labsOn: false,
      group: undefined,
      current: COMMANDER_THREAD_GROUP,
    }),
  );
  assert.isDefined(
    threadGroupRefusal({
      action: "ungroup",
      callerThreadId: COMMANDER_THREAD_ID,
      labsOn: false,
      group: undefined,
      current: userGroup,
    }),
  );
});

it("with Labs off, a worker cannot group anything", () => {
  assert.isDefined(
    threadGroupRefusal({
      action: "group",
      callerThreadId: other,
      labsOn: false,
      group: COMMANDER_THREAD_GROUP,
      current: null,
    }),
  );
});

it("with Labs on, every group move is allowed by this rule", () => {
  assert.isUndefined(
    threadGroupRefusal({
      action: "group",
      callerThreadId: other,
      labsOn: true,
      group: userGroup,
      current: null,
    }),
  );
});
