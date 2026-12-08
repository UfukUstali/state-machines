import rule from "./no-brand-bypass.js";
import { syntaxTester } from "./testing.js";

// The two deliberate ways round the internal brand: a public mutation
// running the delivery itself, to
// forge a link's event or fire a timer early, and a registered function's
// `_handler`, which hands out the brand. convex/machines.ts registers the
// delivery (`{ deliverEvent: false }`), and the tests are where `_handler` goes.

const forged = `{ machine: "project", id: projectId, event: "BUILD_SUCCEEDED", link: { machine: "version", id: versionId, depth: 0, budget: 100 } }`;

syntaxTester.run("no-brand-bypass", rule, {
  valid: [
    // Events go through the machine, from the app's builders.
    `await project.send(ctx, projectId, { type: "BUILD" });`,
    `await ctx.runMutation(internal.projects.report, { versionId, event, reportId });`,
    // The catalog's other parts.
    `export const { mutation, internalMutation } = machines;`,
    `await ctx.scheduler.runAfter(0, internal.machines.listFailingTimers, {});`,
    `const rows = await machines.listFailingTimers(ctx);`,
    // Something else's deliverEvent, and a handler that isn't Convex's.
    `await runtime.deliverEvent(ctx, args);`,
    `const { deliverEvent } = options;`,
    // Destructuring that reaches neither the delivery nor `_handler`.
    `const { runtime: { deliverEvent } } = app;`,
    `const { machines: { listFailingTimers } } = internal;`,
    `function run({ deliverEvent }) { deliverEvent(); }`,
    `const { machines: m } = internal;\nawait ctx.scheduler.runAfter(0, m.listFailingTimers, {});`,
    `({ deliverEvent } = options);`,
    `export const send = mutation({ args, handler: async (ctx) => null });`,
    `const ref = makeFunctionReference("projects:report");`,
    // convex/machines.ts registers the delivery, and hands the catalog its reference.
    `export const { deliverEvent, findDueTimers, deliverDueTimers } = machines.defineFunctions();`,
    // An upgrading app also keeps `deliver`, which jobs scheduled before the upgrade call.
    `export const { deliverEvent: deliver } = machines.defineFunctions();`,
    `defineMachines(schema, [project, version], { functions: internal.machines });`,
    // An app that wraps the delivery does it there too.
    { code: `export const deliverEvent = machines.internalMutation({ args: deliverEventArgs, handler: machines.deliverEvent });`, options: [{ deliverEvent: false }] },
    // A test's way to the brand.
    { code: `const branded = await fn._handler(ctx, {});`, options: [{ handler: false }] },
  ],
  invalid: [
    // A forged link's event, and a timer fired early.
    { code: `await ctx.runMutation(internal.machines.deliverEvent, ${forged});`, errors: [{ messageId: "deliverEvent", data: { text: "internal.machines.deliverEvent" } }] },
    {
      code: `await ctx.runMutation(internal.machines.deliverEvent, { machine: "version", id: versionId, event: "TIMED_OUT", dueAt: timer.dueAt });`,
      errors: [{ messageId: "deliverEvent" }],
    },
    // However it's spelled.
    { code: `await machines.deliverEvent(ctx, ${forged});`, errors: [{ messageId: "deliverEvent", data: { text: "machines.deliverEvent" } }] },
    { code: `await ctx.runMutation(internal.machines["deliverEvent"], args);`, errors: [{ messageId: "deliverEvent" }] },
    { code: `const { deliverEvent } = machines;`, errors: [{ messageId: "deliverEvent", data: { text: "{ deliverEvent } = machines" } }] },
    { code: `const { deliverEvent } = internal.machines;`, errors: [{ messageId: "deliverEvent" }] },
    { code: `import { machines as catalog } from "./machines";\nawait catalog.deliverEvent(ctx, args);`, errors: [{ messageId: "deliverEvent" }] },
    { code: `const catalog = machines;\nawait catalog.deliverEvent(ctx, args);`, errors: [{ messageId: "deliverEvent" }] },
    { code: `const ref = makeFunctionReference("machines:deliverEvent");`, errors: [{ messageId: "deliverEvent" }] },
    { code: "const ref = makeFunctionReference<\"mutation\">(`machines:deliverEvent`);", errors: [{ messageId: "deliverEvent" }] },
    // `_handler`, however it's reached.
    { code: `const branded = await internalMutation({ args: {}, handler: async (ctx) => ctx })._handler(ctx, {});`, errors: [{ messageId: "handler" }] },
    { code: `await fn["_handler"](ctx, {});`, errors: [{ messageId: "handler" }] },
    { code: `const { _handler } = fn;`, errors: [{ messageId: "handler" }] },
    // Destructured nested, through an alias, in a parameter, or by assignment.
    { code: `const { machines: { deliverEvent } } = internal;`, errors: [{ messageId: "deliverEvent" }] },
    { code: `const { machines: m } = internal;\nawait ctx.runMutation(m.deliverEvent, args);`, errors: [{ messageId: "deliverEvent" }] },
    { code: `let deliverEvent;\n({ deliverEvent } = internal.machines);`, errors: [{ messageId: "deliverEvent" }] },
    { code: `await (({ _handler }) => _handler(ctx, {}))(fn);`, errors: [{ messageId: "handler" }] },
    { code: `let h;\n({ _handler: h } = fn);`, errors: [{ messageId: "handler" }] },
    // convex/machines.ts may register the delivery, but not reach for `_handler`.
    { code: `await fn._handler(ctx, {});`, options: [{ deliverEvent: false }], errors: [{ messageId: "handler" }] },
    // And a test may reach for `_handler`, but not run the delivery outside the catalog.
    { code: `await machines.deliverEvent(ctx, args);`, options: [{ handler: false }], errors: [{ messageId: "deliverEvent" }] },
  ],
});
